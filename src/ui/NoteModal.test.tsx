// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_VAULT_ID, type Note } from '../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }))
vi.mock('../context/NotesContext', () => ({ useNotesContext: () => ({ notes: [], remove: vi.fn() }) }))
vi.mock('../hooks/useFavourites', () => ({
  useFavourites: () => ({ addToFavourites: vi.fn(), removeFromFavourites: vi.fn(), fetchFavourites: async () => [] }),
}))
vi.mock('./editor/NoteRenderer', () => ({ NoteView: () => null }))
vi.mock('./ai/ComposerSuggestions', () => ({ ComposerSuggestions: () => null }))

import { lastOpenNoteId, noteOpened } from '../lib/activeNote'
import { NoteModal } from './NoteModal'

const note = (id: string) => ({ id, title: id, content: '', tags: [], createdAt: 1, updatedAt: 1 }) as unknown as Note
const last = () => lastOpenNoteId(DEFAULT_VAULT_ID)

describe('NoteModal and the note last opened', () => {
  afterEach(cleanup)

  it('counts once open, and not again when it only draws again', () => {
    noteOpened(note('desk'))
    const { rerender } = render(<NoteModal note={note('a')} isOpen={false} onClose={() => {}} />)
    expect(last()).toBe('desk')
    rerender(<NoteModal note={note('a')} isOpen onClose={() => {}} />)
    expect(last()).toBe('a')
    noteOpened(note('desk'))
    rerender(<NoteModal note={note('a')} isOpen onClose={() => {}} />)
    expect(last()).toBe('desk')
  })

  it('never counts a trashed or a waiting note', () => {
    noteOpened(note('desk'))
    render(<NoteModal note={note('trashed')} isOpen onClose={() => {}} trashActions={{ onRestore: vi.fn(), onDeleteForever: vi.fn() }} />)
    render(<NoteModal note={note('staged')} isOpen onClose={() => {}} reviewActions={{ onDiscard: vi.fn(), onApproveFolder: vi.fn() }} />)
    expect(last()).toBe('desk')
  })
})
