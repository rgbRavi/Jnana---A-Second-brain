// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project
import { describe, it, expect } from 'vitest'
import { shouldRefresh, selectRules, refreshState, type InjectionMark, DEFAULT_ADVANCED_AI, type AdvancedAiSettings } from './ruleEngine'
import type { AiRule } from '../../types'

const cfg = (o: Partial<AdvancedAiSettings> = {}): AdvancedAiSettings => ({ ...DEFAULT_ADVANCED_AI, ...o })
const rule = (id: string, critical = false): AiRule => ({ id, vaultId: 'v', name: id, text: id, critical, createdAt: 0 })
const state = (turnIndex: number, approxTokens = 0, lastInjectedTurn = 0) => ({ turnIndex, approxTokens, lastInjectedTurn })

describe('shouldRefresh', () => {
  it('off never refreshes', () => {
    expect(shouldRefresh(state(99, 99999, 0), cfg({ refreshStrategy: 'off' }))).toBe(false)
  })
  it('always-tail refreshes every turn', () => {
    expect(shouldRefresh(state(1, 0, 1), cfg({ refreshStrategy: 'always-tail' }))).toBe(true)
  })
  it('counters fires when N turns elapsed since last injection', () => {
    const c = cfg({ refreshStrategy: 'counters', everyNTurns: 4, tokenThreshold: 100000 })
    expect(shouldRefresh(state(4, 0, 0), c)).toBe(true)
    expect(shouldRefresh(state(3, 0, 0), c)).toBe(false)
  })
  it('counters fires when token threshold crossed', () => {
    const c = cfg({ refreshStrategy: 'counters', everyNTurns: 999, tokenThreshold: 3000 })
    expect(shouldRefresh(state(1, 3000, 0), c)).toBe(true)
    expect(shouldRefresh(state(1, 2999, 0), c)).toBe(false)
  })
  it('phase-2 strategies fall back to counters', () => {
    const c = cfg({ refreshStrategy: 'counters-drift', everyNTurns: 2, tokenThreshold: 999999 })
    expect(shouldRefresh(state(2, 0, 0), c)).toBe(true)
  })
})

describe('selectRules', () => {
  const all = [rule('a', true), rule('b'), rule('c')]
  it('all-enabled returns everything', () => {
    expect(selectRules(all, cfg({ selection: 'all-enabled' })).length).toBe(3)
  })
  it('rag-topK falls back to all in phase 1 but always keeps critical', () => {
    const out = selectRules(all, cfg({ selection: 'rag-topK', ragTopK: 1 }))
    expect(out.some((r) => r.id === 'a')).toBe(true)
  })
})

describe('web settings', () => {
  it('defaults web answers to checked citations', () => {
    expect(DEFAULT_ADVANCED_AI.webCitations).toBe('checked')
  })
})

describe('refreshState', () => {
  const c = cfg({ refreshStrategy: 'counters', everyNTurns: 4, tokenThreshold: 1e9 })
  it('refreshes exactly at turns 4, 8, 12', () => {
    let mark: InjectionMark | undefined
    const fired: number[] = []
    for (let t = 1; t <= 12; t++) {
      if (shouldRefresh(refreshState(mark, 'c1', t, t * 10), c)) {
        fired.push(t)
        mark = { convId: 'c1', turn: t, tokens: t * 10 }
      }
    }
    expect(fired).toEqual([4, 8, 12])
  })
  it('a different conversation ignores the mark', () => {
    const mark = { convId: 'a', turn: 8, tokens: 500 }
    expect(refreshState(mark, 'b', 3, 600)).toEqual({ turnIndex: 3, approxTokens: 600, lastInjectedTurn: 0 })
  })
  it('measures tokens since the mark', () => {
    const mark = { convId: 'a', turn: 4, tokens: 2000 }
    expect(refreshState(mark, 'a', 5, 2500)).toEqual({ turnIndex: 5, approxTokens: 500, lastInjectedTurn: 4 })
    expect(refreshState(mark, 'a', 5, 100).approxTokens).toBe(0)
  })
})

describe('refreshState stale mark', () => {
  it('ignores a mark from the future (history was truncated by edit/retry)', () => {
    expect(refreshState({ convId: 'c', turn: 8, tokens: 100 }, 'c', 5, 400).lastInjectedTurn).toBe(0)
  })
})
