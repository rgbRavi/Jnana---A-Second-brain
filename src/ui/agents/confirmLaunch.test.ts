// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'

const showConfirmDialog = vi.fn().mockResolvedValue(true)
vi.mock('../../lib/dialog', () => ({ showConfirmDialog: (...a: unknown[]) => showConfirmDialog(...a) }))

import { confirmAgentLaunch } from './confirmLaunch'
import { KNOWLEDGE_BASE_CREATOR } from '../../core/ai/agent/agents'
import { registerTool } from '../../core/ai/agent/toolRegistry'
import { registerLimit } from '../../core/ai/agent/limits'

const msg = () => showConfirmDialog.mock.calls[showConfirmDialog.mock.calls.length - 1][0].message as string

describe('confirmAgentLaunch', () => {
  it('lists web budgets for the KB agent', async () => {
    await confirmAgentLaunch(KNOWLEDGE_BASE_CREATOR)
    expect(msg()).toContain('Up to 40 steps, 12 notes, 15 web searches and 25 page reads — roughly')
  })
  it('keeps the short text without web tools', async () => {
    await confirmAgentLaunch({ ...KNOWLEDGE_BASE_CREATOR, tools: ['search_notes'] })
    expect(msg()).toContain('Up to 40 steps and 12 notes — roughly')
  })
  it("doesn't promise review for plugin tools, and says an agent is a plugin's", async () => {
    const off = registerTool({ id: 'com.p.t', label: 'T', summary: '', source: 'P', make: () => null })
    await confirmAgentLaunch({ ...KNOWLEDGE_BASE_CREATOR, source: 'plugin:com.p', tools: ['com.p.t'] })
    expect(msg()).toContain('plugin tools can change things without review. This agent comes from a plugin.')
    expect(msg()).not.toContain('until you approve')
    off()
  })
  it('falls back to defaults', async () => {
    await confirmAgentLaunch({ ...KNOWLEDGE_BASE_CREATOR, limits: { maxSteps: 10 } })
    expect(msg()).toContain('Up to 10 steps, 5 web searches and 10 page reads — roughly')
  })
  it('appends the plugin limits of its tools', async () => {
    const off = registerLimit({ id: 'com.p.calls', label: 'Calls', min: 1, max: 5, default: 2, format: (n) => `${n} calls` })
    const tool = registerTool({ id: 'com.p.l', label: 'L', summary: '', source: 'P', limits: ['com.p.calls'], make: () => null })
    await confirmAgentLaunch({ ...KNOWLEDGE_BASE_CREATOR, tools: ['com.p.l'], limits: { maxSteps: 10, 'com.p.calls': 4 } })
    expect(msg()).toContain('Up to 10 steps and 4 calls — roughly')
    tool()
    off()
  })
})

describe('confirmAgentLaunch: context', () => {
  it('names what it also sends, and says nothing without context', async () => {
    await confirmAgentLaunch(KNOWLEDGE_BASE_CREATOR)
    const plain = msg()
    expect(plain).not.toContain('It also sends')
    await confirmAgentLaunch({ ...KNOWLEDGE_BASE_CREATOR, context: ['jnana.openNote', 'jnana.today'] })
    expect(msg()).toContain('It also sends: The note you last had open, Today.')
    expect(msg().replace(' It also sends: The note you last had open, Today.', '')).toBe(plain)
  })
})
