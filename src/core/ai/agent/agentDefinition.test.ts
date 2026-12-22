// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { validateAgentDefinition, parseAgentFile, exportAgentFile, agentFingerprint } from './agentDefinition'
import { agentToolCatalogue } from './toolRegistry'
import { KNOWLEDGE_BASE_CREATOR } from './agents'
import { registerLimit } from './limits'

const base = { name: 'Tutor', instructions: 'Teach.', tools: ['search_notes'], limits: { maxSteps: 10 } }

describe('validateAgentDefinition', () => {
  it('accepts a minimal def with defaults', () => {
    const r = validateAgentDefinition({ ...base, output: 'answer' })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.def).toMatchObject({ version: 1, source: 'user', icon: 'Bot', description: '', scope: 'optional', runs: ['chat', 'background'] })
  })
  it('requires a name', () => {
    const r = validateAgentDefinition({ ...base, name: '', output: 'answer' })
    expect(r).toEqual({ ok: false, errors: ['Name is required.'] })
  })
  it('rejects maxSteps 0', () => {
    expect(validateAgentDefinition({ ...base, limits: { maxSteps: 0 }, output: 'answer' }).ok).toBe(false)
  })
  it('rejects files output', () => {
    const r = validateAgentDefinition({ ...base, output: 'files' })
    expect(r).toEqual({ ok: false, errors: ["Changes and files outputs aren't available yet."] })
  })
  it('keeps unknown tool names', () => {
    const r = validateAgentDefinition({ ...base, tools: ['search_notes', 'plugin:x.lookup'], output: 'answer' })
    expect(r.ok && r.def.tools).toEqual(['search_notes', 'plugin:x.lookup'])
  })
  it('forces source user', () => {
    const r = validateAgentDefinition({ ...base, output: 'answer', source: 'builtin' })
    expect(r.ok && r.def.source).toBe('user')
  })
})

describe('outputs', () => {
  const b = { name: 'n', instructions: 'x', limits: { maxSteps: 5 } }
  it('reads a legacy answer agent with save_file as outputs [jnana.file], tools unchanged', () => {
    const r = validateAgentDefinition({ ...b, name: 'C++', tools: ['open_app', 'save_file'], output: 'answer' })
    expect(r.ok && r.def.outputs).toEqual(['jnana.file'])
    expect(r.ok && r.def.tools).toEqual(['open_app', 'save_file'])
  })
  it('never gives a legacy notes agent a tool it did not have', () => {
    const r = validateAgentDefinition({ ...b, tools: ['search_notes'], output: 'notes' })
    expect(r.ok && r.def.outputs).toEqual([])
    expect(r.ok && r.def.tools).toEqual(['search_notes'])
    expect(r.ok && agentFingerprint(r.def)).toBe(JSON.stringify([['search_notes'], 5, null, null, null]))
  })
  it('reads legacy output notes with create_note as jnana.note, tools unchanged', () => {
    const r = validateAgentDefinition({ ...b, tools: ['create_note'], output: 'notes' })
    expect(r.ok && r.def.outputs).toEqual(['jnana.note'])
    expect(r.ok && r.def.tools).toEqual(['create_note'])
  })
  it('outputs win over tools: an output tool not in outputs is removed, a listed output adds its tool', () => {
    const r = validateAgentDefinition({ ...b, tools: ['create_note', 'search_notes'], outputs: ['jnana.file'] })
    expect(r.ok && r.def.tools).toEqual(['search_notes', 'save_file'])
  })
  it('keeps unknown output ids without adding tools', () => {
    const r = validateAgentDefinition({ ...b, tools: [], outputs: ['jnana.quiz'] })
    expect(r.ok && r.def.outputs).toEqual(['jnana.quiz'])
    expect(r.ok && r.def.tools).toEqual([])
  })
  it('rejects outputs that are not a list of strings', () => {
    expect(validateAgentDefinition({ ...b, tools: [], outputs: 'notes' }).ok).toBe(false)
  })
  it('normalisation leaves the fingerprint of a consistent agent unchanged', () => {
    const r = validateAgentDefinition({ ...b, tools: ['search_notes', 'create_note'], output: 'notes' })
    expect(r.ok && agentFingerprint(r.def)).toBe(JSON.stringify([['create_note', 'search_notes'], 5, null, null, null]))
  })
  it('exports outputs, not output', () => {
    const r = validateAgentDefinition({ ...b, tools: [], output: 'notes' })
    const text = r.ok ? exportAgentFile(r.def) : ''
    expect(text).toContain('"outputs"')
    expect(text).not.toContain('"output"')
  })
})

