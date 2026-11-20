// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

vi.mock('../core/workspaces', () => ({ listWorkspaceNotes: vi.fn() }))

import { listWorkspaceNotes } from '../core/workspaces'
import { eventBus } from '../lib/eventBus'
import { setWorkspaceScope } from './useWorkspaceScope'
import { useScopedNoteIds } from './useScopedNoteIds'

const list = vi.mocked(listWorkspaceNotes)
const rows = (...ids: string[]) => ids.map((noteId) => ({ noteId })) as never

describe('useScopedNoteIds', () => {
  beforeEach(() => {
    list.mockReset()
    act(() => setWorkspaceScope(null))
  })

  it('unscoped returns null ids', () => {
    const { result } = renderHook(() => useScopedNoteIds())
    expect(result.current).toMatchObject({ workspaceId: null, noteIds: null, loading: false })
  })

  it('scoped never returns null while loading', () => {
    list.mockReturnValue(new Promise(() => {}))
    act(() => setWorkspaceScope('ws1'))
    const { result } = renderHook(() => useScopedNoteIds())
    expect(result.current.noteIds).toEqual(new Set())
    expect(result.current.loading).toBe(true)
  })

  it('scoped resolves membership', async () => {
    list.mockResolvedValue(rows('n1', 'n2'))
    act(() => setWorkspaceScope('ws1'))
    const { result } = renderHook(() => useScopedNoteIds())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.noteIds).toEqual(new Set(['n1', 'n2']))
  })

  it('refreshes on workspace:changed', async () => {
    list.mockResolvedValue(rows('n1'))
    act(() => setWorkspaceScope('ws1'))
    const { result } = renderHook(() => useScopedNoteIds())
    await waitFor(() => expect(result.current.loading).toBe(false))
    list.mockResolvedValue(rows('n3'))
    act(() => eventBus.emit('workspace:changed', null))
    await waitFor(() => expect(result.current.noteIds?.has('n3')).toBe(true))
  })

  it('ignores an out-of-order membership response', async () => {
    let resolveA!: (v: never) => void
    let resolveB!: (v: never) => void
    list
      .mockReturnValueOnce(new Promise((r) => { resolveA = r as never }))
      .mockReturnValueOnce(new Promise((r) => { resolveB = r as never }))
    act(() => setWorkspaceScope('ws1'))
    const { result } = renderHook(() => useScopedNoteIds())
    act(() => eventBus.emit('workspace:changed', null))
    await act(async () => { resolveB(rows('n2')) })
    await act(async () => { resolveA(rows('n1')) })
    expect(result.current.noteIds).toEqual(new Set(['n2']))
  })

  it('re-scoping to the same workspace shows loading, not the old set', async () => {
    list.mockResolvedValueOnce(rows('n1'))
    act(() => setWorkspaceScope('ws1'))
    const { result } = renderHook(() => useScopedNoteIds())
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => setWorkspaceScope(null))
    list.mockReturnValue(new Promise(() => {}))
    act(() => setWorkspaceScope('ws1'))
    expect(result.current.loading).toBe(true)
    expect(result.current.noteIds).toEqual(new Set())
  })

  it('fails closed to an empty set when membership cannot load', async () => {
    list.mockRejectedValue(new Error('db down'))
    act(() => setWorkspaceScope('ws1'))
    const { result } = renderHook(() => useScopedNoteIds())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.noteIds).toEqual(new Set())
  })
})
