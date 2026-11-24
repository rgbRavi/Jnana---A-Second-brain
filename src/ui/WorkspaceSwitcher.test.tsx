// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import { ScopeChip } from './ScopeChip'
import { getWorkspaceScope, setWorkspaceScope } from '../hooks/useWorkspaceScope'

vi.mock('../hooks/useWorkspaces', () => ({
  useWorkspaces: () => ({
    workspaces: [
      { id: 'ws1', name: 'Physics 201', icon: '🧪', vaultId: 'v1', color: '#3ba7f7', description: '', createdAt: 0, updatedAt: 0 },
    ],
  }),
}))

const Loc = () => <div data-testid="loc">{useLocation().pathname}</div>

beforeEach(() => act(() => setWorkspaceScope(null)))

describe('WorkspaceSwitcher', () => {
  it('shows Showing: All notes when unscoped', () => {
    render(<MemoryRouter><WorkspaceSwitcher collapsed={false} /></MemoryRouter>)
    expect(screen.getByRole('button', { name: 'Showing: All notes' })).toBeTruthy()
  })

  it('choosing a workspace sets the scope without navigating', () => {
    render(<MemoryRouter initialEntries={['/notes']}><WorkspaceSwitcher collapsed={false} /><Loc /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /All notes/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Physics 201/ }))
    expect(getWorkspaceScope()).toBe('ws1')
    expect(screen.getByTestId('loc').textContent).toBe('/notes')
  })

  it('Manage workspaces navigates', () => {
    render(<MemoryRouter initialEntries={['/notes']}><WorkspaceSwitcher collapsed={false} /><Loc /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /All notes/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Manage workspaces/ }))
    expect(screen.getByTestId('loc').textContent).toBe('/workspaces')
  })

  it('collapsed trigger is labelled', () => {
    act(() => setWorkspaceScope('ws1'))
    render(<MemoryRouter><WorkspaceSwitcher collapsed /></MemoryRouter>)
    expect(screen.getByLabelText('Focus: Physics 201')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Focus: Physics 201' }).getAttribute('title')).toBe('Focus: Physics 201')
  })

  it('switcher options are radios with one checked', () => {
    render(<MemoryRouter><WorkspaceSwitcher collapsed={false} /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /All notes/ }))
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(2)
    expect(screen.getByRole('menuitemradio', { name: /All notes/ }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('menuitemradio', { name: /Physics 201/ }).getAttribute('aria-checked')).toBe('false')
  })

  it('trigger reports expanded state', () => {
    render(<MemoryRouter><WorkspaceSwitcher collapsed={false} /></MemoryRouter>)
    const btn = screen.getByRole('button', { name: /Showing:/ })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(btn)
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('ScopeChip', () => {
  it('hides for an unknown scoped id', () => {
    act(() => setWorkspaceScope('nope'))
    const { container } = render(<ScopeChip />)
    expect(container.firstChild).toBeNull()
  })
  it('renders nothing when unscoped', () => {
    const { container } = render(<ScopeChip />)
    expect(container.firstChild).toBeNull()
  })

  it('Show all notes clears the scope', () => {
    act(() => setWorkspaceScope('ws1'))
    const { container } = render(<ScopeChip />)
    expect(screen.getByText('In Physics 201')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show all notes' }))
    expect(container.firstChild).toBeNull()
  })
})
