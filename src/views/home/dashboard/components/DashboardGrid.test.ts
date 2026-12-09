// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project
import { describe, expect, it } from 'vitest'
import { collides, compact } from './DashboardGrid'
import type { GridItem } from '../types'

const item = (i: string, y: number, h: number): GridItem =>
  ({ i, x: 0, y, w: 12, h, minW: 3, minH: 3 }) as GridItem
const noCollisions = (xs: GridItem[]) =>
  xs.every((a, n) => xs.slice(n + 1).every((b) => !collides(a, b)))

describe('compact', () => {
  it('resolves overlaps from a stale y when a hidden card reappears', () => {
    const all = [item('a', 0, 4), item('b', 4, 4), item('c', 8, 4)]
    // hide b, compact the visible set, c moves up into b's rows
    const visible = compact(all.filter((g) => (g.i as string) !== 'b'))
    expect(visible.find((g) => (g.i as string) === 'c')!.y).toBe(4)
    // b reappears with its stale y=4
    const merged = all.map((g) => visible.find((v) => v.i === g.i) ?? g)
    expect(noCollisions(merged)).toBe(false)
    expect(noCollisions(compact(merged))).toBe(true)
  })

  it('output of an overlapping input has no collisions', () => {
    expect(noCollisions(compact([item('a', 0, 5), item('b', 2, 5), item('c', 3, 5)]))).toBe(true)
  })
})
