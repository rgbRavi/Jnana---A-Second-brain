// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { AgentDefinition } from '../../core/ai/agent/agents'

export interface AgentEditorState { key: number; def?: AgentDefinition }

let state: AgentEditorState | null = null
let nextKey = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function subscribeAgentEditor(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}
/** Stable between mutations, as useSyncExternalStore requires. */
export const getAgentEditor = (): AgentEditorState | null => state

/** Opens the agent editor (new agent when `def` is omitted). */
export function openAgentEditor(def?: AgentDefinition): void {
  state = { key: nextKey++, def }
  emit()
}

export function closeAgentEditor(): void {
  state = null
  emit()
}
