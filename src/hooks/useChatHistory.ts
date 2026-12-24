// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// src/hooks/useChatHistory.ts
import { useCallback, useEffect, useRef } from 'react'
import { eventBus } from '../lib/eventBus'
import { getConversation, saveConversation, deleteConversation, renameConversation } from '../core/chat'
import { showConfirmDialog } from '../lib/dialog'
import { toast } from '../lib/toast'
import { log } from '../lib/logger'
import { useViewState, getViewState } from './useViewState'
import { useActiveVaultId, getActiveVaultId } from './useVaults'
import type { AgentSource, StoredConversation } from '../types'
import type { ChatAttachment } from '../core/ai/attachments'

/** Start a fresh chat (optionally inside a project) or open a saved one. */
export interface NewChatOpts {
  projectId?: string
  /** Text drafted in the composer (e.g. `@Agent `). */
  draft?: string
  attachments?: ChatAttachment[]
  /** Where an agent started from; the next named-agent send records it. */
  source?: { kind: AgentSource; ref: string | null }
}
export type ChatAction = ({ type: 'new' } & NewChatOpts) | { type: 'load'; id: string }

const mountedModes = new Map<string, number>()
const pendingActions = new Map<string, ChatAction>()

/**
 * Run a new/load action on the chat for `mode` — immediately if that chat is
 * mounted, otherwise as soon as it mounts. Callers outside the chat (the
 * history drawer or Projects view while Projects is showing) switch the AI view
 * to chat in the same tick; an eventBus emit then would reach no listener,
 * because the chat's listeners register in an effect after it mounts.
 */
export function requestChatAction(mode: string, action: ChatAction): void {
  if ((mountedModes.get(mode) ?? 0) > 0) {
    if (action.type === 'new') eventBus.emit('ai:newChat', { mode, ...action })
    else eventBus.emit('ai:loadConversation', { mode, id: action.id })
  } else {
    pendingActions.set(mode, action)
  }
}

/**
 * Confirm, then delete chats (one or many). Resets the open chat if it was deleted and
 * tells every list to refresh. Returns the ids actually deleted — a failure keeps the rest.
 */
export async function deleteChats(mode: string, chats: { id: string; title: string }[]): Promise<string[]> {
  if (chats.length === 0) return []
  const one = chats.length === 1
  const ok = await showConfirmDialog({
    title: one ? 'Delete chat' : `Delete ${chats.length} chats`,
    message: one
      ? `“${chats[0].title || 'Untitled'}” and all its messages will be deleted. This can't be undone.`
      : `These ${chats.length} chats and all their messages will be deleted. This can't be undone.`,
    confirmLabel: 'Delete',
    danger: true,
  })
  if (!ok) return []
  const results = await Promise.allSettled(chats.map((c) => deleteConversation(c.id)))
  const deleted = chats.filter((_, i) => results[i].status === 'fulfilled').map((c) => c.id)
  const failed = chats.length - deleted.length
  if (failed) {
    log.error('Failed to delete chats', { failed, total: chats.length })
    toast.error(one ? "Couldn't delete the chat." : `Couldn't delete ${failed} of ${chats.length} chats.`)
  }
  if (deleted.length) {
    const activeId = getViewState<string>(`ai.conv.${mode}.${getActiveVaultId()}`)
    if (activeId && deleted.includes(activeId)) requestChatAction(mode, { type: 'new' }) // reset the open chat
    eventBus.emit('ai:conversationDeleted', { mode })
  }
  return deleted
}

