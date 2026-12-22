// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'

const complete = vi.fn()
vi.mock('../provider', () => ({ getChatProvider: () => ({ complete }) }))

import { draftAgent } from './draftAgent'
import { registerOutput } from './outputRegistry'
import type { AiConfig } from '../../../types'

const cfg = { enabled: true } as AiConfig

describe('draftAgent', () => {
  beforeEach(() => complete.mockReset())

  it('parses the first JSON block from a chatty reply', async () => {
    complete.mockResolvedValue(
      'Here you go:\n```json\n{"name":"Glossary builder","instructions":"Build a glossary.","tools":["search_notes"],"output":"notes","limits":{"maxSteps":20,"maxNotes":5}}\n```',
    )
    const r = await draftAgent('make a glossary', cfg)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.def.name).toBe('Glossary builder')
    expect(complete.mock.calls[0][1]).toMatchObject({ temperature: 0.2 })
    expect(complete.mock.calls[0][1].system).toContain('search_notes')
    expect(complete.mock.calls[0][1].system).not.toContain('append_to_note')
  })

  it('describes each output and leaves output tools to the outputs list', async () => {
    complete.mockResolvedValue('{"name":"Q","instructions":"x","tools":[],"limits":{"maxSteps":5}}')
    const off = registerOutput({ id: 'jnana.quiz', label: 'Quizzes', summary: 'Make quizzes for you to review', icon: 'GraduationCap', tool: 'create_quiz', storage: { note: 'quiz' } })
    const r = await draftAgent('quiz me on GATE past papers', cfg).finally(off)
    const system: string = complete.mock.calls[0][1].system
    expect(system).toMatch(/jnana\.quiz: Quizzes/)
    expect(system).not.toMatch(/otherwise leave outputs empty/)
    expect(system).not.toMatch(/^- create_note:/m)
    expect(system).toMatch(/web_search and read_page/)
    expect(system).toMatch(/never (say|claim)/i)
    // a reply that leaves outputs out still drafts (answer only)
    expect(r.ok && r.def.outputs).toEqual([])
  })

  it('drops context, triggers and extras the model wrote', async () => {
    complete.mockResolvedValue('{"name":"N","instructions":"x","tools":[],"limits":{"maxSteps":5,"maxAutoStarts":50,"com.p.calls":9},"context":["jnana.today"],"triggers":["t"],"extras":{"p":{"a":1}}}')
    const r = await draftAgent('x', cfg)
    expect(r.ok).toBe(true)
    if (r.ok) for (const k of ['context', 'triggers', 'extras']) expect(r.def).not.toHaveProperty(k)
    expect(r.ok && r.def.limits).toEqual({ maxSteps: 5 })
  })

  it('returns ok:false for a reply with no JSON', async () => {
    complete.mockResolvedValue('no idea')
    const r = await draftAgent('x', cfg)
    expect(r.ok).toBe(false)
  })

  it('returns ok:false for invalid JSON', async () => {
    complete.mockResolvedValue('{not json}')
    expect((await draftAgent('x', cfg)).ok).toBe(false)
  })

  it('revises the current agent: sends it along and asks to keep what was not asked to change', async () => {
    complete.mockResolvedValue('{"name":"KBC","instructions":"Build it. Cite sources.","tools":["search_notes"],"outputs":[],"limits":{"maxSteps":20}}')
    const current = { name: 'KBC', instructions: 'Build it.', tools: ['search_notes'], outputs: [], limits: { maxSteps: 20 } }
    const r = await draftAgent('also cite sources', cfg, current as never)
    expect(r.ok).toBe(true)
    const [prompt, opts] = complete.mock.calls[0]
    expect(prompt).toContain('"instructions":"Build it."')
    expect(prompt).toContain('also cite sources')
    expect(opts.system).toMatch(/keep everything/i)
    expect(opts.system).toContain('"outputs": string[]')
  })
})
