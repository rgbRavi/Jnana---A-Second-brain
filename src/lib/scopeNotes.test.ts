// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { inScope, splitByScope } from './scopeNotes'

describe('splitByScope', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  it('keeps order within each side', () => {
    expect(splitByScope(items, (i) => i.id, new Set(['b']))).toEqual({
      inside: [{ id: 'b' }],
      outside: [{ id: 'a' }, { id: 'c' }],
    })
  })
  it('puts everything inside when unscoped', () => {
    expect(splitByScope(items, (i) => i.id, null)).toEqual({ inside: items, outside: [] })
  })
})

describe('inScope', () => {
  it('passes through when unscoped', () => {
    const arr = [{ id: 'a' }, { id: 'b' }]
    expect(inScope(arr, null)).toBe(arr)
  })
  it('filters by id', () => {
    expect(inScope([{ id: 'a' }, { id: 'b' }], new Set(['b']))).toEqual([{ id: 'b' }])
  })
})
