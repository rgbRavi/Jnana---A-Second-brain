// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
const complete = vi.fn()
vi.mock('../../core/ai/provider', () => ({ getChatProvider: () => ({ complete }), getEmbeddingProvider: () => ({}) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({ notes: [], create: vi.fn(), update: vi.fn() }) }))

import { invoke } from '@tauri-apps/api/core'
import { BUILTIN_TEMPLATES } from '../../core/templates/builtins'
import { renderTemplate } from '../../core/templates/render'
import type { NoteTemplate } from '../../core/templates/template'
import { loadTemplates } from '../../core/templates/templateStore'
import { getDialog, resolveDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'
import { noteMenuItems } from '../noteMenuItems'
import { importTemplate, removeTemplate, templateFromNote } from './templateActions'
import { TemplatesHost } from './TemplatesHost'
import { closeTemplates, getTemplateView, openTemplates } from './templateUiStore'

/** The picker behind the editor reads workspaces. */
const respond = (answers: Record<string, unknown> = {}) =>
  vi.mocked(invoke).mockImplementation(async (cmd) => answers[cmd] ?? (cmd === 'list_workspaces' ? [] : undefined))

const template: NoteTemplate = {
  id: 'user:1', version: 1, source: 'user', name: 'Lecture', icon: 'x', description: '',
  fields: [{ key: 'course', label: 'Course', type: 'text', required: false }],
  title: '{{course}}', body: 'About {{course}}',
}
const saves = () => vi.mocked(invoke).mock.calls.filter((c) => c[0] === 'save_note_template')
const savedDef = () => JSON.parse((saves()[0][1] as { template: { definition: string } }).template.definition) as NoteTemplate
const box = (name: string) => screen.getByLabelText(name) as HTMLInputElement
const type = (el: HTMLElement, value: string) => {
  fireEvent.change(el, { target: { value } })
  fireEvent.blur(el)
}
const answer = async (value: string | null) => {
  await waitFor(() => expect(getDialog()).toBeTruthy())
  act(() => resolveDialog(value))
}
const open = (t?: NoteTemplate) => {
  render(<TemplatesHost />)
  act(() => openTemplates({ view: 'edit', template: t }))
}
const bodyView = () => EditorView.findFromDOM(screen.getByLabelText('Body'))!
const bodyText = () => bodyView().state.doc.toString()
const setBody = (insert: string) => act(() => bodyView().dispatch({ changes: { from: 0, to: bodyView().state.doc.length, insert } }))
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }))

beforeEach(() => {
  vi.mocked(invoke).mockReset()
  respond()
  closeTemplates()
  if (getDialog()) resolveDialog(null)
})

describe('TemplateEditor', () => {
  it('renames a saved placeholder in title and body and sends the original key once', async () => {
    open(template)
    type(box('Placeholder for Course'), 'topic')
    type(box('Placeholder for Course'), 'subject')
    expect(box('Title').value).toBe('{{subject}}')
    expect(bodyText()).toBe('About {{subject}}')
    save()
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect((saves()[0][1] as { renames: unknown }).renames).toEqual([['course', 'subject']])
  })

  it("sends nothing for a new field's rename", async () => {
    open(template)
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }))
    const labels = () => screen.getAllByLabelText('Label')
    type(labels()[1], 'Week')
    type(labels()[1], 'Term')
    expect(screen.getByText('{{term}}')).toBeTruthy()
    save()
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect((saves()[0][1] as { renames: unknown }).renames).toEqual([])
    expect(savedDef().fields.map((f) => f.key)).toEqual(['course', 'term'])
  })

  it('removes a used field from the text when asked, then offers its saved answers', async () => {
    respond({ count_field_answers: 2 })
    open(template)
    fireEvent.click(screen.getByRole('button', { name: 'Remove Course' }))
    await answer('strip')
    await waitFor(() => expect(bodyText()).toBe('About '))
    expect(box('Title').value).toBe('')
    save()
    await waitFor(() => expect(getDialog()?.title).toBe('Answers to removed fields'))
    await answer('remove')
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('remove_field_answers', { templateId: 'user:1', keys: ['course'] }))
  })

  it('stays open with its text when the save fails', async () => {
    const error = vi.spyOn(toast, 'error')
    vi.mocked(invoke).mockRejectedValue('no')
    open(template)
    fireEvent.change(box('Name'), { target: { value: 'Changed' } })
    save()
    await waitFor(() => expect(error).toHaveBeenCalledWith("Couldn't save the template."))
    expect(box('Name').value).toBe('Changed')
    error.mockRestore()
  })

  it('asks before Esc discards changes', async () => {
    open(template)
    fireEvent.change(box('Name'), { target: { value: 'Changed' } })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await waitFor(() => expect(getDialog()?.title).toBe('Discard changes?'))
    await answer(null)
    expect(box('Name').value).toBe('Changed')
  })
})

