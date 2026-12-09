// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor, cleanup } from '@testing-library/react'

vi.mock('../core/workspaces', async (orig) => ({ ...(await orig<typeof import('../core/workspaces')>()), listWorkspaces: vi.fn() }))
vi.mock('./useVaults', () => ({ useActiveVaultId: () => 'v1' }))

import { listWorkspaces } from '../core/workspaces'
import { eventBus } from '../lib/eventBus'
import { useWorkspaces } from './useWorkspaces'

const ws1 = { id: 'ws1', name: 'A', vaultId: 'v1' } as never
const ws2 = { id: 'ws2', name: 'B', vaultId: 'v2' } as never
const list = vi.mocked(listWorkspaces)

// Unmount every hook after each test so a failure can't leak the module store into the next.
afterEach(() => cleanup())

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
  })

  it('workspace:changed refetches once for everyone', async () => {
    const a = renderHook(() => useWorkspaces())
    renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    await act(async () => eventBus.emit('workspace:changed', null))
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('a failed load sets error and keeps the last good list', async () => {
    const a = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    list.mockRejectedValueOnce(new Error('boom'))
    await act(async () => eventBus.emit('workspace:changed', null))
    expect(a.result.current.error).toBe(true)
    expect(a.result.current.loading).toBe(false)
    expect(a.result.current.allWorkspaces).toEqual([ws1])
  })

  it('refresh() reloads for every consumer', async () => {
    const a = renderHook(() => useWorkspaces())
    const b = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    list.mockResolvedValue([ws1, ws2])
    await act(async () => a.result.current.refresh())
    expect(b.result.current.allWorkspaces).toEqual([ws1, ws2])
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('workspaces filters to the active vault', async () => {
    list.mockResolvedValue([ws1, ws2])
    const a = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    expect(a.result.current.workspaces).toEqual([ws1])
    expect(a.result.current.allWorkspaces).toHaveLength(2)
  })

  it('workspaces excludes archived; archivedWorkspaces lists them', async () => {
    const old = { id: 'o', name: 'O', vaultId: 'v1', archivedAt: 5 } as never
    const recent = { id: 'r', name: 'R', vaultId: 'v1', archivedAt: 9 } as never
    const other = { id: 'x', name: 'X', vaultId: 'v2', archivedAt: 7 } as never
    list.mockResolvedValue([ws1, old, recent, other])
    const a = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    expect(a.result.current.workspaces).toEqual([ws1])
    expect(a.result.current.archivedWorkspaces).toEqual([recent, old])
    expect(a.result.current.allWorkspaces).toHaveLength(4)
  })

  it('retries on a new subscriber after a failed load', async () => {
    list.mockRejectedValueOnce(new Error('boom'))
    const a = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.error).toBe(true))
    const b = renderHook(() => useWorkspaces())
    await waitFor(() => expect(b.result.current.error).toBe(false))
    expect(list).toHaveBeenCalledTimes(2)
    expect(a.result.current.allWorkspaces).toEqual([ws1])
  })

  it('does not retry while a load is in flight', async () => {
    list.mockRejectedValueOnce(new Error('boom'))
    const a = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.error).toBe(true))
    let release: (v: never[]) => void = () => {}
    list.mockReturnValueOnce(new Promise<never[]>((r) => { release = r }))
    renderHook(() => useWorkspaces())
    renderHook(() => useWorkspaces())
    expect(list).toHaveBeenCalledTimes(2)
    await act(async () => release([]))
  })

  it('all unmount then remount refetches', async () => {
    const a = renderHook(() => useWorkspaces())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    a.unmount()
    const b = renderHook(() => useWorkspaces())
    expect(b.result.current.loading).toBe(true)
    await waitFor(() => expect(b.result.current.loading).toBe(false))
    expect(list).toHaveBeenCalledTimes(2)
  })
})
