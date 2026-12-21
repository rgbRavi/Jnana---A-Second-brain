// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import type { AiConfig } from '../../../types'
import { NATIVE_TOOLS } from './tools'
import { createWebToolState } from './webTools'
import { BUILTIN_TOOLS } from './builtinTools'
import { agentToolCatalogue, buildTools, findTool, listTools, modelSafeName, registerTool, toolKey } from './toolRegistry'

vi.mock('../../agentRuns', () => ({ createStagedNote: vi.fn() }))

const config = { enabled: true } as AiConfig
const target = () => ({ folderId: 'f', maxNotes: 5, written: () => 0, onCreated: vi.fn() })

describe('toolRegistry', () => {
  it('rejects an explicit tool name the model API would refuse', () => {
    expect(() => registerTool({ id: 'p.bad', name: 'has space', label: 'B', summary: 's', source: 'P', make: () => null })).toThrow('Invalid tool name: has space')
  })
  it('lists Jnana tools under their existing names, in order', () => {
    expect(listTools().map((t) => t.name)).toEqual(['search_notes','read_note','recent_notes','graph_neighbors','create_note','append_to_note','set_note_tags','link_notes','web_search','read_page'])
  })
  it('chat mode builds exactly the native tools in native order', () => {
    expect(buildTools('all', { mode: 'chat', config }).map((t) => t.def.name)).toEqual(NATIVE_TOOLS.map((t) => t.def.name))
    expect(buildTools(['create_note'], { mode: 'chat', config })[0]).toBe(NATIVE_TOOLS.find((t) => t.def.name === 'create_note'))
  })
  it('agent mode drops chat-only write tools and stages create_note', () => {
    const names = buildTools('all', { mode: 'agent', config, staged: target() }).map((t) => t.def.name)
    expect(names).toEqual(['search_notes','read_note','recent_notes','graph_neighbors','create_note'])
    expect(buildTools(['create_note'], { mode: 'agent', config, staged: target() })[0].def.description).toMatch(/review folder/)
  })
  it('web tools only with env.web', () => {
    expect(buildTools(['web_search','read_page'], { mode: 'agent', config }).length).toBe(0)
    const env = { mode: 'agent' as const, config, web: { state: createWebToolState([], 1), budgetTokens: 1000 } }
    expect(buildTools(['web_search','read_page'], env).map((t) => t.def.name)).toEqual(['web_search','read_page'])
  })
  it('skips unknown keys', () => {
    expect(buildTools(['nope','search_notes'], { mode: 'chat', config }).map((t) => t.def.name)).toEqual(['search_notes'])
  })
  it('finds by name or id', () => {
    expect(findTool('search_notes')?.id).toBe('jnana.search_notes')
    expect(findTool('jnana.search_notes')?.name).toBe('search_notes')
  })
  it('derives safe, unique model names for other tools', () => {
    const off = registerTool({ id: 'jnana.quiz.create_quiz', label: 'Q', summary: 's', source: 'Quiz', make: () => null })
    expect(findTool('jnana.quiz.create_quiz')?.name).toBe('jnana_quiz_create_quiz')
    off()
    expect(findTool('jnana.quiz.create_quiz')).toBeUndefined()
    expect(modelSafeName('a.b', new Set(['a_b']))).toBe('a_b_2')
    expect(modelSafeName('x'.repeat(80), new Set())).toHaveLength(64)
    expect(modelSafeName('p.t', new Set())).toMatch(/^[a-zA-Z0-9_-]{1,64}$/)
  })
  it('rejects a duplicate id', () => {
    expect(() => registerTool({ ...BUILTIN_TOOLS[0] })).toThrow()
  })
  it('toolKey: Jnana tools by name, others by id', () => {
    const off = registerTool({ id: 'p.thing', label: 'T', summary: 's', source: 'P', make: () => null })
    expect(toolKey(findTool('p.thing')!)).toBe('p.thing')
    expect(toolKey(findTool('search_notes')!)).toBe('search_notes')
    off()
  })
  it('catalogue: core, writes and availability', () => {
    const by = Object.fromEntries(agentToolCatalogue().map((t) => [t.key, t]))
    expect(by.search_notes).toMatchObject({ core: true, available: true, label: 'Search notes' })
    expect(by.read_page.core).toBe(true)
    expect(by.recent_notes.core).toBe(false)
    expect(by.append_to_note).toMatchObject({ writes: true, available: false })
  })
})
