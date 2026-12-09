// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'

beforeEach(() => {
  localStorage.clear()
  vi.resetModules()
})

async function load(stored: unknown) {
  localStorage.setItem('jnana.workspace.tabs.v1', JSON.stringify(stored))
  return import('./useWorkspaceTab')
}

describe('useWorkspaceTab', () => {
  it('maps legacy dashboard and insights to overview', async () => {
    const m = await load({ a: 'insights', b: 'dashboard', c: 'canvas' })
    expect(renderHook(() => m.useWorkspaceTab('a')).result.current).toBe('overview')
    expect(renderHook(() => m.useWorkspaceTab('b')).result.current).toBe('overview')
    expect(renderHook(() => m.useWorkspaceTab('c')).result.current).toBe('canvas')
  })

  it('unknown tab falls back to overview', async () => {
    const m = await load({ a: 'bogus' })
    expect(renderHook(() => m.useWorkspaceTab('a')).result.current).toBe('overview')
    expect(renderHook(() => m.useWorkspaceTab('')).result.current).toBe('overview')
  })

  it('workspaceIdFromPath', async () => {
    const { workspaceIdFromPath: f } = await import('./useWorkspaceTab')
    expect(f('/workspaces/abc')).toBe('abc')
    expect(f('/workspaces')).toBe('')
    expect(f('/notes')).toBe('')
    expect(f('/workspaces/abc/x')).toBe('abc')
  })
})
