// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { resolveEffectiveRules, buildRulesSystem, buildStandingBlock, foldLegacyRules } from './aiRules'

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  cfg: { globalSystemPrompt: '' } as Record<string, unknown>,
  saveCfg: vi.fn(),
}))
vi.mock('./ipc', () => ({ invoke: (...a: unknown[]) => h.invoke(...a) }))
vi.mock('./ai/config', () => ({ loadAiConfig: async () => ({ ...h.cfg }), saveAiConfig: (c: Record<string, unknown>) => { h.cfg = c; return h.saveCfg(c) } }))
vi.mock('../lib/eventBus', () => ({ eventBus: { emit: vi.fn() } }))
vi.mock('../lib/toast', () => ({ toast: { info: vi.fn() } }))
import type { AiRule } from '../types'

const r = (id: string, over: Partial<AiRule> = {}): AiRule => ({
  id, vaultId: 'v', name: id, text: `do ${id}`, critical: false, createdAt: 0, ...over,
})

describe('resolveEffectiveRules', () => {
  it('unions session + project ids and dedups', () => {
    const all = [r('a'), r('b'), r('c')]
    const out = resolveEffectiveRules(['a', 'b'], ['b', 'c'], all)
    expect(out.map((x) => x.id).sort()).toEqual(['a', 'b', 'c'])
  })
  it('ignores ids with no matching rule', () => {
    expect(resolveEffectiveRules(['x'], [], [r('a')])).toEqual([])
  })
})

describe('buildRulesSystem', () => {
  it('returns empty string for no rules', () => {
    expect(buildRulesSystem([])).toBe('')
  })
  it('renders one bullet per rule text', () => {
    const s = buildRulesSystem([r('a', { text: 'be concise' }), r('b', { text: 'cite notes' })])
    expect(s).toContain('- be concise')
    expect(s).toContain('- cite notes')
  })
})

describe('buildStandingBlock', () => {
  it('is empty when both parts are empty', () => {
    expect(buildStandingBlock({})).toBe('')
    expect(buildStandingBlock({ userSystem: ' ', projectInstructions: '' })).toBe('')
  })
  it('joins trimmed parts', () => {
    const s = buildStandingBlock({ userSystem: ' A ', projectInstructions: 'B' })
    expect(s).toBe('Standing instructions — you MUST keep following these throughout the conversation:\n\nA\n\nB')
  })
})

describe('foldLegacyRules', () => {
  const rules = [
    r('seed', { text: 'Be concise; lead with the answer, then detail.' }),
    r('proj', { text: 'use SI units' }),
    r('free', { text: 'answer in French' }),
  ]
  let saved: Array<Record<string, unknown>>
  beforeEach(() => {
    localStorage.clear()
    saved = []
    h.cfg = { globalSystemPrompt: '' }
    h.saveCfg.mockReset()
    h.invoke.mockReset()
    h.invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'list_vaults') return [{ id: 'v' }]
      if (cmd === 'list_rules') return rules
      if (cmd === 'list_projects') return [{ id: 'p', instructions: (saved[saved.length - 1]?.instructions as string) ?? 'Existing.' }]
      if (cmd === 'list_project_rules') return ['proj']
      if (cmd === 'save_project') { saved.push(args.project as Record<string, unknown>); return }
    })
  })
  it('moves project rules to the project and unlinked custom rules to global, skipping seeds', async () => {
    expect(await foldLegacyRules()).toEqual({ moved: 2 })
    expect(saved[0].instructions).toBe('Existing.\n\nuse SI units')
    expect(h.cfg.globalSystemPrompt).toBe('Rules you added earlier:\n- answer in French')
    expect(h.invoke.mock.calls.some((c) => c[0] === 'delete_rule')).toBe(false)
  })
  it('is idempotent', async () => {
    await foldLegacyRules()
    expect(await foldLegacyRules()).toEqual({ moved: 0 })
    localStorage.clear()
    h.invoke.mockClear()
    expect((await foldLegacyRules()).moved).toBe(0)
    expect(saved).toHaveLength(1)
  })
  it('does not set the flag on failure and does not throw', async () => {
    h.invoke.mockRejectedValue(new Error('boom'))
    expect(await foldLegacyRules()).toEqual({ moved: 0 })
    expect(localStorage.getItem('jnana.rules.folded.v1')).toBeNull()
  })
})
