// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../hooks/useWorkspaces', () => ({ useWorkspaces: () => ({ workspaces: [], error: true }) }))

import { ScopeChip } from './ScopeChip'
import { getWorkspaceScope, setWorkspaceScope } from '../hooks/useWorkspaceScope'

describe('ScopeChip under a failed workspace load', () => {
  it('says the list is unavailable and offers Show all notes', () => {
    act(() => setWorkspaceScope('ws1'))
    render(<ScopeChip />)
    expect(screen.getByText('Workspace list unavailable')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show all notes' }))
    expect(getWorkspaceScope()).toBeNull()
  })

  it('renders nothing when unscoped', () => {
    act(() => setWorkspaceScope(null))
    const { container } = render(<ScopeChip />)
    expect(container.firstChild).toBeNull()
  })
})
