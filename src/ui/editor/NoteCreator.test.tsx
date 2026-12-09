// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({}) }))

const h = vi.hoisted(() => ({
  isRecording: false,
  flush: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('../../hooks/useComposer', () => ({
  useComposer: () => ({ uploading: false, isRecording: h.isRecording, toolbarProps: {} }),
}))
vi.mock('../../hooks/usePendingMedia', () => ({
  usePendingMedia: () => ({ addPendingMedia: vi.fn(), flushPendingMedia: h.flush, resetPendingMedia: vi.fn() }),
}))
vi.mock('../../hooks/useFavourites', () => ({ useFavourites: () => ({ addToFavourites: vi.fn() }) }))
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({ notes: [] }) }))
vi.mock('../../lib/toast', () => ({ toast: { error: h.toastError } }))
vi.mock('../../core/workspaces', () => ({ addWorkspaceNote: vi.fn() }))
vi.mock('../TagEditor', () => ({ TagEditor: () => null }))
vi.mock('../ai/ComposerSuggestions', () => ({ ComposerSuggestions: () => null }))
vi.mock('./AddContentMenu', () => ({ AddContentMenu: () => null }))
vi.mock('./FormatToolbar', () => ({ FormatToolbar: () => null, AlignToolbar: () => null, ALIGN_BUTTONS: [] }))
vi.mock('./LiveEditor', async () => {
  const React = await import('react')
  return {
    LiveEditor: React.forwardRef(() => null),
  }
})

import { NoteCreator } from './NoteCreator'
import { setViewState } from '../../hooks/useViewState'

const note = { id: 'n1', title: 'T', content: 'C', tags: [], createdAt: 1, updatedAt: 1 }

function setup(onCreate: ReturnType<typeof vi.fn>, onUpdate: ReturnType<typeof vi.fn>) {
  render(<NoteCreator onCreate={onCreate as never} onUpdate={onUpdate as never} />)
  const btn = screen.getByRole('button', { name: /That's my note/ }) as HTMLButtonElement
  return btn
}

describe('NoteCreator save', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.isRecording = false
    h.flush.mockResolvedValue(undefined)
    localStorage.clear()
    setViewState('notes.composer.title', 'T')
    setViewState('notes.composer.content', 'C')
    setViewState('notes.composer.tags', [])
    setViewState('notes.composer.favourite', false)
    setViewState('notes.composer.state', 'expanded')
  })

  it('create failure toasts, re-enables save and reopens the sheet', async () => {
    const onCreate = vi.fn().mockRejectedValue(new Error('boom'))
    const btn = setup(onCreate, vi.fn())
    fireEvent.click(btn)
    await waitFor(() => expect(h.toastError).toHaveBeenCalled())
    await waitFor(() => expect(btn.disabled).toBe(false))
    expect(btn.textContent).toContain("That's my note")
    expect(document.querySelector('[class*="expanded"]')).not.toBeNull()
  })

  it('retry after a late failure does not create twice', async () => {
    const onCreate = vi.fn().mockResolvedValue(note)
    const onUpdate = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(note)
    const btn = setup(onCreate, onUpdate)
    fireEvent.click(btn)
    await waitFor(() => expect(h.toastError).toHaveBeenCalled())
    await waitFor(() => expect(btn.disabled).toBe(false))
    fireEvent.click(btn)
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2))
    expect(onCreate).toHaveBeenCalledTimes(1)
  })

  it('does not save with Ctrl+Enter while recording', () => {
    h.isRecording = true
    const onCreate = vi.fn().mockResolvedValue(note)
    setup(onCreate, vi.fn())
    fireEvent.keyDown(screen.getByPlaceholderText('Title (optional)'), { key: 'Enter', ctrlKey: true })
    expect(onCreate).not.toHaveBeenCalled()
  })
})
