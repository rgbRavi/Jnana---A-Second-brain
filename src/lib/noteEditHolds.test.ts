// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { setEditHold, heldBy, useHeldBy, claimActiveEmbed, useActiveEmbed } from './noteEditHolds'

describe('noteEditHolds', () => {
  it('sets and clears a hold', () => {
    setEditHold('n1', 'a', 'pane', true)
    expect(heldBy('n1', 'x')).toBe('pane')
    setEditHold('n1', 'a', 'pane', false)
    expect(heldBy('n1', 'x')).toBeNull()
  })

  it('excludes the asking owner', () => {
    setEditHold('n2', 'a', 'pane', true)
    expect(heldBy('n2', 'a')).toBeNull()
    setEditHold('n2', 'a', 'pane', false)
  })

  it('embed beats pane', () => {
    setEditHold('n3', 'a', 'pane', true)
    setEditHold('n3', 'b', 'embed', true)
    expect(heldBy('n3', 'x')).toBe('embed')
    setEditHold('n3', 'a', 'pane', false)
    setEditHold('n3', 'b', 'embed', false)
  })

  it('useHeldBy re-renders on change', () => {
    const { result } = renderHook(() => useHeldBy('n4', 'me'))
    expect(result.current).toBeNull()
    act(() => setEditHold('n4', 'b', 'embed', true))
    expect(result.current).toBe('embed')
    act(() => setEditHold('n4', 'b', 'embed', false))
    expect(result.current).toBeNull()
  })

  it('claimActiveEmbed tracks the active embed', () => {
    const { result } = renderHook(() => useActiveEmbed())
    act(() => claimActiveEmbed('b'))
    expect(result.current).toBe('b')
  })
})