describe('drafting', () => {
  const describeBox = () => screen.getByLabelText(/with AI$/)

  it('fills the form and saves nothing; a kept key keeps its answers', async () => {
    respond({ get_ai_config: { enabled: true, chatBaseUrl: 'http://localhost' } })
    complete.mockResolvedValue(JSON.stringify({ ...template, name: 'Drafted', body: 'New {{course}}' }))
    open(template)
    fireEvent.change(describeBox(), { target: { value: 'tidy it' } })
    await waitFor(() => expect((screen.getByRole('button', { name: 'Revise' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Revise' }))
    await waitFor(() => expect(box('Name').value).toBe('Drafted'))
    await waitFor(() => expect(bodyText()).toBe('New {{course}}'))
    expect(saves()).toHaveLength(0)
    expect(screen.getByLabelText('Placeholder for Course')).toBeTruthy()
  })

  it('is disabled while AI is off', async () => {
    respond({ get_ai_config: { enabled: false } })
    open()
    fireEvent.change(describeBox(), { target: { value: 'a lab' } })
    await screen.findByText('Turn on AI in Settings → AI to draft a template.')
    expect((screen.getByRole('button', { name: 'Draft' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('template actions', () => {
  it("resets a changed built-in by deleting its row", async () => {
    const builtin = BUILTIN_TEMPLATES[0]
    respond({ list_note_templates: [{ id: builtin.id, definition: JSON.stringify(builtin), createdAt: 1, updatedAt: 1 }] })
    await loadTemplates()
    const done = removeTemplate(builtin)
    expect(getDialog()?.title).toBe('Reset to default')
    await answer('confirm')
    await done
    expect(invoke).toHaveBeenCalledWith('delete_note_template', { id: builtin.id })
  })

  it('never keeps an imported id', async () => {
    await importTemplate(new File([JSON.stringify(template)], 'a.json'))
    const view = getTemplateView()
    expect(view?.view === 'edit' && view.template?.id).toBe('')
  })

  it('makes a template that renders a note back as written', async () => {
    vi.mocked(invoke).mockResolvedValue({ id: 'n', title: 'N', content: 'on {{date}}', tags: [], createdAt: 0, updatedAt: 0 })
    await templateFromNote('n')
    const view = getTemplateView()
    const made = view?.view === 'edit' ? view.template! : undefined
    expect(renderTemplate(made!, {}, new Date()).body).toBe('on {{date}}')
  })

  it('offers "Save as template" for text notes only', () => {
    const has = (kind: string | null) => noteMenuItems({ id: 'n', kind }).some((i) => i.label === 'Save as template…')
    expect(has(null)).toBe(true)
    expect(has('canvas')).toBe(false)
  })
})

describe('AI sections', () => {
  const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add AI section' }))
  const selected = () => bodyView().state.sliceDoc(bodyView().state.selection.main.from, bodyView().state.selection.main.to)

  it('adds a section at the end of an untouched body, else at the caret, instruction selected', () => {
    open(template)
    add()
    expect(bodyText()).toBe('About {{course}}<<ai: What to write here>>')
    expect(selected()).toBe('What to write here')
    setBody('ab')
    act(() => { bodyView().focus(); bodyView().dispatch({ selection: { anchor: 1 } }) })
    add()
    expect(bodyText()).toBe('a<<ai: What to write here>>b')
    expect(selected()).toBe('What to write here')
    expect(screen.getByText('AI writes <<ai: …>> sections when the note is made. \\<<ai: writes it as plain text.')).toBeTruthy()
    expect(screen.queryByText('Only the first 10 AI sections are filled.')).toBeNull()
    setBody('<<ai: x>>\n'.repeat(11))
    expect(screen.getByText('Only the first 10 AI sections are filled.')).toBeTruthy()
  })

  it('previews a section as text, without calling a model', () => {
    complete.mockClear()
    open({ ...template, body: '<<ai: Sum up {{course}}>>' })
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(screen.getByText('AI writes: Sum up Course')).toBeTruthy()
    expect(complete).not.toHaveBeenCalled()
  })
})

describe('formatting tools', () => {
  it('formats a placeholder and keeps it as typed', () => {
    open(template)
    act(() => bodyView().dispatch({ selection: { anchor: 6, head: 16 } }))
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }))
    expect(bodyText()).toBe('About **{{course}}**')
  })

  it('closes the palette first on Esc', () => {
    open(template)
    fireEvent.click(screen.getByRole('button', { name: 'Text colour' }))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(getTemplateView()?.view).toBe('edit')
  })

  it('closes the table size picker first on Esc, typed from the body', () => {
    open(template)
    fireEvent.change(box('Name'), { target: { value: 'Changed' } })
    fireEvent.contextMenu(bodyView().contentDOM)
    fireEvent.click(screen.getByText('Add table'))
    expect(screen.getByRole('dialog', { name: 'Insert table' })).toBeTruthy()
    fireEvent.keyDown(bodyView().contentDOM, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Insert table' })).toBeNull()
    expect(getDialog()).toBeFalsy()
  })

  it('closes the right-click menu first on Esc', () => {
    open(template)
    fireEvent.change(box('Name'), { target: { value: 'Changed' } })
    fireEvent.contextMenu(bodyView().contentDOM)
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(getDialog()).toBeFalsy()
  })

  it('asks before Esc drops a table cell that is still being typed in', async () => {
    open({ ...template, body: '```table\nA,B\n1,2\n```' })
    const cell = document.querySelector<HTMLTextAreaElement>('textarea[data-r="1"][data-c="0"]')!
    cell.focus()
    fireEvent.change(cell, { target: { value: '9' } })
    fireEvent.keyDown(cell, { key: 'Escape' })
    await waitFor(() => expect(getDialog()?.title).toBe('Discard changes?'))
    await answer(null)
    expect(bodyText()).toContain('9,2')
  })

  it('keeps focus on Save when the save is refused', () => {
    open({ ...template, name: '' })
    const button = screen.getByRole('button', { name: 'Save' })
    button.focus()
    fireEvent.click(button)
    expect(screen.getByRole('alert').textContent).toContain('The name must be')
    expect(document.activeElement).toBe(button)
  })

  it('closes an untouched body with Windows line ends without asking', () => {
    open({ ...template, body: 'a\r\nb' })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(getDialog()).toBeFalsy()
    expect(getTemplateView()?.view).not.toBe('edit')
  })

  it('says AI cannot fill a table cell, and still saves', async () => {
    open({ ...template, body: '```table\nA\n<<ai: x>>\n```' })
    expect(screen.getByText('AI can\'t fill a table cell, so <<ai: …>> stays as written there.')).toBeTruthy()
    save()
    await waitFor(() => expect(saves()).toHaveLength(1))
  })
})

describe('table fields', () => {
  it('asks for columns, saves them, previews them and keeps a table out of the title', async () => {
    open({ ...template, title: '', body: '{{results}}', fields: [{ key: 'results', label: 'Results', type: 'text', required: false }] })
    fireEvent.click(screen.getByRole('combobox', { name: /^Type of Results/ }))
    fireEvent.pointerDown(screen.getByRole('option', { name: 'Table' }))
    const columns = () => screen.getByLabelText('Columns, one per line') as HTMLTextAreaElement
    expect(columns().value).toBe('Column 1\nColumn 2')
    expect(screen.queryByLabelText('Default')).toBeNull()
    fireEvent.change(columns(), { target: { value: 'Reading\nUnit\n' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    for (const name of ['Reading', 'Unit']) expect(screen.getAllByText(name, { selector: 'th, td, th *, td *' }).length).toBeGreaterThan(0)
    expect(screen.getAllByText('…')).toHaveLength(2)
    fireEvent.change(box('Title'), { target: { value: '{{results}}' } })
    save()
    expect(screen.getByRole('alert').textContent).toContain("{{results}} is a table, so it can't be used in the title.")
    fireEvent.change(box('Title'), { target: { value: '' } })
    save()
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(savedDef().fields[0].columns).toEqual(['Reading', 'Unit'])
  })
})
