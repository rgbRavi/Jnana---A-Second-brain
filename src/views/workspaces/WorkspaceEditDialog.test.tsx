// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const invoke = vi.fn().mockResolvedValue(undefined)
vi.mock('../../core/ipc', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))
vi.mock('../../hooks/useVaults', () => ({ getActiveVaultId: () => 'default' }))

import { WorkspaceEditDialog } from './WorkspaceEditDialog'

describe('WorkspaceEditDialog', () => {
  beforeEach(() => invoke.mockClear())

  it('editing an archived workspace keeps it archived', async () => {
    const existing = {
      id: 'a', name: 'Old', icon: '📁', description: '', vaultId: 'default', createdAt: 1, updatedAt: 1, archivedAt: 123,
      template: 'course',
    }
    render(<WorkspaceEditDialog existing={existing} onClose={() => {}} />)
    fireEvent.change(screen.getByDisplayValue('Old'), { target: { value: 'New' } })
    fireEvent.click(screen.getByRole('button', { name: /^save/i }))
    await waitFor(() => expect(invoke).toHaveBeenCalled())
    expect(invoke.mock.calls[0][1].workspace).toMatchObject({ name: 'New', archivedAt: 123, template: 'course' })
  })

  it('creating from a template saves only the workspace', async () => {
    render(<WorkspaceEditDialog onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /University Course/ }))
    fireEvent.change(screen.getByRole('textbox', { name: /name/i }), { target: { value: 'Bio 101' } })
    fireEvent.click(screen.getByRole('button', { name: /^(create|save)/i }))
    await waitFor(() => expect(invoke).toHaveBeenCalled())
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(['save_workspace'])
    expect(invoke.mock.calls[0][1].workspace.template).toBe('course')
  })

  it('a blank workspace has no template', async () => {
    render(<WorkspaceEditDialog onClose={() => {}} />)
    fireEvent.change(screen.getByRole('textbox', { name: /name/i }), { target: { value: 'Misc' } })
    fireEvent.click(screen.getByRole('button', { name: /^(create|save)/i }))
    await waitFor(() => expect(invoke).toHaveBeenCalled())
    expect(invoke.mock.calls[0][1].workspace.template).toBeNull()
  })
})
