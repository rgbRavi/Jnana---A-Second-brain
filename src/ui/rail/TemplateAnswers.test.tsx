// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { invoke } from '@tauri-apps/api/core'
import { toast } from '../../lib/toast'
import { BUILTIN_TEMPLATES } from '../../core/templates/builtins'
import { removeFieldAnswers } from '../../core/templates/noteFields'
import { loadTemplates, saveTemplate } from '../../core/templates/templateStore'
import { TemplateAnswers } from './TemplateAnswers'

const row = { noteId: 'n1', templateId: 'builtin:lecture', answers: { course: 'ML', gone: 'kept' } }
const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter((c) => c[0] === cmd)
const course = () => screen.getByLabelText(/^Course/) as HTMLInputElement
const mount = () => render(<TemplateAnswers noteId="n1" notes={[]} />)
const serve = (fields: unknown, write: () => Promise<unknown> = async () => undefined) =>
  vi.mocked(invoke).mockImplementation((async (cmd: string) => (cmd === 'get_note_fields' ? fields : write())) as never)

beforeEach(() => { vi.mocked(invoke).mockReset() })

describe('TemplateAnswers', () => {
  it('shows nothing for a plain note', async () => {
    serve(null)
    const { container } = mount()
    await act(async () => {})
    expect(container.textContent).toBe('')
  })

  it('never shows the period, and keeps it when saving', async () => {
    serve({ noteId: 'n1', templateId: 'builtin:daily', answers: { _period: 'day:2026-12-25' } })
    const only = mount()
    await act(async () => {})
    expect(only.container.textContent).toBe('')
    only.unmount()
    serve({ ...row, answers: { course: 'ML', _period: 'day:2026-12-25' } })
    mount()
    await waitFor(() => expect(course().value).toBe('ML'))
    expect(screen.queryByText('_period')).toBeNull()
    fireEvent.change(course(), { target: { value: 'AI' } })
    fireEvent.blur(course())
    await waitFor(() => expect(calls('set_note_fields')).toHaveLength(1))
    expect(calls('set_note_fields')[0][1]).toMatchObject({ answers: { course: 'AI', _period: 'day:2026-12-25' } })
  })

  it('saves on blur without touching the note, and lists answers of removed fields', async () => {
    serve(row)
    mount()
    await waitFor(() => expect(course().value).toBe('ML'))
    expect(screen.getByText('kept')).toBeTruthy()
    fireEvent.change(course(), { target: { value: 'AI' } })
    expect(calls('set_note_fields')).toHaveLength(0)
    fireEvent.blur(course())
    await waitFor(() => expect(calls('set_note_fields')).toHaveLength(1))
    expect(calls('set_note_fields')[0][1]).toMatchObject({ answers: { course: 'AI', gone: 'kept' } })

    fireEvent.click(screen.getByRole('button', { name: 'Remove gone' }))
    await waitFor(() => expect(calls('set_note_fields')).toHaveLength(2))
    expect(calls('set_note_fields')[1][1]).toMatchObject({ answers: { course: 'AI' } })
    expect(calls('save_note')).toHaveLength(0)
  })

  it('shows the old value again when the save fails', async () => {
    const error = vi.spyOn(toast, 'error')
    serve(row, () => Promise.reject('no'))
    mount()
    await waitFor(() => expect(course().value).toBe('ML'))
    fireEvent.change(course(), { target: { value: 'AI' } })
    fireEvent.blur(course())
    await waitFor(() => expect(course().value).toBe('ML'))
    expect(error).toHaveBeenCalledWith("Couldn't save the answer.")
    error.mockRestore()
  })
})

describe('TemplateAnswers when its template is rewritten', () => {
  const lecture = BUILTIN_TEMPLATES.find((t) => t.id === 'builtin:lecture')!
  const renamed = { ...lecture, fields: lecture.fields.map((f) => (f.key === 'course' ? { ...f, key: 'subject', label: 'Subject' } : f)) }
  /** `db` is what Rust holds; the two rewriting commands change it as Rust would. */
  let db: Record<string, string>
  let write: () => Promise<unknown>
  const writes = () => calls('set_note_fields').map((c) => (c[1] as { answers: unknown }).answers)
  const box = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement
  const type = (label: RegExp, value: string) => fireEvent.change(box(label), { target: { value } })
  const rename = () => act(async () => { await saveTemplate(renamed, [['course', 'subject']]) })

  beforeEach(async () => {
    db = { course: 'ML', topic: 'Trees' }
    write = async () => undefined
    vi.mocked(invoke).mockImplementation((async (cmd: string) => {
      if (cmd === 'get_note_fields') return { noteId: 'n1', templateId: 'builtin:lecture', answers: { ...db } }
      if (cmd === 'list_note_templates') return []
      if (cmd === 'save_note_template') { const { course: moved, ...rest } = db; db = { ...rest, subject: moved } }
      if (cmd === 'remove_field_answers') { const { course: _gone, ...rest } = db; db = rest }
      if (cmd === 'set_note_fields') return write()
    }) as never)
    await loadTemplates()
  })

  const ready = async () => {
    const view = mount()
    await waitFor(() => expect(course().value).toBe('ML'))
    return view
  }

  it('writes a renamed answer under its new key only', async () => {
    await ready()
    await rename()
    expect(box(/^Subject/).value).toBe('ML')
    type(/^Topic/, 'Graphs')
    fireEvent.blur(box(/^Topic/))
    await waitFor(() => expect(writes()).toEqual([{ subject: 'ML', topic: 'Graphs' }]))
  })

  it('does not bring back removed answers', async () => {
    await ready()
    await act(async () => { await removeFieldAnswers('builtin:lecture', ['course']) })
    type(/^Topic/, 'Graphs')
    fireEvent.blur(box(/^Topic/))
    await waitFor(() => expect(writes()).toEqual([{ topic: 'Graphs' }]))
  })

  it('writes nothing when unmounted after a rename', async () => {
    const { unmount } = await ready()
    await rename()
    unmount()
    await act(async () => {})
    expect(writes()).toEqual([])
  })

  it('keeps an unsaved draft under its new key', async () => {
    const { unmount } = await ready()
    type(/^Course/, 'AI')
    await rename()
    unmount()
    await waitFor(() => expect(writes()).toEqual([{ subject: 'AI', topic: 'Trees' }]))
  })

  it('does not restore the old key when a write in flight fails after a rename', async () => {
    let fail!: (e: unknown) => void
    write = () => new Promise((_, reject) => { fail = reject })
    await ready()
    type(/^Course/, 'AI')
    fireEvent.blur(course())
    await rename()
    await act(async () => fail('no'))
    write = async () => undefined
    type(/^Topic/, 'Graphs')
    fireEvent.blur(box(/^Topic/))
    await waitFor(() => expect(writes().slice(-1)[0]).toEqual({ subject: 'ML', topic: 'Graphs' }))
  })
})

