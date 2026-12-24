// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { findLimit, limitValue, listLimits, registerLimit, takeBudget } from './limits'
import { limitsFor, registerTool } from './toolRegistry'

const plug = { id: 'com.acme.calls', label: 'Calls', min: 1, max: 5, default: 2, format: (n: number) => `${n} calls` }

describe('limits', () => {
  it("has Jnana's limits", () => {
    expect(listLimits().map((l) => [l.id, l.min, l.max, l.default])).toEqual([
      ['maxSteps', 1, 100, 20], ['maxNotes', 1, 50, 12], ['maxSearches', 1, 50, 5], ['maxReads', 1, 100, 10],
      ['maxAgentStarts', 1, 10, 3], ['maxFileMB', 1, 50, 5], ['maxChanges', 1, 100, 20], ['maxAutoStarts', 1, 50, 5],
    ])
  })
  it('refuses a duplicate id, and unregisters', () => {
    const off = registerLimit(plug)
    expect(() => registerLimit(plug)).toThrow()
    off()
    expect(findLimit(plug.id)).toBeUndefined()
  })
  it('reads a saved value clamped to the range, else the default', () => {
    const off = registerLimit(plug)
    expect(limitValue({ 'com.acme.calls': 7 }, plug.id)).toBe(5)
    expect(limitValue({ 'com.acme.calls': -3 }, plug.id)).toBe(1)
    expect(limitValue({}, plug.id)).toBe(2)
    expect(limitValue(undefined, plug.id)).toBe(2)
    off()
    expect(limitValue({ 'com.acme.calls': 7 }, plug.id)).toBe(0)
  })
  it('takes a budget per run', () => {
    const off = registerLimit(plug)
    const env = { limits: { maxSteps: 1, 'com.acme.calls': 2 }, used: new Map<string, number>() }
    expect([takeBudget(env, plug.id), takeBudget(env, plug.id), takeBudget(env, plug.id)]).toEqual([true, true, false])
    expect(takeBudget({ limits: env.limits, used: new Map() }, plug.id)).toBe(true)
    off()
  })
  it("limitsFor gives max steps, the tools' limits and, with triggers, automatic starts, in registry order", () => {
    const off = registerLimit(plug)
    const tool = registerTool({ id: 'com.acme.t', label: 'T', summary: '', source: 'Acme', limits: ['com.acme.calls', 'maxSteps'], make: () => null })
    const ids = (a: { tools: string[]; triggers?: string[] }) => limitsFor(a).map((l) => l.id)
    expect(ids({ tools: [] })).toEqual(['maxSteps'])
    expect(ids({ tools: ['com.acme.t', 'start_agent', 'save_file', 'read_page', 'web_search', 'create_note'], triggers: [] })).toEqual(
      ['maxSteps', 'maxNotes', 'maxSearches', 'maxReads', 'maxAgentStarts', 'maxFileMB', 'com.acme.calls'])
    expect(ids({ tools: [], triggers: ['x'] })).toEqual(['maxSteps', 'maxAutoStarts'])
    tool()
    off()
  })
})