describe('agent files', () => {
  it('reports invalid JSON', () => {
    expect(parseAgentFile('{oops')).toEqual({ ok: false, errors: ["This file isn't an agent definition (not valid JSON)."] })
  })
  it('an imported file never carries an id, so it always makes a new agent', () => {
    const text = JSON.stringify({ ...JSON.parse(exportAgentFile(KNOWLEDGE_BASE_CREATOR)), id: 'user:victim', source: 'builtin' })
    const r = parseAgentFile(text)
    expect(r.ok && r.def.id).toBe('')
    expect(r.ok && r.def.source).toBe('user')
  })
  it('round-trips a built-in', () => {
    const r = parseAgentFile(exportAgentFile(KNOWLEDGE_BASE_CREATOR))
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.def.tools).toEqual(KNOWLEDGE_BASE_CREATOR.tools)
      expect(r.def.limits).toEqual(KNOWLEDGE_BASE_CREATOR.limits)
    }
    expect(exportAgentFile(KNOWLEDGE_BASE_CREATOR)).not.toContain('"id"')
  })
})

describe('agentFingerprint', () => {
  const d = { ...KNOWLEDGE_BASE_CREATOR }
  it('ignores tool order', () => {
    expect(agentFingerprint({ ...d, tools: [...d.tools].reverse() })).toBe(agentFingerprint(d))
  })
  it('changes with maxSteps', () => {
    expect(agentFingerprint({ ...d, limits: { ...d.limits, maxSteps: 3 } })).not.toBe(agentFingerprint(d))
  })
  it('changes with maxReads', () => {
    expect(agentFingerprint({ ...d, limits: { ...d.limits, maxReads: 99 } })).not.toBe(agentFingerprint(d))
  })
})

describe('catalogue', () => {
  it('flags writes and availability', () => {
    const by = Object.fromEntries(agentToolCatalogue().map((t) => [t.key, t]))
    expect(by.create_note).toMatchObject({ writes: true, available: true })
    expect(by.append_to_note).toMatchObject({ writes: true, available: false })
    expect(by.web_search).toMatchObject({ writes: false, available: true })
    expect(by.read_page).toBeDefined()
  })
})

