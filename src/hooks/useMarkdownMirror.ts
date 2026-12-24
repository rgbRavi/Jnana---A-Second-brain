// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useRef } from 'react'
import type { Note } from '../types'
import { eventBus } from '../lib/eventBus'
import { getNote } from '../core/notes'
import { log } from '../lib/logger'
import { mirrorNote, unmirrorNote, remirror, startupMirror, mirrorMembership } from '../core/mirror'
import { useGeneralSettings } from './useGeneralSettings'

/** Changes that move notes between the mirror's vault/folder directories. */
const TREE_EVENTS = ['vault:changed', 'vault:deleted', 'folder:changed', 'folder:deleted', 'folder:moved', 'note:moved']
/** A drag or a bulk move fires a burst of these; re-mirror once after it settles. */
const TREE_DEBOUNCE_MS = 300

/**
 * Keeps the Markdown mirror folder (Settings → Backup & export) in step with
 * saves, deletes and vault/folder changes. Mounted once in AppLayout. Runs after
 * the save and never blocks it; core/mirror.ts reports failures.
 */
export function useMarkdownMirror(): void {
  const [{ mirrorDir }] = useGeneralSettings()
  // At startup, catch up on anything that changed while Jnana was closed or the
  // folder was away. Once per app run (a ref survives StrictMode's re-run);
  // turning mirroring on later runs its own first mirror from Settings.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    if (mirrorDir) void startupMirror(mirrorDir)
  }, [mirrorDir])

  useEffect(() => {
    if (!mirrorDir) return
    const onSaved = (note: Note) => void mirrorNote(mirrorDir, note)
    const onDeleted = ({ id }: { id: string }) => void unmirrorNote(mirrorDir, id)
    let timer: number | undefined
    const onTree = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void remirror(mirrorDir), TREE_DEBOUNCE_MS)
    }
    let wsTimer: number | undefined
    const onWorkspaces = () => {
      window.clearTimeout(wsTimer)
      wsTimer = window.setTimeout(() => void mirrorMembership(mirrorDir), TREE_DEBOUNCE_MS)
    }
    // A new note is mirrored on save, before its template answers exist: write it again.
    const onFields = ({ noteId }: { noteId: string }) =>
      void getNote(noteId)
        .then((note) => mirrorNote(mirrorDir, note))
        .catch((err) => log.warn('[mirror] could not read a note after its answers changed', err))
    eventBus.on('note:fields-changed', onFields)
    eventBus.on('workspace:changed', onWorkspaces)
    eventBus.on('note:saved', onSaved)
    eventBus.on('note:deleted', onDeleted)
    TREE_EVENTS.forEach((e) => eventBus.on(e, onTree))
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(wsTimer)
      eventBus.off('note:fields-changed', onFields)
      eventBus.off('workspace:changed', onWorkspaces)
      eventBus.off('note:saved', onSaved)
      eventBus.off('note:deleted', onDeleted)
      TREE_EVENTS.forEach((e) => eventBus.off(e, onTree))
    }
  }, [mirrorDir])
}
