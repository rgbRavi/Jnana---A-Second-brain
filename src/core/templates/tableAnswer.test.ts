// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { answerProblem, answerText, isBlank, tableGrid } from './tableAnswer'

describe('answers', () => {
  const t = { columns: ['A', 'B'], rows: [['1', 'x, y'], ['', ' ']] }
  it('reads a table without its blank rows', () => {
    expect(tableGrid(t)).toEqual([['A', 'B'], ['1', 'x, y']])
    expect(answerText(t)).toBe('1 row')
    expect(isBlank({ columns: ['A'], rows: [['']] })).toBe(true)
    expect([isBlank(' '), isBlank(0), isBlank(t)]).toEqual([true, false, false])
  })
  it('limits long text only', () => {
    const f = { key: 'n', label: 'Notes', type: 'longtext' as const, required: false }
    expect(answerProblem(f, 'x'.repeat(20_001))).toBe('Notes must be 20,000 characters or fewer.')
    expect(answerProblem(f, 'x'.repeat(20_000))).toBeNull()
  })
})
