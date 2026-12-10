// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Note } from '../../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue([]) }))
const choice = vi.fn()
vi.mock('../../lib/dialog', () => ({ showChoiceDialog: (...a: unknown[]) => choice(...a) }))
const request = vi.fn()
vi.mock('../../hooks/useChatHistory', () => ({ requestChatAction: (...a: unknown[]) => request(...a) }))
vi.mock('../../hooks/aiNav', () => ({ goToAiMode: vi.fn() }))
const emit = vi.fn()
vi.mock('../../lib/eventBus', () => ({ eventBus: { emit: (...a: unknown[]) => emit(...a), on: vi.fn(), off: vi.fn() } }))
vi.mock('../../core/ai/agent/agentStore', () => ({
  getAgents: () => [{ id: 'builtin:kb', name: 'Knowledge base creator', description: 'd' }],
}))

const toastError = vi.fn()
vi.mock('../../lib/toast', () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }))
import { publishNotesApi } from '../../lib/notesBridge'
import { startAgentFrom } from './startAgentFrom'
import { noteMenuItems } from '../noteMenuItems'

const mk = (i: number) => ({ id: `n${i}`, title: `T${i}` }) as Note

describe('startAgentFrom', () => {
  beforeEach(() => {
    choice.mockReset()
    request.mockReset()
    emit.mockReset()
    toastError.mockReset()
    publishNotesApi({ notes: [mk(1)], update: vi.fn() })
  })

  it('missing note toasts and opens no dialog', async () => {
    await startAgentFrom({ kind: 'note', noteId: 'gone' })
    expect(toastError).toHaveBeenCalledWith("Couldn't find that note.")
    expect(choice).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })

  it('note source drafts @Name and attaches the note', async () => {
    choice.mockResolvedValue('builtin:kb')
    await startAgentFrom({ kind: 'note', noteId: 'n1' })
    const [mode, action] = request.mock.calls[0]
    expect(mode).toBe('chat')
    expect(action.draft).toBe('@Knowledge base creator ')
    expect(action.attachments).toHaveLength(1)
    expect(action.attachments[0].id).toBe('note:n1')
    expect(action.attachments[0].name).toBe('T1') // resolved from the bridge by id
    expect(action.source).toEqual({ kind: 'note', ref: 'n1' })
    expect(emit).toHaveBeenCalledWith('app:navigate', { path: '/ai' })
  })

  it('folder source caps at 20 notes and says so', async () => {
    choice.mockResolvedValue('builtin:kb')
    const notes = Array.from({ length: 25 }, (_, i) => mk(i))
    await startAgentFrom({ kind: 'folder', folderId: 'f1', folderName: 'Bio', notes })
    const action = request.mock.calls[0][1]
    expect(action.attachments).toHaveLength(20)
    expect(action.draft).toBe('@Knowledge base creator \n(First 20 of 25 notes in "Bio" attached.)')
    expect(action.source).toEqual({ kind: 'folder', ref: 'f1' })
  })

  it('dashboard source has no attachments', async () => {
    choice.mockResolvedValue('builtin:kb')
    await startAgentFrom({ kind: 'dashboard' })
    const action = request.mock.calls[0][1]
    expect(action.attachments).toEqual([])
    expect(action.source).toEqual({ kind: 'dashboard', ref: null })
  })

  it('cancel does nothing', async () => {
    choice.mockResolvedValue(null)
    await startAgentFrom({ kind: 'dashboard' })
    expect(request).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
  })
})

describe('noteMenuItems', () => {
  it('includes Run an agent…', () => {
    expect(noteMenuItems(mk(1)).some((i) => i.label === 'Run an agent…')).toBe(true)
  })
})
