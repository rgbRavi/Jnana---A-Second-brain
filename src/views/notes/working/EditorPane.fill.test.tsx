// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// While AI fills a note the pane shows the live text read-only; afterwards the
// editor returns without pulling the focus out of another box.

import { forwardRef, useImperativeHandle } from 'react'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import type { Note } from '../../../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }))

const focus = vi.hoisted(() => vi.fn())
const note = { id: 'n1', title: 'T', content: 'saved body', tags: [], updatedAt: 1 } as unknown as Note
vi.mock('../../../context/NotesContext', () => ({
  useNotesContext: () => ({ notes: [note], update: vi.fn(), remove: vi.fn() }),
}))
vi.mock('../../../hooks/useComposer', () => ({
  useComposer: () => ({ uploading: false, isRecording: false, toolbarProps: {} }),
}))
vi.mock('../../../hooks/useFavourites', () => ({
  useFavourites: () => ({ addToFavourites: vi.fn(), removeFromFavourites: vi.fn(), fetchFavourites: async () => [] }),
}))
vi.mock('../../../hooks/useLinkRename', () => ({ useLinkRename: () => vi.fn() }))
vi.mock('../../../ui/editor/LiveEditor', () => ({
  LiveEditor: forwardRef((p: { value: string }, ref) => {
    useImperativeHandle(ref, () => ({ focus, setViewState: vi.fn(), getViewState: () => null }))
    return <div data-testid="editor">{p.value}</div>
  }),
}))
vi.mock('../../../ui/editor/NoteRenderer', () => ({
  NoteView: (p: { content: string }) => <div data-testid="read">{p.content}</div>,
  NoteTypeEditor: () => null,
}))
vi.mock('../../../ui/media/PdfViewer', () => ({ PdfViewer: () => null }))

import { setNoteFill } from '../../../lib/noteFills'
import { EditorPane } from './EditorPane'

const stop = vi.fn()
const title = () => screen.getByLabelText('Note title') as HTMLInputElement
const start = () => act(() => setNoteFill('n1', { text: 'live text', done: 1, total: 3 }, stop))

describe('EditorPane during a fill', () => {
  beforeEach(() => { focus.mockClear(); stop.mockClear() })
  afterEach(() => { cleanup(); act(() => setNoteFill('n1', null)) })

  it('shows the live text read-only with Stop, then the editor again', () => {
    start()
    render(<EditorPane noteId="n1" />)
    expect(screen.getByTestId('read').textContent).toBe('live text')
    expect(screen.queryByTestId('editor')).toBeNull()
    expect(title().readOnly).toBe(true)
    expect(screen.getByRole('status').textContent).toContain('Writing section 2 of 3…')
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(stop).toHaveBeenCalled()

    act(() => setNoteFill('n1', null))
    expect(screen.getByTestId('editor').textContent).toBe('saved body')
    expect(title().readOnly).toBe(false)
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('leaves the focus in an outside box', () => {
    start()
    render(<><input aria-label="chat" /><EditorPane noteId="n1" /></>)
    screen.getByLabelText('chat').focus()
    act(() => setNoteFill('n1', null))
    expect(screen.getByTestId('editor')).toBeTruthy()
    expect(focus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(screen.getByLabelText('chat'))
  })
})
