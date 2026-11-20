// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const calls: string[] = []
const refresh = vi.fn(async () => {
  calls.push('refresh')
})
type WS = { id: string; name: string; description: string; icon: string; updatedAt: number; archivedAt?: number | null }
let hook: { workspaces: WS[]; archivedWorkspaces: WS[]; loading: boolean; error: boolean } = {
  workspaces: [],
  archivedWorkspaces: [],
  loading: false,
  error: false,
}
const mk = (id: string, name: string, archivedAt: number | null = null): WS => ({
  id,
  name,
  description: '',
  icon: '',
  updatedAt: 1,
  archivedAt,
})
let scope: string | null = null
const setScope = vi.fn((v: string | null) => {
  scope = v
})
const closeWs = vi.fn()
const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock('../../hooks/useActiveWorkspace', () => ({ closeWorkspace: (id: string) => closeWs(id) }))
vi.mock('../../hooks/useWorkspaceScope', () => ({ getWorkspaceScope: () => scope, setWorkspaceScope: (v: string | null) => setScope(v) }))
vi.mock('../../lib/toast', () => ({
  toast: Object.assign(vi.fn(), {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  }),
}))
vi.mock('../../hooks/useWorkspaces', () => ({ useWorkspaces: () => ({ ...hook, refresh }) }))
vi.mock('../../core/workspaces', () => ({
  listWorkspaceCounts: vi.fn().mockResolvedValue([]),
  deleteWorkspace: vi.fn(),
  archiveWorkspace: vi.fn().mockResolvedValue(undefined),
  unarchiveWorkspace: vi.fn().mockResolvedValue(undefined),
  workspaceColor: () => '#000',
}))
vi.mock('./WorkspaceEditDialog', () => ({
  WorkspaceEditDialog: ({ onSaved }: { onSaved?: (w: { id: string }) => void }) => (
    <button onClick={() => onSaved?.({ id: 'new1' })}>save-new</button>
  ),
}))
vi.mock('react-router-dom', async (orig) => {
  const mod = await orig<typeof import('react-router-dom')>()
  return {
    ...mod,
    useNavigate: () => (to: string) => {
      calls.push('navigate ' + to)
    },
  }
})

import Workspaces from './Workspaces'
import { archiveWorkspace, unarchiveWorkspace } from '../../core/workspaces'

beforeEach(() => {
  calls.length = 0
  refresh.mockClear()
  hook = { workspaces: [], archivedWorkspaces: [], loading: false, error: false }
  scope = null
  setScope.mockClear()
  closeWs.mockClear()
  toastSuccess.mockClear()
  toastError.mockClear()
  vi.mocked(archiveWorkspace).mockClear()
  vi.mocked(unarchiveWorkspace).mockClear()
})

const mount = () =>
  render(
    <MemoryRouter>
      <Workspaces />
    </MemoryRouter>,
  )

describe('Workspaces page', () => {
  it('create waits for the list before navigating', async () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: /New workspace/ }))
    fireEvent.click(screen.getByText('save-new'))
    await waitFor(() => expect(calls).toEqual(['refresh', 'navigate /workspaces/new1']))
  })

  it('under error shows Retry, not the empty state', () => {
    hook = { ...hook, error: true }
    mount()
    expect(screen.queryByText(/No workspaces yet/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('archiving from the list archives, closes, and offers undo', async () => {
    const a = mk('a', 'Alpha')
    hook = { ...hook, workspaces: [a] }
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Archive Alpha' }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
    expect(archiveWorkspace).toHaveBeenCalledWith(a)
    expect(closeWs).toHaveBeenCalledWith('a')
    const [msg, , action] = toastSuccess.mock.calls[0]
    expect(msg).toBe('Archived "Alpha"')
    expect(action.label).toBe('Undo')
    action.onClick()
    expect(unarchiveWorkspace).toHaveBeenCalledWith(a)
  })

  it('a failed archive toasts and leaves the sidebar and scope alone', async () => {
    vi.mocked(archiveWorkspace).mockRejectedValueOnce(new Error('x'))
    scope = 'a'
    hook = { ...hook, workspaces: [mk('a', 'Alpha')] }
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Archive Alpha' }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Couldn\'t archive "Alpha".'))
    expect(closeWs).not.toHaveBeenCalled()
    expect(setScope).not.toHaveBeenCalled()
  })

  it('archiving the scoped workspace clears the scope', async () => {
    scope = 'a'
    hook = { ...hook, workspaces: [mk('a', 'Alpha')] }
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Archive Alpha' }))
    await waitFor(() => expect(setScope).toHaveBeenCalledWith(null))
  })

  it('archived section shows count and restore', () => {
    const b = mk('b', 'Beta', 5)
    hook = { ...hook, workspaces: [mk('a', 'Alpha')], archivedWorkspaces: [b] }
    mount()
    fireEvent.click(screen.getByText('Archived (1)'))
    fireEvent.click(screen.getByRole('button', { name: 'Restore Beta' }))
    expect(unarchiveWorkspace).toHaveBeenCalledWith(b)
  })

  it('empty active list with archived ones still shows the section', () => {
    hook = { ...hook, archivedWorkspaces: [mk('b', 'Beta', 5)] }
    mount()
    expect(screen.getByText('Archived (1)')).toBeTruthy()
  })
})
