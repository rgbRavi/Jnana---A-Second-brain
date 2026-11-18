// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { inScope } from './scopeNotes'

describe('inScope', () => {
  it('passes through when unscoped', () => {
    const arr = [{ id: 'a' }, { id: 'b' }]
    expect(inScope(arr, null)).toBe(arr)
  })
  it('filters by id', () => {
    expect(inScope([{ id: 'a' }, { id: 'b' }], new Set(['b']))).toEqual([{ id: 'b' }])
  })
})
