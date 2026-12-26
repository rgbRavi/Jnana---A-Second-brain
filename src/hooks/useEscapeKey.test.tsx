// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, renderHook } from '@testing-library/react'
import { useEscapeKey } from './useEscapeKey'

describe('useEscapeKey', () => {
  it('gives Esc to the hook on top, then back to the one below', () => {
    const below = vi.fn()
    const above = vi.fn()
    renderHook(() => useEscapeKey(below))
    const menu = renderHook(() => useEscapeKey(above, { onTop: true }))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect([above.mock.calls.length, below.mock.calls.length]).toEqual([1, 0])
    menu.unmount()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect([above.mock.calls.length, below.mock.calls.length]).toEqual([1, 1])
  })
})