describe('web limits', () => {
  it('rejects maxSearches 0', () => {
    const r = validateAgentDefinition({ ...base, limits: { maxSteps: 10, maxSearches: 0 }, output: 'answer' })
    expect(r).toEqual({ ok: false, errors: ['Max web searches must be a whole number from 1 to 50.'] })
  })
  it('round-trips 15/25', () => {
    const r = validateAgentDefinition({ ...base, limits: { maxSteps: 10, maxSearches: 15, maxReads: 25 }, output: 'answer' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const back = parseAgentFile(exportAgentFile(r.def))
    expect(back.ok && back.def.limits).toEqual({ maxSteps: 10, maxSearches: 15, maxReads: 25 })
  })
})

describe('maxAgentStarts', () => {
  it('rejects 0 and 11, keeps 5', () => {
    for (const n of [0, 11]) {
      expect(validateAgentDefinition({ ...base, limits: { maxSteps: 10, maxAgentStarts: n }, output: 'answer' })).toEqual({
        ok: false, errors: ['Max agents started must be a whole number from 1 to 10.'],
      })
    }
    const r = validateAgentDefinition({ ...base, limits: { maxSteps: 10, maxAgentStarts: 5 }, output: 'answer' })
    expect(r.ok && r.def.limits.maxAgentStarts).toBe(5)
  })
  it('changes the fingerprint, and leaves it as before when unset', () => {
    const d = KNOWLEDGE_BASE_CREATOR
    expect(agentFingerprint({ ...d, limits: { ...d.limits, maxAgentStarts: 2 } })).not.toBe(agentFingerprint(d))
    expect(agentFingerprint(d)).toBe(JSON.stringify([[...d.tools].sort(), 40, 12, 15, 25]))
  })
})

describe('maxFileMB', () => {
  it('rejects 0, 51 and 2.5, keeps 5', () => {
    for (const n of [0, 51, 2.5]) {
      expect(validateAgentDefinition({ ...base, limits: { maxSteps: 10, maxFileMB: n }, output: 'answer' })).toEqual({
        ok: false, errors: ['Max file size must be a whole number from 1 to 50 MB.'],
      })
    }
    const r = validateAgentDefinition({ ...base, limits: { maxSteps: 10, maxFileMB: 5 }, output: 'answer' })
    expect(r.ok && r.def.limits.maxFileMB).toBe(5)
  })
  it('changes the fingerprint, and leaves it as before when unset', () => {
    const d = KNOWLEDGE_BASE_CREATOR
    expect(agentFingerprint({ ...d, limits: { ...d.limits, maxFileMB: 2 } })).not.toBe(agentFingerprint(d))
    expect(agentFingerprint(d)).toBe(JSON.stringify([[...d.tools].sort(), 40, 12, 15, 25]))
    // a file size of 5 never fingerprints like 5 agent starts
    expect(agentFingerprint({ ...d, limits: { ...d.limits, maxFileMB: 5 } })).not.toBe(agentFingerprint({ ...d, limits: { ...d.limits, maxAgentStarts: 5 } }))
  })
})

describe('agentFingerprint and instructions', () => {
  const def = { ...KNOWLEDGE_BASE_CREATOR, tools: ['b', 'a'], limits: { maxSteps: 5 } }
  it("covers a plugin agent's instructions, so an update voids its grant", () => {
    const plug = { ...def, source: 'plugin:com.acme' as const }
    expect(agentFingerprint({ ...plug, instructions: 'new' })).not.toBe(agentFingerprint(plug))
  })
  it('is unchanged for a user agent', () => {
    expect(agentFingerprint({ ...def, source: 'user', instructions: 'new' })).toBe('[["a","b"],5,null,null,null]')
  })
})

describe('limit parts', () => {
  const v = (limits: Record<string, unknown>) => validateAgentDefinition({ ...base, limits, output: 'answer' })
  const d = () => {
    const r = validateAgentDefinition({ ...base, output: 'answer' })
    if (!r.ok) throw new Error('invalid')
    return r.def
  }
  it.each([
    ['maxSteps', 101, 'Max steps must be a whole number from 1 to 100.'],
    ['maxNotes', 51, 'Max notes must be a whole number from 1 to 50.'],
    ['maxSearches', 51, 'Max web searches must be a whole number from 1 to 50.'],
    ['maxReads', 101, 'Max page reads must be a whole number from 1 to 100.'],
    ['maxAgentStarts', 11, 'Max agents started must be a whole number from 1 to 10.'],
    ['maxFileMB', 51, 'Max file size must be a whole number from 1 to 50 MB.'],
  ])('keeps the error text of %s', (id, value, text) => {
    expect(v({ maxSteps: 10, [id]: value })).toEqual({ ok: false, errors: [text] })
  })
  it('keeps today\'s fingerprints', () => {
    expect(agentFingerprint(KNOWLEDGE_BASE_CREATOR)).toBe('[["create_note","read_note","read_page","search_notes","web_search"],40,12,15,25]')
    expect(agentFingerprint({ ...KNOWLEDGE_BASE_CREATOR, limits: { ...KNOWLEDGE_BASE_CREATOR.limits, maxAgentStarts: 4, maxFileMB: 9 } }))
      .toBe('[["create_note","read_note","read_page","search_notes","web_search"],40,12,15,25,4,{"maxFileMB":9}]')
  })
  it('keeps the integer limit of a plugin that is off, and drops anything else unknown', () => {
    const r = v({ maxSteps: 5, 'com.acme.calls': 7 })
    expect(r.ok && r.def.limits).toEqual({ maxSteps: 5, 'com.acme.calls': 7 })
    for (const limits of [{ 'com.acme.calls': 'x' }, { 'com.acme.calls': 1.5 }, { bogus: 3 }]) {
      const bad = v({ maxSteps: 5, ...limits })
      expect(bad.ok && bad.def.limits).toEqual({ maxSteps: 5 })
    }
  })
  it('checks a registered plugin limit against its range', () => {
    const off = registerLimit({ id: 'com.acme.calls', label: 'Calls', min: 1, max: 5, default: 2, format: (n) => `${n} calls` })
    expect(v({ maxSteps: 5, 'com.acme.calls': 7 })).toEqual({ ok: false, errors: ['Calls must be a whole number from 1 to 5.'] })
    off()
  })
  it('puts plugin limits and automatic starts in the fingerprint, sorted', () => {
    const def = d()
    const fp = (extra: Record<string, number>) => agentFingerprint({ ...def, limits: { ...def.limits, ...extra } })
    expect(fp({ 'com.acme.calls': 7 })).not.toBe(agentFingerprint(def))
    expect(fp({ maxAutoStarts: 2 })).not.toBe(agentFingerprint(def))
    expect(fp({ 'b.x': 1, 'a.x': 2 })).toBe(fp({ 'a.x': 2, 'b.x': 1 }))
    expect(fp({ 'com.acme.calls': 7 }).endsWith('{"limits":[["com.acme.calls",7]]}]')).toBe(true)
  })
})
