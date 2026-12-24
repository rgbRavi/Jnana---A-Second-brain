// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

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
    expect(box('Body').value).toBe('About {{subject}}')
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
    await waitFor(() => expect(box('Body').value).toBe('About '))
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
    expect(box('Body').value).toBe('New {{course}}')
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
  const body = () => box('Body') as unknown as HTMLTextAreaElement
  const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add AI section' }))
  const selected = () => body().value.slice(body().selectionStart, body().selectionEnd)

  it('adds a section at the end of an untouched body, else at the caret, instruction selected', () => {
    open(template)
    add()
    expect(body().value).toBe('About {{course}}<<ai: What to write here>>')
    expect(selected()).toBe('What to write here')
    fireEvent.change(body(), { target: { value: 'ab' } })
    body().focus()
    body().setSelectionRange(1, 1)
    add()
    expect(body().value).toBe('a<<ai: What to write here>>b')
    expect(selected()).toBe('What to write here')
    expect(screen.getByText('AI writes <<ai: …>> sections when the note is made. \\<<ai: writes it as plain text.')).toBeTruthy()
    expect(screen.queryByText('Only the first 10 AI sections are filled.')).toBeNull()
    fireEvent.change(body(), { target: { value: '<<ai: x>>\n'.repeat(11) } })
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