describe('long text answers in the rail', () => {
  const lecture = BUILTIN_TEMPLATES.find((t) => t.id === 'builtin:lecture')!
  const long = { ...lecture, id: 'user:long', source: 'user' as const, fields: [{ key: 'notes', label: 'Notes', type: 'longtext' as const, required: false }] }
  const stored = { noteId: 'n1', templateId: 'user:long', answers: { notes: 'a' } }
  const writes = () => calls('set_note_fields').map((c) => (c[1] as { answers: unknown }).answers)
  const view = () => EditorView.findFromDOM(screen.getByLabelText('Notes'))!
  const write = (insert: string) => act(() => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert } }))
  const serveWith = async (answers: Record<string, unknown>, templates: unknown[] = [{ id: long.id, definition: JSON.stringify(long), createdAt: 1, updatedAt: 1 }]) => {
    vi.mocked(invoke).mockImplementation((async (cmd: string) =>
      cmd === 'list_note_templates' ? templates : cmd === 'get_note_fields' ? { ...stored, answers } : undefined) as never)
    await loadTemplates()
    const r = mount()
    await act(async () => {})
    return r
  }

  it('saves once when focus leaves the whole field', async () => {
    await serveWith(stored.answers)
    write('b')
    const bold = screen.getByRole('button', { name: 'Bold' })
    await act(async () => { fireEvent.blur(view().contentDOM, { relatedTarget: bold }) })
    expect(writes()).toEqual([])
    await act(async () => { fireEvent.blur(bold, { relatedTarget: document.body }) })
    expect(writes()).toEqual([{ notes: 'b' }])
  })

  it('writes nothing over the limit, and says why', async () => {
    const error = vi.spyOn(toast, 'error')
    await serveWith(stored.answers)
    write('x'.repeat(20_001))
    await act(async () => { fireEvent.blur(view().contentDOM) })
    expect(error).toHaveBeenCalledWith('Notes must be 20,000 characters or fewer.')
    expect(writes()).toEqual([])
    error.mockRestore()
  })

  it('saves unsaved text when unmounted', async () => {
    const { unmount } = await serveWith(stored.answers)
    write('b')
    await act(async () => unmount())
    expect(writes()).toEqual([{ notes: 'b' }])
  })

  it("keeps a deleted template's number box while it is cleared and retyped", async () => {
    await serveWith({ number: 7 }, [])
    const box = screen.getByLabelText('number') as HTMLInputElement
    box.focus()
    for (const value of ['', '8']) {
      fireEvent.change(box, { target: { value } })
      expect(screen.getByLabelText('number')).toBe(box)
      expect(document.activeElement).toBe(box)
    }
    await act(async () => { box.blur() })
    expect(writes()).toEqual([{ number: 8 }])
  })

  it("keeps the line breaks of a deleted template's answer", async () => {
    await serveWith({ notes: 'a\nb' }, [])
    const box = screen.getByLabelText('notes') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'a\nbc' } })
    await act(async () => { fireEvent.blur(box) })
    expect(writes()).toEqual([{ notes: 'a\nbc' }])
  })
})

describe('table answers in the rail', () => {
  it('saves the whole table on leaving, under the column names it was saved with', async () => {
    const lecture = BUILTIN_TEMPLATES.find((t) => t.id === 'builtin:lecture')!
    const t = { ...lecture, id: 'user:table', source: 'user' as const, fields: [{ key: 'r', label: 'Results', type: 'table' as const, required: false, columns: ['Renamed', 'Too'] }] }
    const answers = { r: { columns: ['A', 'B'], rows: [['1', '2']] } }
    vi.mocked(invoke).mockImplementation((async (cmd: string) =>
      cmd === 'list_note_templates' ? [{ id: t.id, definition: JSON.stringify(t), createdAt: 1, updatedAt: 1 }]
        : cmd === 'get_note_fields' ? { noteId: 'n1', templateId: t.id, answers } : undefined) as never)
    await loadTemplates()
    mount()
    await act(async () => {})
    const cell = screen.getByLabelText('B, row 1')
    fireEvent.change(cell, { target: { value: '9' } })
    await act(async () => { fireEvent.blur(cell, { relatedTarget: screen.getByLabelText('A, row 1') }) })
    expect(calls('set_note_fields')).toHaveLength(0)
    await act(async () => { fireEvent.blur(cell) })
    expect(calls('set_note_fields').map((c) => (c[1] as { answers: unknown }).answers)).toEqual([{ r: { columns: ['A', 'B'], rows: [['1', '9']] } }])
  })
})
