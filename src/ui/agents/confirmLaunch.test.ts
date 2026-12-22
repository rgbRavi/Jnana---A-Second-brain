// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'

const showConfirmDialog = vi.fn().mockResolvedValue(true)
vi.mock('../../lib/dialog', () => ({ showConfirmDialog: (...a: unknown[]) => showConfirmDialog(...a) }))

import { confirmAgentLaunch } from './confirmLaunch'
import { KNOWLEDGE_BASE_CREATOR } from '../../core/ai/agent/agents'
import { registerTool } from '../../core/ai/agent/toolRegistry'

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
})
