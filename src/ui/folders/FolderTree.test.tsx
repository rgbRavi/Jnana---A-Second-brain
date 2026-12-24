// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'
import type { Folder, Note } from '../../types'
import { setNoteFolder } from '../../core/folders'
import { FolderTree, requestReveal } from './FolderTree'

const note = (id: string, title: string, folderId: string | null): Note =>
  ({ id, title, content: '', tags: [], createdAt: 0, updatedAt: 0, vaultId: 'v', folderId }) as unknown as Note
const folder: Folder = { id: 'f1', parentId: null, name: 'Hey', position: 0, vaultId: 'v', createdAt: 0, updatedAt: 0 }
const notes = [note('in', 'Inside', 'f1'), note('out', 'Loose', null)]

vi.mock('../../context/NotesContext', () => ({
  useNotesContext: () => ({ notes, create: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}))
vi.mock('../../hooks/useFolders', async (orig) => ({
  ...(await orig<typeof import('../../hooks/useFolders')>()),
  useFolders: () => ({ folders: [folder] }),
  useFolderExpansion: () => new Set(['f1']),
}))
// The canvas plugin's import chain reaches pdf.js (no DOMMatrix in jsdom).
vi.mock('../NoteModal', () => ({ NoteModal: () => null }))
vi.mock('../../plugins/canvas', () => ({ CANVAS_NOTE_KIND: 'canvas' }))
vi.mock('../../plugins/canvas/canvasNote', () => ({ EMPTY_CANVAS_CONTENT: '{}' }))
vi.mock('../../hooks/useLinkRename', () => ({ useLinkRename: () => vi.fn() }))
vi.mock('../../core/folders', async (orig) => ({
  ...(await orig<typeof import('../../core/folders')>()),
  setNoteFolder: vi.fn().mockResolvedValue(undefined),
}))

describe('FolderTree reveal', () => {
  it('finds a folder as well as a note', () => {
    Element.prototype.scrollIntoView = vi.fn()
    const { container } = render(<FolderTree vaultId="v" />)
    act(() => requestReveal('f1'))
    expect(container.querySelector('[data-anchor="folder"][data-anchor-key="f1"]')?.className).toMatch(/revealFlash/)
    act(() => requestReveal('out'))
    expect(container.querySelector('[data-note-row="out"]')?.className).toMatch(/revealFlash/)
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(2)
  })
})

describe('FolderTree drag into a folder', () => {
  it('files a note dropped onto a note listed inside a folder into that folder', async () => {
    const { container } = render(<FolderTree vaultId="v" />)
    const loose = container.querySelector('[data-note-row="out"]') as HTMLElement
    const inside = container.querySelector('[data-note-row="in"]') as HTMLElement
    // jsdom has no layout: point the drop hit-test at the note inside the folder.
    document.elementFromPoint = () => inside

    fireEvent.pointerDown(loose, { button: 0, clientX: 0, clientY: 0 })
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 40, clientY: 40 })) })
    // The whole folder block lights up as the target, not just its header row.
    expect(inside.closest('[data-folder-drop="f1"]')?.className).toMatch(/dropTarget/)
    await act(async () => { window.dispatchEvent(new MouseEvent('pointerup', { clientX: 40, clientY: 40 })) })

    expect(setNoteFolder).toHaveBeenCalledWith('out', 'f1', 'v')
  })
})
