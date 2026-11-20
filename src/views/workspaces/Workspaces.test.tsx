// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const calls: string[] = []
const refresh = vi.fn(async () => {
  calls.push('refresh')
})
let hook: { workspaces: never[]; loading: boolean; error: boolean } = { workspaces: [], loading: false, error: false }
vi.mock('../../hooks/useWorkspaces', () => ({ useWorkspaces: () => ({ ...hook, refresh }) }))
vi.mock('../../core/workspaces', () => ({
  listWorkspaceCounts: vi.fn().mockResolvedValue([]),
  deleteWorkspace: vi.fn(),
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

beforeEach(() => {
  calls.length = 0
  refresh.mockClear()
  hook = { workspaces: [], loading: false, error: false }
})

describe('Workspaces page', () => {
  it('create waits for the list before navigating', async () => {
    render(
      <MemoryRouter>
        <Workspaces />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /New workspace/ }))
    fireEvent.click(screen.getByText('save-new'))
    await waitFor(() => expect(calls).toEqual(['refresh', 'navigate /workspaces/new1']))
  })

  it('under error shows Retry, not the empty state', () => {
    hook = { workspaces: [], loading: false, error: true }
    render(
      <MemoryRouter>
        <Workspaces />
      </MemoryRouter>,
    )
    expect(screen.queryByText(/No workspaces yet/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
