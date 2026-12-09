// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { pickUp, tidyUp } from './overviewModel'
import type { Note } from '../../types'

const note = (id: string, tags: string[] = []) => ({ id, title: id, content: '', tags, updatedAt: 1 }) as unknown as Note

describe('pickUp', () => {
  it('puts pinned first and dedupes', () => {
    const n1 = note('n1'), n2 = note('n2'), n3 = note('n3')
    const r = pickUp({ pinned: [n1], inProgress: [n2], recent: [n3, n1, n2] })
    expect(r.map((x) => [x.note.id, x.reason])).toEqual([
      ['n1', 'pinned'], ['n2', 'in-progress'], ['n3', 'recent'],
    ])
  })
  it('caps at 8', () => {
    const recent = Array.from({ length: 20 }, (_, i) => note('r' + i))
    expect(pickUp({ pinned: [], inProgress: [], recent })).toHaveLength(8)
  })
})

describe('tidyUp', () => {
  it('finds orphans, untagged, stale and suggested pairs', () => {
    const a = note('a', ['x']), b = note('b', ['x']), c = note('c', ['has:pdf']), d = note('d', ['y'])
    const r = tidyUp([a, b, c, d], [['d', 'c']], new Set(['b']))
    expect(r.orphans.map((n) => n.id)).toEqual(['a', 'b'])
    expect(r.untagged.map((n) => n.id)).toEqual(['c'])
    expect(r.needsIndexing.map((n) => n.id)).toEqual(['b'])
    expect(r.suggested.map((p) => [p.a.id, p.b.id, p.tag])).toEqual([['a', 'b', 'x']])
  })
  it('ignores links leaving the workspace', () => {
    expect(tidyUp([note('a', ['t'])], [['a', 'outside']], new Set()).orphans).toHaveLength(1)
  })
})
