// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { bendPixels, canBend, edgeFor } from './bendMap'

const at = (d: Uint8ClampedArray, w: number, x: number, y: number) => [...d.slice((y * w + x) * 4, (y * w + x) * 4 + 4)]

describe('bend map', () => {
  it('leaves the middle alone and pulls every edge inward', () => {
    const d = bendPixels(100, 80, 22, 20)
    expect(at(d, 100, 50, 40)).toEqual([128, 128, 128, 255])
    expect(at(d, 100, 0, 40)[0]).toBeGreaterThan(230) // left edge samples to the right
    expect(at(d, 100, 99, 40)[0]).toBeLessThan(25)
    expect(at(d, 100, 50, 0)[1]).toBeGreaterThan(230)
    expect(at(d, 100, 50, 79)[1]).toBeLessThan(25)
  })

  it('never folds the image over itself', () => {
    const d = bendPixels(100, 80, 22, 20)
    const from = (x: number) => x + 20 * (at(d, 100, x, 40)[0] / 255 - 0.5)
    for (let x = 1; x < 50; x++) expect(from(x)).toBeGreaterThanOrEqual(from(x - 1) - 0.1)
  })

  it('shrinks the edge on small surfaces', () => {
    expect(edgeFor(300, 200)).toBe(20)
    expect(edgeFor(120, 24)).toBe(12)
  })

  it('bends in Chromium only', () => {
    expect(canBend('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0')).toBe(true)
    expect(canBend('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)')).toBe(false)
  })
})
