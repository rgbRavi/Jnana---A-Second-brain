// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Pure strategy layer for re-injecting the standing instructions. `shouldRefresh`
// decides WHEN to re-inject them near the conversation tail; `selectRules` decides WHICH rules.
// Phase-2 strategies (drift/violation/rag) are declared but fall back to the
// Phase-1 behaviour until built — each is one added branch here, no rework.
import type { AiRule } from '../../types'

export type RefreshStrategy = 'off' | 'always-tail' | 'counters' | 'counters-drift' | 'counters-violation'
export type SelectionStrategy = 'all-enabled' | 'rag-topK'
export type DriftMode = 'topic-shift' | 'rule-content'

export interface AdvancedAiSettings {
  refreshStrategy: RefreshStrategy
  everyNTurns: number
  tokenThreshold: number
  selection: SelectionStrategy
  ragTopK: number
  logMetrics: boolean
  driftMode: DriftMode
  driftThreshold: number
  violationEveryNTurns: number
  violationModel: string
  /** Tokens of note text Analyze / Ask / Quiz may send (see noteContext.ts). */
  noteContextTokens: number
  /** Most PDF pages chat sends as images in one message (vision models only; 0 = text only). */
  pdfPageImages: number
  /** Web answers: verify citations against fetched pages, or show sources only. */
  webCitations: 'checked' | 'sources'
  /** Background agent runs executing at once (0 = automatic: 1 on Ollama, 3 on API). */
  agentRunsAtOnce: number
}

export const DEFAULT_ADVANCED_AI: AdvancedAiSettings = {
  refreshStrategy: 'counters',
  everyNTurns: 4,
  tokenThreshold: 3000,
  selection: 'all-enabled',
  ragTopK: 5,
  logMetrics: true,
  driftMode: 'topic-shift',
  driftThreshold: 0.6,
  violationEveryNTurns: 3,
  violationModel: '',
  noteContextTokens: 32_000,
  pdfPageImages: 10,
  webCitations: 'checked',
  agentRunsAtOnce: 0,
}

export interface RefreshState {
  /** Number of user turns so far (1-based for the turn being sent). */
  turnIndex: number
  /** Cheap token estimate of the history being sent. */
  approxTokens: number
  /** turnIndex at which the standing block was last re-injected (0 = never). */
  lastInjectedTurn: number
}

/** Where the standing block was last re-injected in one conversation. */
export interface InjectionMark {
  convId: string
  turn: number
  /** approxTokens of the history at that moment; later turns count from here. */
  tokens: number
}

/** Build a RefreshState from the per-conversation mark (a different convId = never injected). */
export function refreshState(
  mark: InjectionMark | undefined,
  convId: string,
  turnIndex: number,
  totalTokens: number,
): RefreshState {
  const m = mark?.convId === convId && mark.turn <= turnIndex ? mark : undefined
  return { turnIndex, approxTokens: Math.max(0, totalTokens - (m?.tokens ?? 0)), lastInjectedTurn: m?.turn ?? 0 }
}

/** No tokenizer dependency — ~4 chars/token is close enough for thresholds. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

export function shouldRefresh(state: RefreshState, cfg: AdvancedAiSettings): boolean {
  switch (cfg.refreshStrategy) {
    case 'off':
      return false
    case 'always-tail':
      return true
    // Phase 2 detectors not built yet → behave as counters.
    case 'counters':
    case 'counters-drift':
    case 'counters-violation':
      return (
        state.turnIndex - state.lastInjectedTurn >= cfg.everyNTurns ||
        state.approxTokens >= cfg.tokenThreshold
      )
  }
}

export function selectRules(effective: AiRule[], cfg: AdvancedAiSettings): AiRule[] {
  // rag-topK selection is Phase 2; until then it degrades to all-enabled.
  // Critical rules are always retained (the invariant Phase 2 must preserve).
  if (cfg.selection === 'rag-topK') {
    return effective
  }
  return effective
}
