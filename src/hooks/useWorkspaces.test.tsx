// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'

vi.mock('../core/workspaces', () => ({ listWorkspaces: vi.fn() }))
vi.mock('./useVaults', () => ({ useActiveVaultId: () => 'v1' }))

import { listWorkspaces } from '../core/workspaces'
import { eventBus } from '../lib/eventBus'
import { useWorkspaces } from './useWorkspaces'

const ws1 = { id: 'ws1', name: 'A', vaultId: 'v1' } as never
const ws2 = { id: 'ws2', name: 'B', vaultId: 'v2' } as never
const list = vi.mocked(listWorkspaces)

beforeEach(() => {
  list.mockReset()
  list.mockResolvedValue([ws1])
})

describe('useWorkspaces (shared store)', () => {
  it('two consumers share one fetch', async () => {
    const a = renderHook(() => useWorkspaces())
    const b = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    expect(list).toHaveBeenCalledTimes(1)
    expect(b.result.current.allWorkspaces).toBe(a.result.current.allWorkspaces)
    a.unmount()
    b.unmount()
  })

  it('workspace:changed refetches once for everyone', async () => {
    const a = renderHook(() => useWorkspaces())
    const b = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    await act(async () => eventBus.emit('workspace:changed', null))
    expect(list).toHaveBeenCalledTimes(2)
    a.unmount()
    b.unmount()
  })

  it('a failed load sets error and keeps the last good list', async () => {
    const a = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    list.mockRejectedValueOnce(new Error('boom'))
    await act(async () => eventBus.emit('workspace:changed', null))
    expect(a.result.current.error).toBe(true)
    expect(a.result.current.loading).toBe(false)
    expect(a.result.current.allWorkspaces).toEqual([ws1])
    a.unmount()
  })

  it('refresh() reloads for every consumer', async () => {
    const a = renderHook(() => useWorkspaces())
    const b = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    list.mockResolvedValue([ws1, ws2])
    await act(async () => a.result.current.refresh())
    expect(b.result.current.allWorkspaces).toEqual([ws1, ws2])
    expect(list).toHaveBeenCalledTimes(2)
    a.unmount()
    b.unmount()
  })

  it('workspaces filters to the active vault', async () => {
    list.mockResolvedValue([ws1, ws2])
    const a = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    expect(a.result.current.workspaces).toEqual([ws1])
    expect(a.result.current.allWorkspaces).toHaveLength(2)
    a.unmount()
  })
})
