// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('../../views/notes/working/useWorkingLayout', () => ({ openNoteInWorking: vi.fn() }))

import { invoke } from '@tauri-apps/api/core'
import type { NoteTemplate } from '../../core/templates/template'
import { setWorkspaceScope } from '../../hooks/useWorkspaceScope'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { viewStateByNote } from '../../views/notes/working/noteViewState'
import { openNoteInWorking } from '../../views/notes/working/useWorkingLayout'
import { makeNoteFromTemplate } from './makeNote'

const template: NoteTemplate = {
  id: 'user:1', version: 1, source: 'user', name: 'T', icon: 'x', description: '',
  fields: [{ key: 'course', label: 'Course', type: 'text', required: true }, { key: 'paper', label: 'Paper', type: 'file', required: false }],
  title: '{{course}} notes', body: '# {{course}}\n{{cursor}}\n{{paper}}',
}
const create = vi.fn(async (title: string, content: string) => ({ id: 'n1', title, content, tags: [], createdAt: 1, updatedAt: 1 }) as Note)
const called = (cmd: string) => vi.mocked(invoke).mock.calls.filter((c) => c[0] === cmd)

beforeEach(() => {
  vi.mocked(invoke).mockReset()
  vi.mocked(openNoteInWorking).mockClear()
  create.mockClear()
  setWorkspaceScope(null)
})

describe('makeNoteFromTemplate', () => {
  it('creates the note, stores the answers and places the caret', async () => {
    const note = await makeNoteFromTemplate(template, { course: 'ML' }, { create })
    expect(create).toHaveBeenCalledWith('ML notes', '# ML\n\n')
    expect(note.title).toBe('ML notes')
    expect(called('set_note_fields')[0][1]).toEqual({ noteId: 'n1', templateId: 'user:1', answers: { course: 'ML' } })
    expect(viewStateByNote.get('n1')).toMatchObject({ anchor: 5 })
    expect(openNoteInWorking).toHaveBeenCalledWith('n1', undefined)
  })

  it('tags a file and re-saves so the automatic tags see it', async () => {
    const update = vi.fn().mockResolvedValue(undefined)
    await makeNoteFromTemplate(template, { course: 'ML', paper: { file: 'u.pdf', name: 'A.pdf' } }, { create, update })
    expect(called('register_media_ref')[0][1]).toEqual({ noteId: 'n1', mediaType: 'pdf', filename: 'u.pdf' })
    expect(update).toHaveBeenCalledWith('n1', 'ML notes', expect.stringContaining('jnana-asset://u.pdf'))
  })

  it('still opens the note when the answers fail, with one toast', async () => {
    const error = vi.spyOn(toast, 'error')
    vi.mocked(invoke).mockRejectedValue('no')
    await expect(makeNoteFromTemplate(template, { course: 'ML' }, { create })).resolves.toMatchObject({ id: 'n1' })
    expect(error).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith("The note was made, but its answers weren't saved.")
    expect(openNoteInWorking).toHaveBeenCalled()
    error.mockRestore()
  })

  it('rejects and stores nothing when the note fails', async () => {
    create.mockRejectedValueOnce('no')
    await expect(makeNoteFromTemplate(template, { course: 'ML' }, { create })).rejects.toBe('no')
    expect(invoke).not.toHaveBeenCalled()
    expect(openNoteInWorking).not.toHaveBeenCalled()
  })

  it('files the note into the scoped workspace', async () => {
    setWorkspaceScope('w1')
    await makeNoteFromTemplate(template, { course: 'ML' }, { create })
    expect(called('add_workspace_note')[0][1]).toEqual({ workspaceId: 'w1', noteId: 'n1' })
  })
})
