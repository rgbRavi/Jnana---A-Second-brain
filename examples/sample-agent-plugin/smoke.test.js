// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Smoke test for the agent sample: drives `init(ctx)` and its two tools with a stub
// host. What the host checks is covered by src/core/plugins/agentParts.test.ts.

import { describe, it, expect, vi } from 'vitest'
import manifest from './manifest.json'
import plugin from './src/index.js'

/** `old`: a `ctx.ai` with only the methods of the first version that had one. */
function register({ old = false } = {}) {
  const tools = new Map()
  const outputs = []
  const agents = []
  const limits = []
  const contexts = []
  const triggers = []
  const sections = []
  const commands = []
  const order = []
  const fireTrigger = vi.fn()
  const added = (kind, list) => (part) => (order.push(kind), list.push(part))
  plugin.init({
    pluginId: plugin.id,
    ui: { registerCommand: (c) => commands.push(c) },
    ai: {
      registerTool: (t) => (order.push('tool'), tools.set(t.id, t)),
      registerPermission: () => order.push('permission'),
      registerOutput: added('output', outputs),
      registerAgent: added('agent', agents),
      ...(!old && {
        registerLimit: added('limit', limits),
        registerContext: added('context', contexts),
        registerTrigger: added('trigger', triggers),
        registerEditorSection: added('section', sections),
        fireTrigger,
      }),
    },
  })
  return { tools, outputs, agents, limits, contexts, triggers, sections, commands, order, fireTrigger }
}

const NOTES = [
  { id: 'a', title: 'Cell biology', content: 'cells divide by mitosis' },
  { id: 'b', title: 'Mitosis', content: 'four phases' },
  { id: 'c', title: 'Poetry', content: '' },
]

function agentRun(notes = NOTES) {
  return {
    vaultId: 'v',
    signal: new AbortController().signal,
    notes: {
      getAll: async () => notes,
      getById: async (id) => notes.find((n) => n.id === id),
      search: async (query) =>
        notes.filter((n) => `${n.title} ${n.content}`.toLowerCase().includes(query.toLowerCase())),
    },
    emit: vi.fn(async (_outputId, draft) => ({ title: draft.title })),
    settings: {},
    budget: { take: vi.fn(async () => true) },
  }
}

describe('sample agent plugin', () => {
  it('matches its manifest and registers tools, then outputs, then its agent', () => {
    const { tools, outputs, agents, order } = register()

    expect(plugin.id).toBe(manifest.id)
    expect(manifest.permissions).toEqual(['ai', 'notes'])
    expect(order).toEqual(['limit', 'tool', 'tool', 'output', 'context', 'trigger', 'section', 'agent'])
    expect([...tools.keys()]).toEqual(['vault_stats', 'make_digest'])
    expect(outputs[0]).toMatchObject({ id: 'digest', tool: 'make_digest', storage: { note: null } })
    expect(agents[0]).toMatchObject({
      id: 'digest-writer',
      name: 'Digest writer',
      tools: ['search_notes', 'vault_stats', 'make_digest'],
      outputs: ['digest'],
      context: ['recent-titles'],
    })
    expect(agents[0].triggers).toBeUndefined()
  })

  it('limits vault statistics lookups', async () => {
    const { tools, limits } = register()
    expect(limits).toMatchObject([{ id: 'lookups', min: 1, max: 20, default: 5 }])
    expect(tools.get('vault_stats').limits).toEqual(['lookups'])

    const run = agentRun()
    run.budget.take.mockResolvedValue(false)
    expect(await tools.get('vault_stats').run({}, run)).toBe('Lookup limit reached.')
    expect(run.budget.take).toHaveBeenCalledWith('lookups')
  })

  it('reads the 10 newest titles first', async () => {
    const [context] = register().contexts
    const notes = Array.from({ length: 12 }, (_, i) => ({ id: `${i}`, title: `Note ${i}`, content: '', updatedAt: i }))

    const text = await context.collect(agentRun(notes))

    expect(context.id).toBe('recent-titles')
    expect(text.split('\n')).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((i) => `- Note ${i}`))
    expect(await context.collect({ ...agentRun(), notes: undefined })).toBe('')
  })

  it('follows the Digest length setting', async () => {
    const { tools, sections } = register()
    expect(sections).toMatchObject([
      { title: 'Digest', fields: [{ key: 'length', type: 'select', options: [{ label: 'Short' }, { label: 'Long' }] }] },
    ])
    const notes = Array.from({ length: 7 }, (_, i) => ({ id: `${i}`, title: `Cell ${i}`, content: '' }))
    const linksFor = async (length) => {
      const run = { ...agentRun(notes), settings: { length } }
      await tools.get('make_digest').run({ topic: 'cell' }, run)
      return run.emit.mock.calls[0][1].content.split('\n').length
    }
    expect(await linksFor('short')).toBe(5)
    expect(await linksFor('long')).toBe(7)
  })

  it('starts digest agents from the palette', () => {
    const { triggers, commands, fireTrigger } = register()
    expect(triggers).toMatchObject([{ id: 'digest-asked', label: 'You ask for a digest' }])
    expect(commands).toMatchObject([{ label: 'Start digest agents' }])

    commands[0].run()

    expect(fireTrigger).toHaveBeenCalledWith('digest-asked')
  })

  it('still works on a ctx.ai without the newer methods', async () => {
    const { tools, agents, commands, order } = register({ old: true })

    expect(order).toEqual(['tool', 'tool', 'output', 'agent'])
    expect(tools.get('vault_stats').limits).toEqual([])
    expect(agents[0].context).toEqual([])
    expect(commands).toEqual([])
    const { budget: _b, settings: _s, ...run } = agentRun()
    expect(await tools.get('vault_stats').run({}, run)).toBe('3 notes, 6 words.')
    expect(await tools.get('make_digest').run({ topic: 'mitosis' }, run)).toBe('Created "Digest: mitosis" for review.')
  })

  it('counts notes and words', async () => {
    const { tools } = register()
    expect(await tools.get('vault_stats').run({}, agentRun())).toBe('3 notes, 6 words.')
  })

  it('stages a digest linking the matching notes', async () => {
    const { tools } = register()
    const run = agentRun()

    const result = await tools.get('make_digest').run({ topic: 'mitosis' }, run)

    expect(run.emit).toHaveBeenCalledWith('digest', {
      title: 'Digest: mitosis',
      content: '- [[Cell biology]]\n- [[Mitosis]]',
    })
    expect(result).toBe('Created "Digest: mitosis" for review.')
  })

  it('stages nothing when no note matches', async () => {
    const { tools } = register()
    const run = agentRun()

    expect(await tools.get('make_digest').run({ topic: 'geology' }, run)).toBe('No notes match "geology".')
    expect(run.emit).not.toHaveBeenCalled()
  })

  it('does nothing on a Jnana without ctx.ai', () => {
    expect(() => plugin.init({ pluginId: plugin.id })).not.toThrow()
  })
})
