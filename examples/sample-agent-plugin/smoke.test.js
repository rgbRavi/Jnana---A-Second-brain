// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Smoke test for the agent sample: drives `init(ctx)` and its two tools with a stub
// host. What the host checks is covered by src/core/plugins/agentParts.test.ts.

import { describe, it, expect, vi } from 'vitest'
import manifest from './manifest.json'
import plugin from './src/index.js'

function register() {
  const tools = new Map()
  const outputs = []
  const agents = []
  const order = []
  plugin.init({
    pluginId: plugin.id,
    ai: {
      registerTool: (t) => (order.push('tool'), tools.set(t.id, t)),
      registerPermission: () => order.push('permission'),
      registerOutput: (o) => (order.push('output'), outputs.push(o)),
      registerAgent: (a) => (order.push('agent'), agents.push(a)),
    },
  })
  return { tools, outputs, agents, order }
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
  }
}

describe('sample agent plugin', () => {
  it('matches its manifest and registers tools, then outputs, then its agent', () => {
    const { tools, outputs, agents, order } = register()

    expect(plugin.id).toBe(manifest.id)
    expect(manifest.permissions).toEqual(['ai', 'notes'])
    expect(order).toEqual(['tool', 'tool', 'output', 'agent'])
    expect([...tools.keys()]).toEqual(['vault_stats', 'make_digest'])
    expect(outputs[0]).toMatchObject({ id: 'digest', tool: 'make_digest', storage: { note: null } })
    expect(agents[0]).toMatchObject({
      id: 'digest-writer',
      name: 'Digest writer',
      tools: ['search_notes', 'vault_stats', 'make_digest'],
      outputs: ['digest'],
    })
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
