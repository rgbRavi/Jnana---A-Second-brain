// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue(undefined) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
const create = vi.fn()
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({ notes: [], create, update: vi.fn() }) }))
vi.mock('./makeNote', () => ({
  makeNoteFromTemplate: (t: unknown, answers: unknown, deps: { create: (...a: unknown[]) => unknown }) => deps.create(t, answers),
}))

import { formatPattern } from '../../core/templates/render'
import { getDialog, resolveDialog } from '../../lib/dialog'
import type { NoteTemplate } from '../../core/templates/template'
import { TemplatesHost } from './TemplatesHost'
import { closeTemplates, openTemplates } from './templateUiStore'

const template: NoteTemplate = {
  id: 'user:1', version: 1, source: 'user', name: 'Lecture', icon: 'x', description: '', title: '{{course}}', body: '',
  fields: [
    { key: 'course', label: 'Course', type: 'text', required: true },
    { key: 'number', label: 'Number', type: 'number', required: false },
    { key: 'on', label: 'Date', type: 'date', required: false, default: 'today' },
  ],
}
const button = () => screen.getByRole('button', { name: 'Create' })
const course = () => screen.getByLabelText(/^Course/) as HTMLInputElement

beforeEach(() => {
  create.mockReset()
  closeTemplates()
  render(<TemplatesHost />)
  act(() => openTemplates({ view: 'form', template }))
})

