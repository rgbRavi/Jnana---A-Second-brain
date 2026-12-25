// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listPlaceholders, registerPlaceholder, resolvePlaceholders, unregisterPlaceholders } from './placeholders'

const now = new Date(2026, 11, 25)
const t = (body: string) => ({ title: '{{w:a}}', body, fields: [] })

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  unregisterPlaceholders('p')
  unregisterPlaceholders('q')
})

describe('placeholders', () => {
  it('calls each one once and passes only its text and the time', async () => {
    const run = vi.fn(() => 'sun')
    registerPlaceholder('p', { name: 'w', label: 'Weather', run })
    expect(await resolvePlaceholders(t('{{w:a}} {{w:b}} {{none}}'), now)).toEqual({ values: { 'w:a': 'sun', 'w:b': 'sun' }, failed: [] })
    expect(run.mock.calls).toEqual([['a', { now: now.getTime() }], ['b', { now: now.getTime() }]])
  })

  it('gives up on one that hangs, throws or returns something else', async () => {
    registerPlaceholder('p', { name: 'w', label: 'W', run: (s) => (s === 'a' ? new Promise<string>(() => {}) : s === 'b' ? Promise.reject(new Error()) : (5 as never)) })
    const done = resolvePlaceholders(t('{{w:b}}{{w:c}}'), now)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await done).toEqual({ values: {}, failed: ['w'] })
  })

  it('cuts a long result and counts calls past 20 as failed', async () => {
    const run = vi.fn(() => `a\r\n${'x'.repeat(6000)}`)
    registerPlaceholder('p', { name: 'w', label: 'W', run })
    const { values, failed } = await resolvePlaceholders(t(Array.from({ length: 25 }, (_, i) => `{{w:${i}}}`).join('')), now)
    expect(run).toHaveBeenCalledTimes(20)
    expect(failed).toEqual(['w'])
    expect(values['w:a']).toHaveLength(4999)
    expect(values['w:a'].startsWith('a\nx')).toBe(true)
  })

  it('refuses a reserved name, the second plugin and an eleventh', () => {
    registerPlaceholder('p', { name: 'w', label: 'W', run: () => '' })
    expect(registerPlaceholder('q', { name: 'w', label: 'W', run: () => '' })).toMatch(/already/)
    expect(registerPlaceholder('q', { name: 'date', label: 'D', run: () => '' })).toMatch(/reserved/)
    for (let i = 0; i < 9; i++) expect(registerPlaceholder('p', { name: `n${i}`, label: 'N', run: () => '' })).toBeNull()
    expect(registerPlaceholder('p', { name: 'n9', label: 'N', run: () => '' })).toMatch(/10/)
    expect(listPlaceholders()).toBe(listPlaceholders())
  })
})
