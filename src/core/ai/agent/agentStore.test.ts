// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
import { invoke } from '@tauri-apps/api/core'
import { loadAgents, getAgents, saveUserAgent, duplicateAgent, isGranted, setGranted, deleteUserAgent, registerPluginAgent, subscribeAgents } from './agentStore'
import { KNOWLEDGE_BASE_CREATOR, agentById, type AgentDefinition } from './agents'
import { registerLimit } from './limits'

const mock = vi.mocked(invoke)
let grants: any[] = []
let rows: { id: string; definition: string; createdAt: number; updatedAt: number }[] = []

const mk = (name: string): AgentDefinition => ({
  id: '', version: 1, source: 'user', name, icon: 'Bot', description: '', instructions: 'x',
  tools: ['search_notes', 'read_note'], scope: 'optional', outputs: [], runs: ['chat', 'background'], limits: { maxSteps: 10 },
})

beforeEach(async () => {
  grants = []
  rows = []
  mock.mockReset()
  mock.mockImplementation((async (cmd: string, args: any) => {
    switch (cmd) {
      case 'list_agents': return rows
      case 'list_agent_permissions': return grants
      case 'save_agent': rows = rows.filter((r) => r.id !== args.agent.id).concat(args.agent); return null
      case 'delete_agent': rows = rows.filter((r) => r.id !== args.id); grants = grants.filter((g) => g.agentId !== args.id); return null
      case 'set_agent_permissions': grants = grants.filter((g) => g.agentId !== args.agentId || g.permissionId !== args.permissionId).concat(args.rows.map((r: any) => ({ ...r, agentId: args.agentId, permissionId: args.permissionId }))); return null
    }
    return null
  }) as any)
  await loadAgents()
})

describe('agent store', () => {
  it('lists built-ins before user agents sorted by name', async () => {
    await saveUserAgent(mk('Zed'))
    await saveUserAgent(mk('Alpha'))
    expect(getAgents().map((a) => a.name)).toEqual(['Knowledge base creator', 'Knowledge rectifier', 'Alpha', 'Zed'])
    expect(agentById(getAgents()[2].id)?.name).toBe('Alpha')
  })
  it('keeps context, triggers and extras through save and load', async () => {
    const more = { context: ['jnana.today'], triggers: ['gone.when'], extras: { 'com.acme': { a: 1 } } }
    const a = await saveUserAgent({ ...mk('C'), ...more })
    await loadAgents()
    expect(agentById(a.id)).toMatchObject(more)
  })
  it('rejects built-in ids', async () => {
    await expect(saveUserAgent({ ...mk('x'), id: KNOWLEDGE_BASE_CREATOR.id })).rejects.toThrow()
  })
  it('skips invalid rows on load', async () => {
    rows = [{ id: 'user:bad', definition: '{"name":""}', createdAt: 1, updatedAt: 1 }]
    await loadAgents()
    expect(getAgents()).toHaveLength(2)
  })
  it('grant is void after editing tools', async () => {
    const a = await saveUserAgent(mk('G'))
    await setGranted(a, true)
    expect(isGranted(a)).toBe(true)
    const edited = await saveUserAgent({ ...a, tools: ['search_notes'] })
    expect(isGranted(edited)).toBe(false)
    expect(grants).toHaveLength(0)
    const back = await saveUserAgent({ ...edited, tools: a.tools })
    expect(isGranted(back)).toBe(false) // changing back must not revive the old grant
  })
  it('duplicates a built-in as a user agent', async () => {
    const d = await duplicateAgent(KNOWLEDGE_BASE_CREATOR.id)
    expect(d.id.startsWith('user:')).toBe(true)
    expect(d.name).toBe('Knowledge base creator (copy)')
    expect(d.source).toBe('user')
  })
  it('duplicates the Knowledge rectifier with its tools and change output', async () => {
    const d = await duplicateAgent('builtin:knowledge-rectifier')
    expect(d).toMatchObject({ name: 'Knowledge rectifier (copy)', source: 'user', outputs: ['jnana.change'], tools: agentById('builtin:knowledge-rectifier')!.tools })
  })
  const plug = (): AgentDefinition => ({ ...mk('Aaa'), id: 'com.acme.writer', source: 'plugin:com.acme' })
  it('lists plugin agents after user agents, tells subscribers, and keeps them over a reload', async () => {
    await saveUserAgent(mk('Zed'))
    const told = vi.fn()
    const unsubscribe = subscribeAgents(told)
    const off = registerPluginAgent(plug())
    expect(told).toHaveBeenCalledTimes(1)
    await loadAgents()
    expect(getAgents().map((a) => a.name)).toEqual(['Knowledge base creator', 'Knowledge rectifier', 'Zed', 'Aaa'])
    told.mockClear()
    off()
    expect(told).toHaveBeenCalledTimes(1)
    expect(getAgents().map((a) => a.name)).toEqual(['Knowledge base creator', 'Knowledge rectifier', 'Zed'])
    unsubscribe()
  })
  it("can't save over a plugin agent, but can duplicate it", async () => {
    const off = registerPluginAgent(plug())
    await expect(saveUserAgent(plug())).rejects.toThrow("Plugin agents can't be edited. Duplicate it first.")
    const d = await duplicateAgent('com.acme.writer')
    expect(d.id.startsWith('user:')).toBe(true)
    expect(d.source).toBe('user')
    off()
  })
  it('deletes', async () => {
    const a = await saveUserAgent(mk('D'))
    await deleteUserAgent(a.id)
    expect(getAgents().find((x) => x.id === a.id)).toBeUndefined()
  })
})

describe('a saved limit outside a plugin\'s narrowed range', () => {
  it('is clamped on load instead of failing the agent', async () => {
    const off = registerLimit({ id: 'com.acme.calls', label: 'Calls', min: 1, max: 5, default: 2, format: (n) => `${n} calls` })
    rows = [{ id: 'user:c', definition: JSON.stringify({ ...mk('C'), limits: { maxSteps: 10, 'com.acme.calls': 9 } }), createdAt: 1, updatedAt: 1 }]
    await loadAgents()
    expect(agentById('user:c')?.limits).toEqual({ maxSteps: 10, 'com.acme.calls': 5 })
    off()
  })
})