/** Rename a chat and refresh every list. Returns false (after a toast) if it didn't persist. */
export async function renameChat(mode: string, id: string, title: string): Promise<boolean> {
  try {
    await renameConversation(id, title, Date.now())
  } catch (e) {
    log.error('Failed to rename chat', e)
    toast.error("Couldn't rename the chat.")
    return false
  }
  eventBus.emit('ai:conversationSaved', { mode })
  return true
}

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`

/**
 * Wires a chat component into the shared history:
 *  - tracks the active conversation id (per mode, in the view store so the
 *    history drawer can highlight it),
 *  - listens for `ai:newChat` / `ai:loadConversation` (filtered by mode) emitted
 *    by the drawer and calls `onNew` / `onLoad`,
 *  - exposes `persist(messages, scope, title)` which upserts the active
 *    conversation and tells the drawer to refresh.
 *
 * The drawer and the chat component coordinate purely through the eventBus, so
 * neither needs a reference to the other.
 */
export function useChatHistory(
  mode: string,
  onLoad: (conv: StoredConversation) => void,
  /** `projectId`: start the fresh chat inside this project (else project-less). */
  onNew: (opts?: NewChatOpts) => void,
  /**
   * Called synchronously right before the active id (and thread) switches to
   * the incoming conversation — the caller's chance to flush any debounced
   * write for the OUTGOING conversation while its id is still active. Without
   * this, a pending debounced persist fires after the switch and either
   * no-ops (thread already reset) or, worse, saves the outgoing content under
   * the new conversation's id.
   */
  flushPending?: () => void,
) {
  // The active conversation id is tracked per (mode, vault) so switching vaults
  // starts a fresh chat rather than carrying another vault's conversation over.
  const activeVaultId = useActiveVaultId()
  const convKey = `ai.conv.${mode}.${activeVaultId}`
  const [activeId, setActiveId] = useViewState<string>(convKey, newId)

  // Refs keep the event listeners stable (no resubscribe per render).
  const onLoadRef = useRef(onLoad)
  onLoadRef.current = onLoad
  const onNewRef = useRef(onNew)
  onNewRef.current = onNew
  const flushRef = useRef(flushPending)
  flushRef.current = flushPending

  useEffect(() => {
    const handleNew = (p: { mode: string } & NewChatOpts) => {
      if (p.mode !== mode) return
      flushRef.current?.()
      setActiveId(newId())
      onNewRef.current({ projectId: p.projectId, draft: p.draft, attachments: p.attachments, source: p.source })
    }
    const handleLoad = (p: { mode: string; id: string }) => {
      if (p.mode !== mode) return
      getConversation(p.id)
        .then((c) => {
          flushRef.current?.()
          setActiveId(c.id)
          onLoadRef.current(c)
        })
        .catch((e) => console.error('Failed to load conversation:', e))
    }
    eventBus.on('ai:newChat', handleNew)
    eventBus.on('ai:loadConversation', handleLoad)
    mountedModes.set(mode, (mountedModes.get(mode) ?? 0) + 1)
    // An action requested while this chat wasn't mounted (see requestChatAction).
    const pending = pendingActions.get(mode)
    if (pending) {
      pendingActions.delete(mode)
      if (pending.type === 'new') handleNew({ ...pending, mode })
      else handleLoad({ mode, id: pending.id })
    }
    return () => {
      eventBus.off('ai:newChat', handleNew)
      eventBus.off('ai:loadConversation', handleLoad)
      mountedModes.set(mode, (mountedModes.get(mode) ?? 1) - 1)
    }
  }, [mode, setActiveId])

  const persist = useCallback(
    async (
      messages: unknown,
      scope: unknown,
      title: string,
      projectId?: string | null,
      ruleIds?: string[],
      /** Save to this conversation instead of the active one — a reply that
       *  finishes after the user switched chats or vaults. */
      target?: { id: string; vaultId: string },
      systemPrompt?: string | null,
    ) => {
      // Read the current id from the store in case it changed mid-request.
      const id = target?.id ?? getViewState<string>(convKey) ?? activeId
      const now = Date.now()
      const conv: StoredConversation = {
        id,
        mode,
        title: title.trim() || 'New chat',
        messages: JSON.stringify(messages ?? []),
        scope: scope == null ? null : JSON.stringify(scope),
        projectId: projectId ?? null,
        vaultId: target?.vaultId ?? activeVaultId,
        createdAt: now, // ignored on conflict; set only on first insert
        updatedAt: now,
        ruleIds: ruleIds ?? [],
        systemPrompt: systemPrompt ?? null,
      }
      try {
        await saveConversation(conv)
        eventBus.emit('ai:conversationSaved', { mode })
      } catch (e) {
        console.error('Failed to persist conversation:', e)
      }
    },
    [mode, activeId, convKey, activeVaultId],
  )

  /** The active conversation id right now (live store read, safe in async code). */
  const getActiveId = useCallback(
    () => getViewState<string>(`ai.conv.${mode}.${getActiveVaultId()}`) ?? '',
    [mode],
  )

  return { activeId, setActiveId, persist, getActiveId }
}
