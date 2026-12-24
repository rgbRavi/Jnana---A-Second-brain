// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// "The note you last had open" (lib/activeNote.ts) is sent to agents, so it must be the one the user opened.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_VAULT_ID, type Note } from '../../../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }))
const ctx = vi.hoisted(() => ({ notes: [] as unknown[], loading: false }))
vi.mock('../../../context/NotesContext', () => ({
  useNotesContext: () => ({ notes: ctx.notes, loading: ctx.loading, update: vi.fn(), remove: vi.fn(), create: vi.fn() }),
}))
vi.mock('../../../hooks/useComposer', () => ({ useComposer: () => ({ uploading: false, isRecording: false, toolbarProps: {} }) }))
vi.mock('../../../hooks/useFavourites', () => ({
  useFavourites: () => ({ addToFavourites: vi.fn(), removeFromFavourites: vi.fn(), fetchFavourites: async () => [] }),
}))
vi.mock('../../../hooks/useLinkRename', () => ({ useLinkRename: () => vi.fn() }))
vi.mock('../../../ui/editor/NoteRenderer', () => ({ NoteView: () => null, NoteTypeEditor: () => null }))
vi.mock('./TabStrip', () => ({ TabStrip: () => null }))
// The real editor takes the focus when its pane mounts.
vi.mock('../../../ui/editor/LiveEditor', async () => {
  const { forwardRef, useImperativeHandle, useRef } = await import('react')
  return {
    LiveEditor: forwardRef<unknown, { value: string }>(({ value }, ref) => {
      const el = useRef<HTMLTextAreaElement>(null)
      useImperativeHandle(ref, () => ({ focus: () => el.current?.focus(), getViewState: () => null, setViewState: () => {} }))
      return <textarea ref={el} aria-label={value} defaultValue={value} />
    }),
  }
})

import { lastOpenNoteId, noteOpened } from '../../../lib/activeNote'
import { allGroups } from './layout'
import { getWorkingLayout, openNoteInWorking, setWorkingActiveGroup, setWorkingActiveTab, splitWorkingBeside } from './useWorkingLayout'
import { WorkingNotes } from './WorkingNotes'

const note = (id: string) => ({ id, title: id, content: `text ${id}`, tags: [], createdAt: 1, updatedAt: 1 }) as unknown as Note
const last = () => lastOpenNoteId(DEFAULT_VAULT_ID)
const pane = (id: string) => allGroups(getWorkingLayout().root).find((g) => g.tabs.includes(id))!.id
const names = ['left', 'right', 'tab', 'popup']

beforeEach(() => {
  ctx.loading = false
  ctx.notes = names.map(note)
  openNoteInWorking('left')
  openNoteInWorking('tab')
  splitWorkingBeside('right', 'right')
  setWorkingActiveTab(pane('left'), 'left')
  noteOpened(note('before'))
})
afterEach(cleanup)

describe('the note last opened on the Desk', () => {
  it.each(['left', 'right'])('with several panes restored, it is the active one: %s', (id) => {
    setWorkingActiveGroup(pane(id))
    render(<WorkingNotes />)
    expect(last()).toBe(id)
  })

  it.each(['left', 'right'])('the same when the panes mount before the notes are there: %s', (id) => {
    setWorkingActiveGroup(pane(id))
    ctx.notes = []
    ctx.loading = true
    const { rerender } = render(<WorkingNotes />)
    expect(last()).toBe('before')
    ctx.notes = names.map(note)
    ctx.loading = false
    rerender(<WorkingNotes />)
    expect(last()).toBe(id)
  })

  it('counts a tab shown in the second pane while the first one owns the note tools', () => {
    render(<WorkingNotes />)
    fireEvent.pointerDown(screen.getByLabelText('text right'))
    act(() => openNoteInWorking('left'))
    expect(last()).toBe('left')
    act(() => openNoteInWorking('right'))
    expect(last()).toBe('right')
    act(() => setWorkingActiveTab(pane('tab'), 'tab'))
    expect(last()).toBe('tab')
  })

  it('a pane drawing again is not opening its note; pressing it is', () => {
    const { rerender } = render(<WorkingNotes />)
    fireEvent.pointerDown(screen.getByLabelText('text left'), { button: 0 })
    expect(last()).toBe('left')
    noteOpened(note('popup'))
    ctx.notes = names.map((id) => ({ ...note(id), updatedAt: 2 }))
    rerender(<WorkingNotes />)
    fireEvent.change(screen.getAllByLabelText('Note title')[0], { target: { value: 'typed' } })
    expect(last()).toBe('popup')
    fireEvent.pointerDown(screen.getByLabelText('text left'), { button: 0 })
    expect(last()).toBe('left')
  })
})
