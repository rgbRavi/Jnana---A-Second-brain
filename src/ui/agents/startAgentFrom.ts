// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { AgentSource, Note } from '../../types'
import { getAgents } from '../../core/ai/agent/agentStore'
import { makeNoteAttachment } from '../../core/ai/attachments'
import { toast } from '../../lib/toast'
import { getNotesApi } from '../../lib/notesBridge'
import { showChoiceDialog } from '../../lib/dialog'
import { eventBus } from '../../lib/eventBus'
import { requestChatAction } from '../../hooks/useChatHistory'
import { goToAiMode } from '../../hooks/aiNav'

export type AgentStart =
  | { kind: 'note'; noteId: string }
  | { kind: 'folder'; folderId: string; folderName: string; notes: Note[] }
  | { kind: 'dashboard' }

const FOLDER_CAP = 20

/** Pick an agent, then open a NEW chat with `@Name ` drafted and the note(s) attached.
 *  The user writes the prompt and confirms the launch in the chat. */
export async function startAgentFrom(start: AgentStart): Promise<void> {
  // Menu targets can be partial (tabs, graph nodes): resolve the full note first.
  const note = start.kind === 'note' ? getNotesApi()?.notes.find((n) => n.id === start.noteId) : undefined
  if (start.kind === 'note' && !note) {
    toast.error("Couldn't find that note.")
    return
  }
  const id = await showChoiceDialog({
    title: 'Run an agent',
    options: getAgents().map((a) => ({ value: a.id, label: a.name, description: a.description })),
  })
  const agent = id ? getAgents().find((a) => a.id === id) : undefined
  if (!agent) return

  let notes: Note[] = []
  let ref: string | null = null
  let draft = `@${agent.name} `
  if (note) {
    notes = [note]
    ref = note.id
  } else if (start.kind === 'folder') {
    notes = start.notes.slice(0, FOLDER_CAP)
    ref = start.folderId
    if (start.notes.length > FOLDER_CAP)
      draft += `\n(First ${FOLDER_CAP} of ${start.notes.length} notes in "${start.folderName}" attached.)`
  }
  const attachments = await Promise.all(notes.map(makeNoteAttachment))
  const source: { kind: AgentSource; ref: string | null } = { kind: start.kind, ref }
  requestChatAction('chat', { type: 'new', draft, attachments, source })
  goToAiMode('chat')
  eventBus.emit('app:navigate', { path: '/ai' })
}
