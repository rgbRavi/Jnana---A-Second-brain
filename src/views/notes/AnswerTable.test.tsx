// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
const ctx = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ctx.value }))
const ai = vi.hoisted(() => ({ on: false }))
vi.mock('../../hooks/useAiEnabled', () => ({ useAiEnabled: () => ai.on }))

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { MemoryRouter } from 'react-router-dom'
import { BUILTIN_TEMPLATES } from '../../core/templates/builtins'
import { deleteTemplate, saveTemplate } from '../../core/templates/templateStore'
import type { FocusState } from '../../core/ai/focusedScope'
import { clearViewState, getViewState } from '../../hooks/useViewState'
import type { Note } from '../../types'
import { DialogHost } from '../../ui/DialogHost'
import { WorkspaceNotes } from '../workspaces/WorkspaceNotes'
import Notes from './Notes'
import { NOTES_PREFS_KEY, setNotesViewPrefs } from './useNotesViewPrefs'

const lecture = BUILTIN_TEMPLATES[0]
const note = (id: string, title: string, updatedAt: number, content = '') =>
  ({ id, title, content, tags: [], createdAt: updatedAt, updatedAt }) as Note
// "Updated" order is a, c, b; by number it is b (2), a (10), c (none).
const notes = [note('a', 'Alpha', 3, 'zebra'), note('b', 'Beta', 1), note('c', 'Gamma', 2, 'zebra')]
let rows = [
  { noteId: 'a', templateId: lecture.id, answers: { course: 'ML', number: 10 } },
  { noteId: 'b', templateId: lecture.id, answers: { course: 'ml intro', number: 2 } },
  { noteId: 'c', templateId: lecture.id, answers: { course: 'Art' } },
]
const start = rows

const titles = () => [...document.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('button')!.textContent)
const headers = () => [...document.querySelectorAll('thead th')].map((th) => th.textContent)
const header = (name: string) => screen.getByRole('button', { name })
const choose = (select: RegExp, option: string | RegExp) => {
  fireEvent.click(screen.getByRole('combobox', { name: select }))
  fireEvent.pointerDown(screen.getByRole('option', { name: option }))
}
const open = async () => {
  const view = render(
    <MemoryRouter>
      <Notes />
      <DialogHost />
    </MemoryRouter>,
  )
  choose(/^View/, 'Table')
  await waitFor(() => expect(document.querySelector('tbody tr')).toBeTruthy())
  return view
}
const addCourseFilter = (text: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Add filter' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Course' }))
  fireEvent.change(screen.getByLabelText('Course contains'), { target: { value: text } })
}

beforeEach(async () => {
  cleanup()
  localStorage.clear()
  clearViewState()
  setNotesViewPrefs(NOTES_PREFS_KEY, { displayMode: 'card' })
  rows = start
  ai.on = false
  vi.mocked(invoke).mockReset().mockImplementation(async (cmd: string) => (cmd === 'list_note_fields' ? rows : []))
  ctx.value = { notes, loading: false, error: null, reload: vi.fn(), update: vi.fn(), remove: vi.fn(async () => true), updateTags: vi.fn(), create: vi.fn() }
  await deleteTemplate(lecture.id) // puts the default back
})

