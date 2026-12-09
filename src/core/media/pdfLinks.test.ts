// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'
import { resolveLinkPage } from './pdfLinks'

const ref = { num: 12, gen: 0 }
const pdf = {
  getDestination: vi.fn(async (name: string) => (name === 'chap2' ? [ref, { name: 'XYZ' }, 0, 700, null] : null)),
  getPageIndex: vi.fn(async () => 4),
}

describe('resolveLinkPage', () => {
  it('resolves named and explicit destinations to a 1-based page', async () => {
    expect(await resolveLinkPage(pdf as never, 'chap2')).toBe(5)
    expect(await resolveLinkPage(pdf as never, [ref, { name: 'Fit' }])).toBe(5)
    expect(await resolveLinkPage(pdf as never, [2, { name: 'Fit' }])).toBe(3)
  })

  it('returns null for unknown or malformed destinations', async () => {
    expect(await resolveLinkPage(pdf as never, 'missing')).toBeNull()
    expect(await resolveLinkPage(pdf as never, [])).toBeNull()
    expect(await resolveLinkPage({ ...pdf, getPageIndex: async () => { throw new Error('bad ref') } } as never, [ref])).toBeNull()
  })
})
