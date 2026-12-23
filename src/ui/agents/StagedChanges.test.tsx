// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Note } from '../../types'
import { StagedChanges } from './StagedChanges'
import { APPROVE_WAIT } from './ReviewNotes'
import * as runs from '../../core/agentRuns'
import { whileApproving } from '../../lib/approving'
import { eventBus } from '../../lib/eventBus'
import { toast } from '../../lib/toast'

vi.mock('../../lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock('../../core/agentRuns', async (orig) => ({
  ...(await orig<typeof import('../../core/agentRuns')>()),
  approveReviewItem: vi.fn(async () => true),
  deleteStagedItem: vi.fn(async () => undefined),
}))

const note = (id: string, title: string, content: string): Note =>
  ({ id, title, content, tags: [], vaultId: 'default', createdAt: 1, updatedAt: 1 }) as Note
const change = (id: string, noteId: string, find: string, replace: string, title = 'Newton'): runs.StagedItem => ({
  id, folderId: 'f1', kind: 'jnana.change', title, createdAt: 1,
  payload: JSON.stringify({ noteId, find, replace, reason: `why ${id}`, runId: 'r1' }),
})
const newton = note('n1', 'Newton', `${'x'.repeat(80)}The apple fell in 1665.${'y'.repeat(80)}`)
const onDone = vi.fn()
const show = (items: runs.StagedItem[], notes: Note[] = [newton], blocked?: string) =>
  render(<StagedChanges items={items} notes={notes} blocked={blocked} onDone={onDone} />)
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const marks = (c: HTMLElement) => [...c.querySelectorAll('mark')].map((m) => m.textContent)

beforeEach(() => vi.clearAllMocks())

describe('StagedChanges', () => {
  it('groups changes by note, in the order proposed, and opens the note', () => {
    const open = vi.fn()
    eventBus.on('note:navigate', open)
    const other = note('n2', 'Hooke', 'spring')
    const { container } = show(
      [change('a', 'n1', 'apple', 'pear'), change('b', 'n2', 'spring', 'coil', 'Hooke'), change('c', 'n1', '1665', '1666')],
      [newton, other],
    )
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Newton', 'Hooke'])
    expect(screen.getByText('2 changes')).toBeTruthy()
    expect(screen.getByText('1 change')).toBeTruthy()
    expect(container.textContent!.indexOf('why c')).toBeLessThan(container.textContent!.indexOf('why b'))
    fireEvent.click(button('Open note Newton'))
    expect(open).toHaveBeenCalledWith(newton)
    eventBus.off('note:navigate', open)
  })

  it('shows before, after and why, marking the changed part with 60 characters around it', () => {
    const { container } = show([change('a', 'n1', 'in 1665', 'in 1666')])
    expect(screen.getByText('Before')).toBeTruthy()
    expect(screen.getByText('After')).toBeTruthy()
    expect(screen.getByText('Why')).toBeTruthy()
    expect(marks(container)).toEqual(['5', '6'])
    const before = screen.getByText('Before').nextElementSibling!.textContent
    expect(before).toBe(`…${'x'.repeat(60 - 'The apple fell '.length)}The apple fell in 1665.${'y'.repeat(59)}…`)
  })

  it('marks nothing on the empty side of an insertion', () => {
    const { container } = show([change('a', 'n1', 'apple', 'red apple')])
    expect(marks(container)).toEqual(['red '])
  })

  it('never cuts a surrogate pair in the surrounding text', () => {
    const { container } = show([change('a', 'n1', 'mid', 'MID')], [note('n1', 'Newton', `😀${'a'.repeat(59)}mid${'b'.repeat(59)}😀`)])
    expect(container.textContent).not.toMatch(/[\uD800-\uDFFF]/)
  })

  it('shows an addition as added at the end, with no Before', () => {
    const { container } = show([change('a', 'n1', '', 'PS')], [note('n1', 'Newton', 'body\n')])
    expect(screen.getByText('Added at the end').nextElementSibling!.textContent).toBe('body\n\nPS')
    expect(screen.queryByText('Before')).toBeNull()
    expect(marks(container)).toEqual(['PS'])
  })

  it('renders markup as text and shows hidden characters', () => {
    const { container } = show([change('a', 'n1', 'apple', '![x](https://a.b/c.png)<iframe>\u202E')])
    expect(container.textContent).toContain('![x](https://a.b/c.png)<iframe>\\u{202E}')
    expect(container.querySelector('img, iframe')).toBeNull()
  })

  it('approves and skips one change', async () => {
    const items = [change('a', 'n1', 'apple', 'pear'), change('b', 'n1', '1665', '1666')]
    show(items)
    fireEvent.click(button('Approve change 1 to Newton'))
    await waitFor(() => expect(runs.approveReviewItem).toHaveBeenCalledWith(items[0]))
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    fireEvent.click(button('Skip change 2 to Newton'))
    await waitFor(() => expect(runs.deleteStagedItem).toHaveBeenCalledWith('b', 'f1'))
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(2))
  })

  it('toasts a failed approve and keeps the row', async () => {
    vi.mocked(runs.approveReviewItem).mockRejectedValueOnce(new runs.LeftForReview('Finish editing this note first.', true))
    show([change('a', 'n1', 'apple', 'pear')])
    fireEvent.click(button('Approve change 1 to Newton'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Finish editing this note first.'))
    expect(button('Approve change 1 to Newton')).toBeTruthy()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('offers only Skip for an outdated change or a deleted note', () => {
    show([change('a', 'n1', 'banana', 'pear'), change('b', 'gone', 'a', 'b', 'Old')])
    expect(screen.getByText('The note changed since, so this change no longer fits.')).toBeTruthy()
    expect(screen.getByText('The note was deleted.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull()
    expect(screen.getAllByRole('button', { name: /^Skip/ })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Open note Old' })).toBeNull()
  })

  it('shows only the line a change is on', () => {
    const { container } = show([change('a', 'n1', 'apple', 'pear')], [note('n1', 'Newton', '# Title\n\nThe apple fell.\n\n## Next')])
    expect(container.textContent).toContain('BeforeThe apple fell.AfterThe pear fell.Why')
  })

  it('can still approve a change the note already says', () => {
    show([change('a', 'n1', 'apple', 'The apple')])
    expect(button('Approve change 1 to Newton').disabled).toBe(false)
  })

  it('disables Approve while the run is going, but not Skip', () => {
    show([change('a', 'n1', 'apple', 'pear')], [newton], APPROVE_WAIT)
    expect(button('Approve change 1 to Newton').disabled).toBe(true)
    expect(button('Approve change 1 to Newton').title).toBe(APPROVE_WAIT)
    expect(button('Skip change 1 to Newton').disabled).toBe(false)
  })

  it('disables Skip too while the folder is being approved', async () => {
    let finish!: () => void
    const running = whileApproving('f1', () => new Promise<void>((r) => { finish = r }))
    show([change('a', 'n1', 'apple', 'pear')], [newton], 'Approving…')
    expect(button('Skip change 1 to Newton').disabled).toBe(true)
    finish()
    await running
  })
})
