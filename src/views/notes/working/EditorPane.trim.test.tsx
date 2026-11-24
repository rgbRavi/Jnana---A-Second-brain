// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// A draft ending in whitespace is saved trimmed; it must compare as saved, so
// unmounting doesn't write it a second time.

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import type { Note } from '../../../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }))

const note = { id: 'n1', title: 'T', content: '', tags: [] } as unknown as Note
const notes = [note]
const update = vi.fn(async (_id: string, title: string, content: string) => {
  Object.assign(note, { title, content })
})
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

describe('EditorPane trimmed save comparison', () => {
  afterEach(cleanup)

  it('does not re-save a whitespace-terminated draft on unmount', async () => {
    const { unmount } = render(<EditorPane noteId="n1" />)
    // Title carries the trailing whitespace (the body editor is mocked out).
    fireEvent.change(screen.getByPlaceholderText('Title (optional)'), { target: { value: 'abc\n' } })
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), { timeout: 3000 })
    unmount()
    await new Promise((r) => setTimeout(r, 20))
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('does not save a stored note just because its content ends in whitespace', async () => {
    update.mockClear()
    Object.assign(note, { title: 'Imported ', content: 'body\n\n' })
    const { unmount } = render(<EditorPane noteId="n1" />)
    await new Promise((r) => setTimeout(r, 1000))
    unmount()
    await new Promise((r) => setTimeout(r, 20))
    expect(update).not.toHaveBeenCalled()
  })
})