describe('Table view', () => {
  it('shows the fields as columns and sorts by one, blanks last both ways', async () => {
    await open()
    expect(headers()).toEqual(['Title', 'Course', 'Number', 'Date', 'Topic', 'Updated'])
    fireEvent.click(header('Number'))
    expect(titles()).toEqual(['Beta', 'Alpha', 'Gamma'])
    fireEvent.click(header('Number'))
    expect(titles()).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(header('Number').closest('th')!.getAttribute('aria-sort')).toBe('descending')
  })

  it('filters by an answer and by the gallery search', async () => {
    await open()
    addCourseFilter('ml')
    expect(titles()).toEqual(['Alpha', 'Beta'])
    expect(screen.getByText('2 of 3 notes')).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search notes' }), { target: { value: 'zebra' } })
    expect(titles()).toEqual(['Alpha'])
    fireEvent.change(screen.getByLabelText('Course contains'), { target: { value: 'nothing' } })
    expect(screen.getByText('No notes match these filters.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(titles()).toHaveLength(3)
  })

  it('selects a range in table order', async () => {
    await open()
    fireEvent.click(header('Number'))
    const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) })
    fireEvent.click(row('Beta'), { ctrlKey: true })
    fireEvent.click(row('Alpha'), { shiftKey: true })
    expect(screen.getByText('2 selected')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Gamma, selected' })).toBeNull()
  })

  it('opens the note menu with Shift+F10', async () => {
    await open()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Alpha' }), { key: 'F10', shiftKey: true })
    expect(screen.getByRole('menuitem', { name: 'Delete note' })).toBeTruthy()
  })

  it('saves a view, brings its filter back and asks before deleting it', async () => {
    await open()
    addCourseFilter('ml')
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }))
    fireEvent.change(await screen.findByPlaceholderText('Name'), { target: { value: 'ML' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update' })).toBeTruthy())
    fireEvent.change(screen.getByLabelText('Course contains'), { target: { value: 'art' } })
    expect(titles()).toEqual(['Gamma'])
    choose(/^Saved view/, 'ML')
    expect(titles()).toEqual(['Alpha', 'Beta'])
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Delete the view “ML”?')).toBeTruthy()
    expect(screen.getByRole('combobox', { name: /^Saved view/ })).toBeTruthy()
  })

  it('stays sorted by a field that is renamed', async () => {
    await open()
    fireEvent.click(header('Number'))
    const fields = lecture.fields.map((f) => (f.key === 'number' ? { ...f, key: 'no' } : f))
    rows = start.map((r) => ({ ...r, answers: { course: r.answers.course, ...('number' in r.answers ? { no: r.answers.number } : {}) } })) as typeof rows
    await act(async () => {
      await saveTemplate({ ...lecture, fields, title: '{{course}}', body: '' }, [['number', 'no']])
    })
    await waitFor(() => expect(header('Number').closest('th')!.getAttribute('aria-sort')).toBe('ascending'))
    await waitFor(() => expect(titles()).toEqual(['Beta', 'Alpha', 'Gamma']))
  })

  it('lists every row of a table answer, counting the note once', async () => {
    const lab = BUILTIN_TEMPLATES.find((t) => t.id === 'builtin:lab-report')!
    rows = [{ noteId: 'a', templateId: lab.id, answers: { experiment: 'Acid', results: { columns: ['Measurement'], rows: [['pH'], ['temp']] } } }] as unknown as typeof rows
    await open()
    choose(/^Rows/, 'Every row of Results')
    expect(titles()).toEqual(['Alpha', 'Alpha'])
    expect(screen.getByText('1 of 3 notes')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Alpha' })[0], { ctrlKey: true })
    expect(screen.getAllByRole('button', { name: 'Alpha, selected' })).toHaveLength(2)
  })

  it('offers a quiz only with AI on, over the selection in table order', async () => {
    const view = await open()
    expect(screen.queryByRole('button', { name: 'Quiz me' })).toBeNull()
    view.unmount()
    ai.on = true
    render(
      <MemoryRouter>
        <Notes />
      </MemoryRouter>,
    )
    await waitFor(() => expect(document.querySelector('tbody tr')).toBeTruthy())
    fireEvent.click(header('Number'))
    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }), { ctrlKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'Beta' }), { ctrlKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'Quiz me' }))
    expect(getViewState<FocusState>('ai.free.focus')!.selectedNotes.map((n) => n.title)).toEqual(['Beta', 'Alpha'])
  })

  it('says when a template has no notes yet', async () => {
    await open()
    choose(/^Template/, /Paper/)
    expect(screen.getByText('No notes made from Paper yet.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'New from template' })).toBeTruthy()
  })

  it('is not offered in a workspace', () => {
    render(
      <MemoryRouter>
        <WorkspaceNotes {...({ workspaceId: 'w', notes: [], noteIds: [], loading: false } as unknown as Parameters<typeof WorkspaceNotes>[0])} />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('combobox', { name: /^View/ }))
    expect(screen.getByRole('option', { name: 'Grid' })).toBeTruthy()
    expect(screen.queryByRole('option', { name: 'Table' })).toBeNull()
  })
})
