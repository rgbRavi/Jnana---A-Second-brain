// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { makeStartAgentTool } from './startAgentTool'
import './builtinContext'
import { agentFingerprint } from './agentDefinition'
import type { AgentDefinition } from './agents'
import type { AiConfig } from '../../../types'

const def = (id: string, name: string, tools = ['search_notes']): AgentDefinition => ({
  id, version: 1, source: 'user', name, icon: 'Bot', description: '', instructions: 'x', tools,
  scope: 'none', outputs: [], runs: ['chat'], limits: { maxSteps: 5 },
})
const mkCtx = () => ({ config: {} as AiConfig, notes: [], proposals: [], stage: vi.fn() })

describe('start_agent tool', () => {
  it('starts a granted agent without staging', async () => {
    const launch = vi.fn().mockResolvedValue(undefined)
    const ctx = mkCtx()
    const t = makeStartAgentTool({ agents: [def('a1', 'Scout')], isGranted: () => true, launch })
    const out = await t.run({ agent: 'scout', prompt: 'go' }, ctx)
    expect(launch).toHaveBeenCalledWith('a1', 'go')
    expect(ctx.stage).not.toHaveBeenCalled()
    expect(out).toBe('Started Scout. Its progress shows in this chat.')
  })
  it('stages a card for an ungranted agent', async () => {
    const launch = vi.fn()
    const ctx = mkCtx()
    const t = makeStartAgentTool({ agents: [def('a1', 'Scout')], isGranted: () => false, launch })
    const out = await t.run({ agent: 'Scout', prompt: 'go' }, ctx)
    expect(launch).not.toHaveBeenCalled()
    expect(ctx.stage).toHaveBeenCalledWith(expect.objectContaining({ kind: 'agent', agentId: 'a1', prompt: 'go', summary: 'Start Scout: go' }))
    expect(out).toBe('Asked the user to confirm starting Scout.')
  })
  it('the card says what the agent also sends', async () => {
    const ctx = mkCtx()
    const t = makeStartAgentTool({ agents: [{ ...def('a1', 'Scout'), context: ['jnana.today'] }], isGranted: () => false, launch: vi.fn() })
    await t.run({ agent: 'Scout', prompt: 'go' }, ctx)
    expect(ctx.stage).toHaveBeenCalledWith(expect.objectContaining({ summary: 'Start Scout: go — It also sends: Today.' }))
  })
  it('lists allowed names for an unknown agent', async () => {
    const t = makeStartAgentTool({ agents: [def('a1', 'Scout'), def('a2', 'Other')], isGranted: () => true, launch: vi.fn() })
    expect(await t.run({ agent: 'nope', prompt: 'x' }, mkCtx())).toBe('Unknown agent. You may start: Scout, Other.')
  })
  it('stages again once a granted agent was edited (fingerprint mismatch)', async () => {
    const before = def('a1', 'Scout')
    const after = def('a1', 'Scout', ['search_notes', 'read_note'])
    const grants = new Map([['a1', agentFingerprint(before)]])
    const launch = vi.fn()
    const ctx = mkCtx()
    const t = makeStartAgentTool({ agents: [after], isGranted: (d) => grants.get(d.id) === agentFingerprint(d), launch })
    await t.run({ agent: 'Scout', prompt: 'go' }, ctx)
    expect(launch).not.toHaveBeenCalled()
    expect(ctx.stage).toHaveBeenCalled()
  })
})
