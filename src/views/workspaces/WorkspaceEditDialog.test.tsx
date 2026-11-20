// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const saveWorkspace = vi.fn().mockResolvedValue(undefined)
vi.mock('../../core/workspaces', () => ({
  newWorkspace: vi.fn(),
  newCollection: vi.fn(),
  saveCollection: vi.fn(),
  saveWorkspace: (w: unknown) => saveWorkspace(w),
}))
vi.mock('../../hooks/useVaults', () => ({ getActiveVaultId: () => 'default' }))

import { WorkspaceEditDialog } from './WorkspaceEditDialog'

describe('WorkspaceEditDialog', () => {
  it('editing an archived workspace keeps it archived', async () => {
    const existing = {
      id: 'a', name: 'Old', icon: '📁', description: '', vaultId: 'default', createdAt: 1, updatedAt: 1, archivedAt: 123,
    }
    render(<WorkspaceEditDialog existing={existing} onClose={() => {}} />)
    fireEvent.change(screen.getByDisplayValue('Old'), { target: { value: 'New' } })
    fireEvent.click(screen.getByRole('button', { name: /^save/i }))
    await waitFor(() => expect(saveWorkspace).toHaveBeenCalled())
    expect(saveWorkspace.mock.calls[0][0]).toMatchObject({ name: 'New', archivedAt: 123 })
  })
})
