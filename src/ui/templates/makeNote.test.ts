// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('../../core/ai/config', () => ({ loadAiConfig: vi.fn() }))
vi.mock('./fillNote', () => ({ fillNote: vi.fn(async () => {}) }))
vi.mock('../../views/notes/working/useWorkingLayout', () => ({ openNoteInWorking: vi.fn() }))

import { invoke } from '@tauri-apps/api/core'
import { loadAiConfig } from '../../core/ai/config'
import { BUILTIN_TEMPLATES } from '../../core/templates/builtins'
import { registerPlaceholder, unregisterPlaceholders } from '../../core/templates/placeholders'
import { UNFILLED } from '../../core/templates/render'
import type { NoteTemplate } from '../../core/templates/template'
import { setWorkspaceScope } from '../../hooks/useWorkspaceScope'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { viewStateByNote } from '../../views/notes/working/noteViewState'
import { openNoteInWorking } from '../../views/notes/working/useWorkingLayout'
import { fillNote } from './fillNote'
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
  vi.mocked(loadAiConfig).mockReset()
  vi.mocked(fillNote).mockClear()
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

  it('keeps the period with a template that has no fields', async () => {
    const daily = BUILTIN_TEMPLATES.find((t) => t.id === 'builtin:daily')!
    await makeNoteFromTemplate(daily, {}, { create })
    expect(called('set_note_fields')).toHaveLength(0)
    await makeNoteFromTemplate(daily, {}, { create, period: 'day:2026-12-25' })
    expect(called('set_note_fields')[0][1]).toEqual({ noteId: 'n1', templateId: 'builtin:daily', answers: { _period: 'day:2026-12-25' } })
  })

  it('makes the note when a placeholder fails, with one toast', async () => {
    const error = vi.spyOn(toast, 'error')
    registerPlaceholder('p', { name: 'w', label: 'W', run: () => { throw new Error('no') } })
    await makeNoteFromTemplate({ ...template, fields: [], title: 'T', body: '{{w}} {{w:a}}' }, {}, { create })
    expect(create).toHaveBeenCalledWith('T', '{{w}} {{w:a}}')
    expect(error).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith("A plugin couldn't fill {{w}}, so it was left as written.")
    unregisterPlaceholders('p')
    error.mockRestore()
  })

  it('files the note into the scoped workspace', async () => {
    setWorkspaceScope('w1')
    await makeNoteFromTemplate(template, { course: 'ML' }, { create })
    expect(called('add_workspace_note')[0][1]).toEqual({ workspaceId: 'w1', noteId: 'n1' })
  })
})

describe('a template with AI sections', () => {
  const ai: NoteTemplate = { ...template, fields: [], title: 'T', body: '<<ai: a>>\n<<ai: b>>' }
  const on = { enabled: true, chatModel: 'm' } as never

  it('reads no AI config without sections', async () => {
    await makeNoteFromTemplate(template, { course: 'ML' }, { create })
    expect(loadAiConfig).not.toHaveBeenCalled()
    expect(fillNote).not.toHaveBeenCalled()
  })

  it('keeps the unfilled lines and says so when AI is off', async () => {
    const info = vi.spyOn(toast, 'info')
    vi.mocked(loadAiConfig).mockResolvedValue({ enabled: false, chatModel: 'm' } as never)
    await makeNoteFromTemplate(ai, {}, { create })
    expect(create).toHaveBeenCalledWith('T', `${UNFILLED}\n${UNFILLED}`)
    expect(info.mock.calls).toEqual([["AI is off, so 2 sections weren't filled."]])
    vi.mocked(loadAiConfig).mockResolvedValue({ enabled: true, chatModel: '' } as never)
    await makeNoteFromTemplate({ ...ai, body: '<<ai: a>>' }, {}, { create })
    expect(info).toHaveBeenLastCalledWith("AI is off, so 1 section wasn't filled.")
    expect(fillNote).not.toHaveBeenCalled()
    info.mockRestore()
  })

  it('starts the fill before the note opens', async () => {
    vi.mocked(loadAiConfig).mockResolvedValue(on)
    let openedFirst = true
    vi.mocked(fillNote).mockImplementationOnce(() => {
      openedFirst = vi.mocked(openNoteInWorking).mock.calls.length > 0
      return new Promise<void>(() => {})
    })
    await makeNoteFromTemplate(ai, {}, { create })
    expect(openedFirst).toBe(false)
    expect(openNoteInWorking).toHaveBeenCalled()
    expect(vi.mocked(fillNote).mock.calls[0][1]).toMatchObject({ title: 'T', sections: [{ instruction: 'a' }, { instruction: 'b' }], answers: {} })
  })

  it('still opens the note when the AI config cannot be read', async () => {
    vi.mocked(loadAiConfig).mockRejectedValue('no')
    await expect(makeNoteFromTemplate(ai, {}, { create })).resolves.toMatchObject({ id: 'n1' })
    expect(openNoteInWorking).toHaveBeenCalled()
    expect(fillNote).not.toHaveBeenCalled()
  })
})
