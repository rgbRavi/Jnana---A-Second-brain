// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Folder, Note } from '../../types'
import { ReviewNotes, approveFolder, discardFolder } from './ReviewNotes'
import * as runs from '../../core/agentRuns'
import { isRunActive } from '../../core/ai/agent/runManager'
import { showConfirmDialog } from '../../lib/dialog'
import '../../core/ai/agent/itemOutputs'
import { whileApproving } from '../../lib/approving'
import { toast } from '../../lib/toast'
import { registerOutput, type PreviewSpec } from '../../core/ai/agent/outputRegistry'

let live: Note[] = []
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({ notes: live }) }))
vi.mock('../../hooks/useAgentRuns', () => ({ useAgentRuns: () => [] }))
vi.mock('../../core/ai/agent/runManager', () => ({ isRunActive: vi.fn(() => false) }))
vi.mock('../../lib/dialog', () => ({ showConfirmDialog: vi.fn(async () => true), getDialog: () => null }))
vi.mock('../../lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock('../../core/agentRuns', async (orig) => ({
  ...(await orig<typeof import('../../core/agentRuns')>()),
  listStagedNotes: vi.fn(),
  listStagedItems: vi.fn(),
  deleteStagedItem: vi.fn(async () => undefined),
  approveReviewItems: vi.fn(async (_id: string, then?: () => Promise<unknown>) => { await then?.(); return true }),
  approveReviewFolder: vi.fn(async () => []),
  approveReviewItem: vi.fn(async () => true),
  discardStagedNote: vi.fn(async () => undefined),
  discardReviewFolder: vi.fn(async () => 0),
}))
// The peek needs a full notes context; stub it down to its review actions.
vi.mock('../NoteModal', () => ({
  NoteModal: ({ note, reviewActions }: { note: Note; reviewActions: { onDiscard: () => void; onApproveFolder: () => void } }) => (
    <>
      <button onClick={reviewActions.onDiscard}>peek-discard {note.title}</button>
      <button onClick={reviewActions.onApproveFolder}>peek-approve {note.title}</button>
    </>
  ),
}))

const note = (id: string, title: string, content = ''): Note =>
  ({ id, title, content, tags: [], vaultId: 'default', createdAt: 1, updatedAt: 1 }) as Note
const folder = { id: 'f1', vaultId: 'default', name: 'Review', agentRunId: 'r1', reviewExpiresAt: Date.now() + 1e9 } as Folder

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(runs.listStagedItems).mockResolvedValue([])
  live = []
  vi.mocked(isRunActive).mockReturnValue(false)
  vi.mocked(showConfirmDialog).mockResolvedValue(true)
})

