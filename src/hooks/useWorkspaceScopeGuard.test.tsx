// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'

let snapshot: { allWorkspaces: { id: string; vaultId: string; archivedAt?: number | null }[]; loading: boolean; error?: boolean } = {
  allWorkspaces: [],
  loading: false,
}
let vault = 'v1'
vi.mock('./useWorkspaces', () => ({ useWorkspaces: () => snapshot }))
vi.mock('./useVaults', () => ({ useActiveVaultId: () => vault }))

import { useWorkspaceScopeGuard } from './useWorkspaceScopeGuard'
import { getWorkspaceScope, setWorkspaceScope } from './useWorkspaceScope'

beforeEach(() => {
  vault = 'v1'
  snapshot = { allWorkspaces: [], loading: false }
  setWorkspaceScope(null)
})

describe('useWorkspaceScopeGuard', () => {
  it('guard clears a scope whose workspace was deleted', () => {
    setWorkspaceScope('gone')
    renderHook(() => useWorkspaceScopeGuard())
    expect(getWorkspaceScope()).toBeNull()
  })

  it('guard waits for workspaces to load', () => {
    setWorkspaceScope('gone')
    snapshot = { allWorkspaces: [], loading: true }
    renderHook(() => useWorkspaceScopeGuard())
    expect(getWorkspaceScope()).toBe('gone')
  })

  it('guard clears a scope whose workspace was removed after being seen', () => {
    snapshot = { allWorkspaces: [{ id: 'ws1', vaultId: 'v1' }], loading: false }
    setWorkspaceScope('ws1')
    const { rerender } = renderHook(() => useWorkspaceScopeGuard())
    expect(getWorkspaceScope()).toBe('ws1')
    snapshot = { allWorkspaces: [], loading: false }
    rerender()
    expect(getWorkspaceScope()).toBeNull()
  })

  it('guard clears a scope whose workspace is in another vault', () => {
    snapshot = { allWorkspaces: [{ id: 'ws1', vaultId: 'v2' }], loading: false }
    setWorkspaceScope('ws1')
    renderHook(() => useWorkspaceScopeGuard())
    expect(getWorkspaceScope()).toBeNull()
  })

  it('keeps a scope whose workspace has not reached the list yet', () => {
    snapshot = { allWorkspaces: [{ id: 'a', vaultId: 'v1' }], loading: false }
    const { rerender } = renderHook(() => useWorkspaceScopeGuard())
    setWorkspaceScope('new')
    snapshot = { allWorkspaces: [{ id: 'a', vaultId: 'v1' }], loading: false }
    rerender()
    expect(getWorkspaceScope()).toBe('new')
  })

  it('guard keeps a saved scope when the first load fails', () => {
    snapshot = { allWorkspaces: [], loading: false, error: true }
    setWorkspaceScope('ws1')
    renderHook(() => useWorkspaceScopeGuard())
    expect(getWorkspaceScope()).toBe('ws1')
  })

  it('under error, a known cross-vault scope still clears', () => {
    snapshot = { allWorkspaces: [{ id: 'ws1', vaultId: 'v2' }], loading: false, error: true }
    setWorkspaceScope('ws1')
    renderHook(() => useWorkspaceScopeGuard())
    expect(getWorkspaceScope()).toBeNull()
  })

  it('guard clears a scope whose workspace was archived', () => {
    snapshot = { allWorkspaces: [{ id: 'ws1', vaultId: 'v1' }], loading: false }
    setWorkspaceScope('ws1')
    const { rerender } = renderHook(() => useWorkspaceScopeGuard())
    expect(getWorkspaceScope()).toBe('ws1')
    snapshot = { allWorkspaces: [{ id: 'ws1', vaultId: 'v1', archivedAt: 5 }], loading: false }
    rerender()
    expect(getWorkspaceScope()).toBeNull()
  })

  it('guard keeps a scope on an unarchived workspace', () => {
    snapshot = { allWorkspaces: [{ id: 'ws1', vaultId: 'v1', archivedAt: null }], loading: false }
    setWorkspaceScope('ws1')
    renderHook(() => useWorkspaceScopeGuard())
    expect(getWorkspaceScope()).toBe('ws1')
  })

  it('under error, an archived scoped workspace still clears', () => {
    snapshot = { allWorkspaces: [{ id: 'ws1', vaultId: 'v1', archivedAt: 5 }], loading: false, error: true }
    setWorkspaceScope('ws1')
    renderHook(() => useWorkspaceScopeGuard())
    expect(getWorkspaceScope()).toBeNull()
  })
})
