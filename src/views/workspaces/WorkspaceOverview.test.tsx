// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Note } from '../../types'

const mk = (id: string, tags: string[] = ['t']) =>
  ({ id, title: id, content: 'c', tags, updatedAt: Date.now() }) as unknown as Note

let wsNotes: Note[] = []
let pinned = new Set<string>()
let wsLoading = false
let aiEnabled = false
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({ update: vi.fn(), updateTags: vi.fn() }) }))
vi.mock('../../hooks/useWorkspaceNotes', () => ({ useWorkspaceNotes: () => ({ notes: wsNotes, pinnedIds: pinned, loading: wsLoading }) }))
vi.mock('../../hooks/useVaults', () => ({ useActiveVaultId: () => 'default' }))
vi.mock('../../hooks/useSaveLastOpened', () => ({ getLastOpened: () => [] }))
vi.mock('../../ui/NoteModal', () => ({ NoteModal: () => null }))
let indexedCount = 1
const getAllLinks = vi.fn()
const recentMedia = vi.fn()
vi.mock('../../core/media', () => ({ recentMedia: () => recentMedia() }))
vi.mock('../../core/notes', () => ({ getAllLinks: () => getAllLinks() }))
vi.mock('../../core/ai', () => ({
  getIndexStats: () => Promise.resolve({ chunkCount: indexedCount, indexedNoteCount: indexedCount }),
  loadAiConfig: () => Promise.resolve({ enabled: aiEnabled }),
  getIndexTimes: () => Promise.resolve([]),
  staleNotes: () => [],
}))

import { WorkspaceOverview } from './WorkspaceOverview'

const mount = () => render(<WorkspaceOverview workspaceId="w" onGotoNotes={vi.fn()} />)

beforeEach(() => { pinned = new Set(); wsLoading = false; aiEnabled = false; indexedCount = 1; getAllLinks.mockReset(); recentMedia.mockReset(); recentMedia.mockResolvedValue([]) })

describe('WorkspaceOverview', () => {
  it('healthy workspace: hides zero lines, shows the all-clear', async () => {
    wsNotes = [mk('a'), mk('b')]
    getAllLinks.mockResolvedValue([['a', 'b']])
    mount()
    expect(await screen.findByText('Nothing to tidy — this workspace is in good shape.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Orphans/ })).toBeNull()
  })

  it('a tidy line expands its list', async () => {
    wsNotes = [mk('a'), mk('b')]
    getAllLinks.mockResolvedValue([])
    mount()
    const btn = await screen.findByRole('button', { name: /Orphans/ })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(btn)
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByText('No links within this workspace').length).toBe(2)
  })

  it('links failure: Pick up renders, Retry shows, link lines are hidden', async () => {
    wsNotes = [mk('a'), mk('b')]
    pinned = new Set(['a'])
    getAllLinks.mockRejectedValue(new Error('x'))
    mount()
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeTruthy()
    expect(screen.getByText('Pinned')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Orphans/ })).toBeNull()
    expect(screen.queryByText(/Nothing to tidy/)).toBeNull()
    getAllLinks.mockResolvedValue([['a', 'b']])
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByText(/Nothing to tidy/)).toBeTruthy())
  })

  it('empty workspace offers Add notes', () => {
    wsNotes = []
    getAllLinks.mockResolvedValue([])
    mount()
    expect(screen.getByRole('button', { name: 'Add notes' })).toBeTruthy()
  })

  it('recent imports list this workspace media, newest first, capped at 5', async () => {
    wsNotes = [mk('a'), mk('b')]
    getAllLinks.mockResolvedValue([['a', 'b']])
    const m = (i: number, noteId: string) => ({ filename: `f${i}`, noteId, noteTitle: `T${i}`, mediaType: 'pdf', createdAt: 1000 - i })
    recentMedia.mockResolvedValue([m(0, 'a'), m(1, 'zzz'), ...[2, 3, 4, 5, 6, 7].map((i) => m(i, 'b'))])
    mount()
    expect(await screen.findByText('Recent imports')).toBeTruthy()
    expect(screen.getByText('T0')).toBeTruthy()
    expect(screen.queryByText('T1')).toBeNull()
    expect(screen.getByText('T5')).toBeTruthy()
    expect(screen.queryByText('T6')).toBeNull()
  })

  it('recent imports section is hidden when there are none', async () => {
    wsNotes = [mk('a'), mk('b')]
    getAllLinks.mockResolvedValue([['a', 'b']])
    mount()
    await screen.findByText(/Nothing to tidy/)
    expect(screen.queryByText('Recent imports')).toBeNull()
  })

  it('imports failure shows its own Retry', async () => {
    wsNotes = [mk('a'), mk('b')]
    getAllLinks.mockResolvedValue([['a', 'b']])
    recentMedia.mockRejectedValue(new Error('x'))
    mount()
    expect(await screen.findByText(/Couldn’t load recent imports/)).toBeTruthy()
  })

  it('AI setup line is hidden when AI is off', async () => {
    wsNotes = [mk('a'), mk('b')]
    getAllLinks.mockResolvedValue([['a', 'b']])
    indexedCount = 0
    mount()
    await screen.findByText(/Nothing to tidy/)
    expect(screen.queryByText(/AI search isn’t set up/)).toBeNull()
  })

  it('AI setup line shows when AI is on and nothing is indexed', async () => {
    wsNotes = [mk('a'), mk('b')]
    getAllLinks.mockResolvedValue([['a', 'b']])
    indexedCount = 0
    aiEnabled = true
    mount()
    expect(await screen.findByText(/AI search isn’t set up/)).toBeTruthy()
  })

  it('shows loading, not the empty state, while workspace notes load', () => {
    wsNotes = []
    wsLoading = true
    getAllLinks.mockResolvedValue([])
    mount()
    expect(screen.getByText('Loading…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add notes' })).toBeNull()
  })

  it('links failure keeps recent imports', async () => {
    wsNotes = [mk('a'), mk('b')]
    getAllLinks.mockRejectedValue(new Error('x'))
    recentMedia.mockResolvedValue([{ filename: 'f', noteId: 'a', noteTitle: 'Imp', mediaType: 'pdf', createdAt: 1 }])
    mount()
    expect(await screen.findByText('Imp')).toBeTruthy()
    expect(await screen.findByText('Couldn’t load links.')).toBeTruthy()
  })
})