describe('ReviewNotes', () => {
  it('lists the staged notes', async () => {
    vi.mocked(runs.listStagedNotes).mockResolvedValue([note('a', 'Alpha'), note('b', 'Beta')])
    render(<ReviewNotes folder={folder} />)
    expect(await screen.findByText('Alpha')).toBeTruthy()
    expect(screen.getByText('Beta')).toBeTruthy()
  })

  it('disables approve while the run is active', async () => {
    vi.mocked(isRunActive).mockReturnValue(true)
    vi.mocked(runs.listStagedNotes).mockResolvedValue([note('a', 'Alpha')])
    render(<ReviewNotes folder={folder} />)
    await screen.findByText('Alpha')
    const btn = screen.getByRole('button', { name: 'Approve folder' }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(btn.title).toBe('Wait for the run to finish (or cancel it) before approving.')
  })

  it('asks before approving over a title clash, and only approves on confirm', async () => {
    live = [note('x', 'Alpha')]
    vi.mocked(runs.listStagedNotes).mockResolvedValue([note('a', 'Alpha')])
    vi.mocked(showConfirmDialog).mockResolvedValueOnce(false)
    render(<ReviewNotes folder={folder} />)
    await screen.findByText('Alpha')
    fireEvent.click(screen.getByRole('button', { name: 'Approve folder' }))
    await waitFor(() => expect(showConfirmDialog).toHaveBeenCalledTimes(1))
    expect(vi.mocked(showConfirmDialog).mock.calls[0][0].message).toBe(
      '1 note shares a title with a note you already have. Approve anyway?',
    )
    await Promise.resolve()
    expect(runs.approveReviewFolder).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Approve folder' }))
    await waitFor(() => expect(runs.approveReviewFolder).toHaveBeenCalledWith('f1'))
  })

  it('asks before discarding a note other staged notes link to', async () => {
    vi.mocked(runs.listStagedNotes).mockResolvedValue([
      note('a', 'Alpha'),
      note('b', 'Beta', 'see [[Alpha]]'),
      note('c', 'Gamma', 'see [[Alpha]]'),
    ])
    render(<ReviewNotes folder={folder} />)
    fireEvent.click(await screen.findByText('Alpha'))
    fireEvent.click(screen.getByText('peek-discard Alpha'))
    await waitFor(() => expect(showConfirmDialog).toHaveBeenCalled())
    expect(vi.mocked(showConfirmDialog).mock.calls[0][0].message).toBe('2 notes in this review link here. Discard anyway?')
    await waitFor(() => expect(runs.discardStagedNote).toHaveBeenCalledWith('a', 'f1'))
  })

  it('closes the peek after a successful approve from it', async () => {
    vi.mocked(runs.listStagedNotes).mockResolvedValue([note('a', 'Alpha')])
    render(<ReviewNotes folder={folder} />)
    fireEvent.click(await screen.findByText('Alpha'))
    fireEvent.click(screen.getByText('peek-approve Alpha'))
    await waitFor(() => expect(screen.queryByText('peek-approve Alpha')).toBeNull())
  })

  it('toasts and keeps the list when approve fails', async () => {
    vi.mocked(runs.listStagedNotes).mockResolvedValue([note('a', 'Alpha')])
    vi.mocked(runs.approveReviewFolder).mockRejectedValueOnce(new Error('boom'))
    render(<ReviewNotes folder={folder} />)
    await screen.findByText('Alpha')
    fireEvent.click(screen.getByRole('button', { name: 'Approve folder' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByText('Alpha')).toBeTruthy()
  })

  const agentItem = { id: 'i1', folderId: 'f1', kind: 'jnana.agent', title: 'Helper', createdAt: 1, payload: JSON.stringify({ name: 'Helper', description: 'd', instructions: 'Do things', tools: [], outputs: [], limits: { maxSteps: 5 } }) }

  it('lists staged items, previews one, and discards it', async () => {
    vi.mocked(runs.listStagedNotes).mockResolvedValue([])
    vi.mocked(runs.listStagedItems).mockResolvedValue([agentItem])
    render(<ReviewNotes folder={folder} />)
    fireEvent.click(await screen.findByText('Helper'))
    expect(await screen.findByText('Name')).toBeTruthy()
    expect(screen.getByText('Instructions')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(runs.deleteStagedItem).toHaveBeenCalledWith('i1', 'f1'))
  })

  const pluginItem = { ...agentItem, kind: 'com.acme.deck', title: 'Deck', payload: '{}' }
  const openDeck = async (preview?: () => Promise<PreviewSpec>) => {
    const off = preview && registerOutput({
      id: 'com.acme.deck', label: 'Decks', summary: '', icon: 'Bot', tool: 't', storage: 'item',
      validate: async (p) => ({ ok: true, value: p }),
      preview,
    })
    vi.mocked(runs.listStagedNotes).mockResolvedValue([])
    vi.mocked(runs.listStagedItems).mockResolvedValue([pluginItem])
    render(<ReviewNotes folder={folder} />)
    fireEvent.click(await screen.findByText('Deck'))
    return () => off?.()
  }

  it('shows an async preview once it resolves', async () => {
    let show!: (spec: PreviewSpec) => void
    const off = await openDeck(() => new Promise((r) => (show = r)))
    expect(screen.getByText('Loading preview…')).toBeTruthy()
    await waitFor(() => expect(show).toBeDefined())
    show({ type: 'fields', rows: [{ label: 'Cards', value: '12' }] })
    expect(await screen.findByText('12')).toBeTruthy()
    expect(screen.queryByText('Loading preview…')).toBeNull()
    off()
  })

  it('says so when the preview fails', async () => {
    const off = await openDeck(() => Promise.reject(new Error('boom')))
    expect(await screen.findByText('This item can no longer be previewed.')).toBeTruthy()
    off()
  })

  it('leaves nothing open when closed before the preview resolves', async () => {
    let show!: (spec: PreviewSpec) => void
    const off = await openDeck(() => new Promise((r) => (show = r)))
    await waitFor(() => expect(show).toBeDefined())
    fireEvent.keyDown(document.body, { key: 'Escape' })
    show({ type: 'markdown', text: 'late' })
    await new Promise((r) => setTimeout(r))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('late')).toBeNull()
    off()
  })

  it('can discard an item whose plugin is not running', async () => {
    await openDeck()
    expect(await screen.findByText('This item can no longer be previewed.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(runs.deleteStagedItem).toHaveBeenCalledWith('i1', 'f1'))
  })

  it('approves items before notes', async () => {
    vi.mocked(runs.listStagedNotes).mockResolvedValue([note('a', 'Alpha')])
    await approveFolder(folder, [])
    expect(runs.approveReviewItems).toHaveBeenCalledWith('f1', expect.any(Function))
    expect(vi.mocked(runs.approveReviewItems).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(runs.approveReviewFolder).mock.invocationCallOrder[0])
  })

  it('disables Approve folder while an approve runs', async () => {
    vi.mocked(runs.listStagedNotes).mockResolvedValue([])
    render(<ReviewNotes folder={folder} />)
    const button = () => screen.getByRole('button', { name: 'Approve folder' }) as HTMLButtonElement
    let finish!: () => void
    const running = whileApproving('f1', () => new Promise<void>((r) => { finish = r }))
    await waitFor(() => expect(button().disabled).toBe(true))
    finish()
    await running
    await waitFor(() => expect(button().disabled).toBe(false))
  })

  it('toasts and leaves notes staged when an item cannot be approved', async () => {
    vi.mocked(runs.listStagedNotes).mockResolvedValue([])
    vi.mocked(runs.approveReviewItems).mockRejectedValueOnce(new Error('"Bad" can\'t be approved: nope'))
    expect(await approveFolder(folder, [])).toBe(false)
    expect(toast.error).toHaveBeenCalledWith('"Bad" can\'t be approved: nope')
    expect(runs.approveReviewFolder).not.toHaveBeenCalled()
  })

  const change = (id: string, noteId: string) => ({
    id, folderId: 'f1', kind: 'jnana.change', title: 'Newton', createdAt: 1,
    payload: JSON.stringify({ noteId, find: 'a', replace: 'b', reason: 'why', runId: 'r1' }),
  })

  it('shows changes to notes instead of plain rows; an unreadable one stays a row that can be discarded', async () => {
    live = [note('n1', 'Newton', 'a')]
    vi.mocked(runs.listStagedNotes).mockResolvedValue([])
    vi.mocked(runs.listStagedItems).mockResolvedValue([change('c1', 'n1'), { ...change('c2', 'n1'), title: 'Broken', payload: '{' }])
    render(<ReviewNotes folder={folder} />)
    expect(await screen.findByRole('button', { name: 'Approve change 1 to Newton' })).toBeTruthy()
    expect(screen.queryByTitle('Newton')).toBeNull()
    fireEvent.click(screen.getByTitle('Broken'))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(runs.deleteStagedItem).toHaveBeenCalledWith('c2', 'f1'))
  })

  const actOnLast = async (name: string, after: { notes?: Note[]; items?: ReturnType<typeof change>[] } = {}) => {
    live = [note('n1', 'Newton', 'a')]
    vi.mocked(runs.listStagedNotes).mockResolvedValue(after.notes ?? [])
    vi.mocked(runs.listStagedItems).mockResolvedValueOnce([change('c1', 'n1')]).mockResolvedValue(after.items ?? [])
    render(<ReviewNotes folder={folder} />)
    fireEvent.click(await screen.findByRole('button', { name }))
    await new Promise((r) => setTimeout(r))
  }

  it.each(['Approve change 1 to Newton', 'Skip change 1 to Newton'])('removes the emptied folder: %s', async (name) => {
    await actOnLast(name)
    await waitFor(() => expect(runs.approveReviewFolder).toHaveBeenCalledWith('f1'))
  })

  it.each([
    ['notes remain', { notes: [note('a', 'Alpha')] }],
    ['other items remain', { items: [change('c9', 'n1')] }],
  ])('keeps the folder when %s', async (_why, after) => {
    await actOnLast('Skip change 1 to Newton', after)
    expect(runs.approveReviewFolder).not.toHaveBeenCalled()
  })

  it('keeps the folder while the run is active', async () => {
    vi.mocked(isRunActive).mockReturnValue(true)
    await actOnLast('Skip change 1 to Newton')
    expect(runs.deleteStagedItem).toHaveBeenCalled()
    expect(runs.approveReviewFolder).not.toHaveBeenCalled()
  })

  it('asks before applying changes, and Cancel approves nothing', async () => {
    vi.mocked(runs.listStagedNotes).mockResolvedValue([])
    vi.mocked(runs.listStagedItems).mockResolvedValue([change('1', 'n1'), change('2', 'n1'), change('3', 'n1'), change('4', 'n2'), change('5', 'n2')])
    vi.mocked(showConfirmDialog).mockResolvedValueOnce(false)
    expect(await approveFolder(folder, [])).toBe(false)
    expect(vi.mocked(showConfirmDialog).mock.calls[0][0]).toMatchObject({ title: 'Apply 5 changes to 2 notes?', message: undefined })
    expect(runs.approveReviewItems).not.toHaveBeenCalled()
  })

  it('says the rest is approved too, and still asks about clashing titles', async () => {
    vi.mocked(runs.listStagedNotes).mockResolvedValue([note('a', 'Alpha')])
    vi.mocked(runs.listStagedItems).mockResolvedValue([change('1', 'n1')])
    expect(await approveFolder(folder, [note('x', 'Alpha')])).toBe(true)
    expect(vi.mocked(showConfirmDialog).mock.calls.map((c) => c[0].title)).toEqual(['Apply 1 change to 1 note?', 'Approve this review folder?'])
    expect(vi.mocked(showConfirmDialog).mock.calls[0][0].message).toBe('Everything else in this folder is approved too.')
  })

  it('says what discarding drops', async () => {
    vi.mocked(showConfirmDialog).mockResolvedValueOnce(false)
    await discardFolder(folder)
    expect(vi.mocked(showConfirmDialog).mock.calls[0][0].message).toBe('Its new notes move to Trash and its proposed changes are dropped.')
  })
})