describe('TemplateForm', () => {
  it('blocks and focuses an empty required field', () => {
    fireEvent.click(button())
    expect(screen.getByRole('alert').textContent).toBe('Course is required.')
    expect(document.activeElement).toBe(course())
    expect(create).not.toHaveBeenCalled()
  })

  it('starts a date at today, stores a number, and drops a cleared one', async () => {
    const number = screen.getByLabelText('Number')
    expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe(formatPattern(new Date(), 'YYYY-MM-DD'))
    fireEvent.change(course(), { target: { value: 'ML' } })
    fireEvent.change(number, { target: { value: '7' } })
    create.mockRejectedValueOnce('no')
    fireEvent.click(button())
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create.mock.calls[0][1]).toMatchObject({ course: 'ML', number: 7 })
    // A failed create keeps what was typed.
    await waitFor(() => expect((button() as HTMLButtonElement).disabled).toBe(false))
    expect(course().value).toBe('ML')
    fireEvent.change(number, { target: { value: '' } })
    fireEvent.click(button())
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2))
    expect(create.mock.calls[1][1]).not.toHaveProperty('number')
  })

  it('blocks a required table with no filled row', () => {
    const fields: NoteTemplate['fields'] = [{ key: 'results', label: 'Results', type: 'table', required: true, columns: ['A'] }]
    act(() => { closeTemplates(); openTemplates({ view: 'form', template: { ...template, title: '', fields } }) })
    fireEvent.click(button())
    expect(screen.getByRole('alert').textContent).toBe('Results is required.')
    expect(create).not.toHaveBeenCalled()
  })

  it('keeps focus in the dialog when the first field cannot autofocus', () => {
    const fields: NoteTemplate['fields'] = [{ key: 'kind', label: 'Kind', type: 'choice', required: false, options: ['a'] }]
    act(() => { closeTemplates(); openTemplates({ view: 'form', template: { ...template, fields } }) })
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
  })

  it('makes one note for two clicks', async () => {
    create.mockReturnValue(new Promise(() => {}))
    fireEvent.change(course(), { target: { value: 'ML' } })
    fireEvent.click(button())
    fireEvent.click(button())
    fireEvent.submit(button().closest('form')!)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('in insert mode asks no file field and makes no note', async () => {
    const insert = vi.fn()
    const withFile: NoteTemplate = {
      ...template, body: '{{course}}{{paper}}{{cursor}}',
      fields: [template.fields[0], { key: 'paper', label: 'Paper', type: 'file', required: true }],
    }
    act(() => { closeTemplates(); openTemplates({ view: 'form', template: withFile, insert }) })
    expect(screen.queryByText('Paper')).toBeNull()
    fireEvent.change(course(), { target: { value: 'ML' } })
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }))
    await waitFor(() => expect(insert).toHaveBeenCalledWith('ML', 2))
    expect(create).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('the AI line', () => {
  const line = 'If AI is on, it writes 2 sections from these answers and any file you attach.'
  const ai = { ...template, body: '<<ai: a>> <<ai: b>>' }

  it('tells what is sent before Create, and only then', () => {
    expect(screen.queryByText(/If AI is on/)).toBeNull()
    act(() => openTemplates({ view: 'form', template: ai }))
    expect(screen.getByText(line)).toBeTruthy()
    act(() => openTemplates({ view: 'form', template: ai, insert: () => {} }))
    expect(screen.getByRole('button', { name: 'Insert' })).toBeTruthy()
    expect(screen.queryByText(/If AI is on/)).toBeNull()
  })
})

describe('long text answers', () => {
  const fields: NoteTemplate['fields'] = [{ key: 'notes', label: 'Notes', type: 'longtext', required: true }]
  const view = () => EditorView.findFromDOM(screen.getByLabelText('Notes'))!
  const write = (insert: string) => act(() => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert } }))
  beforeEach(() => act(() => { closeTemplates(); openTemplates({ view: 'form', template: { ...template, title: '', fields } }) }))

  it('focuses the text box, not Bold, when empty, and passes on what was typed', async () => {
    ;(document.activeElement as HTMLElement).blur()
    fireEvent.click(button())
    expect(screen.getByRole('alert').textContent).toBe('Notes is required.')
    expect(document.activeElement).toBe(view().contentDOM)
    write('- a\n- b')
    fireEvent.click(button())
    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(create.mock.calls[0][1]).toEqual({ notes: '- a\n- b' })
  })

  it('blocks an answer over the limit', () => {
    write('x'.repeat(20_001))
    fireEvent.click(button())
    expect(screen.getByRole('alert').textContent).toBe('Notes must be 20,000 characters or fewer.')
    expect(create).not.toHaveBeenCalled()
  })

  it('asks before Esc drops what was typed', async () => {
    write('a')
    fireEvent.keyDown(view().contentDOM, { key: 'Escape' })
    await waitFor(() => expect(getDialog()?.title).toBe('Discard your answers?'))
    act(() => resolveDialog(null))
  })

  it('adds a table row without submitting the form', () => {
    write('```table\nA,B\n1,2\n```')
    const form = button().closest('form')!
    const buttons = Array.from(form.querySelectorAll('textarea[data-r]')[0].closest('.cm-editor')!.querySelectorAll('button'))
    expect(buttons.filter((b) => b.getAttribute('type') !== 'button')).toEqual([])
    const rows = () => form.querySelectorAll('textarea[data-c="0"]').length
    const before = rows()
    fireEvent.click(screen.getByRole('button', { name: /Row$/ }))
    expect(rows()).toBe(before + 1)
    expect(create).not.toHaveBeenCalled()
  })

  it("ignores a submit from a button inside the text", () => {
    write('a')
    const own = button().closest('form')!.querySelector('[data-field]')!.appendChild(document.createElement('button'))
    fireEvent.click(own)
    expect(create).not.toHaveBeenCalled()
  })
})

describe('table answers', () => {
  it('focuses Add row when empty, and passes on a filled table', async () => {
    const fields: NoteTemplate['fields'] = [{ key: 'results', label: 'Results', type: 'table', required: true, columns: ['A', 'B'] }]
    act(() => { closeTemplates(); openTemplates({ view: 'form', template: { ...template, title: '', fields } }) })
    ;(document.activeElement as HTMLElement).blur()
    fireEvent.click(button())
    const addRow = screen.getByRole('button', { name: 'Add row' })
    expect(document.activeElement).toBe(addRow)
    fireEvent.click(addRow)
    fireEvent.change(screen.getByLabelText('B, row 1'), { target: { value: '2' } })
    fireEvent.click(button())
    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(create.mock.calls[0][1]).toEqual({ results: { columns: ['A', 'B'], rows: [['', '2']] } })
  })
})
