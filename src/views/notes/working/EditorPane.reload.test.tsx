// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// After a page reload a restored pane mounts before the notes load. It must
// seed its draft once the note arrives — and never save its blank pre-load
// draft over the note when the tab is switched away (that wiped a note).

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import type { Note } from '../../../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }))

const note = { id: 'n1', title: 'Kept title', content: 'kept body', tags: [] } as unknown as Note
let notes: Note[] = []
const update = vi.fn(async () => {})
vi.mock('../../../context/NotesContext', () => ({
  useNotesContext: () => ({ notes, update, remove: vi.fn() }),
}))
vi.mock('../../../hooks/useComposer', () => ({
  useComposer: () => ({ uploading: false, isRecording: false, toolbarProps: {} }),
}))
vi.mock('../../../hooks/useFavourites', () => ({
  useFavourites: () => ({ addToFavourites: vi.fn(), removeFromFavourites: vi.fn(), fetchFavourites: async () => [] }),
}))
vi.mock('../../../hooks/useLinkRename', () => ({ useLinkRename: () => vi.fn() }))
vi.mock('../../../ui/editor/LiveEditor', () => ({ LiveEditor: () => null }))
vi.mock('../../../ui/editor/NoteRenderer', () => ({ NoteView: () => null, NoteTypeEditor: () => null }))
vi.mock('../../../ui/media/PdfViewer', () => ({ PdfViewer: () => null }))

import { EditorPane } from './EditorPane'

describe('EditorPane mounted before notes load', () => {
  afterEach(cleanup)

  it('seeds the draft when the note arrives and does not overwrite it on unmount', async () => {
    const { rerender, unmount } = render(<EditorPane noteId="n1" />)
    notes = [note]
    rerender(<EditorPane noteId="n1" />)
    expect((screen.getByPlaceholderText('Title (optional)') as HTMLInputElement).value).toBe('Kept title')
    unmount()
    await new Promise((r) => setTimeout(r, 20))
    expect(update).not.toHaveBeenCalled()
  })
})
