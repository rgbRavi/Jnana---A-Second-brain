// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { UserTool } from '../../core/ai/agent/userTools'

export interface ToolEditorState { key: number; tool?: UserTool }

let state: ToolEditorState | null = null
let nextKey = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function subscribeToolEditor(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}
/** Stable between mutations, as useSyncExternalStore requires. */
export const getToolEditor = (): ToolEditorState | null => state

/** Opens the tool form. No `tool` = a new one; a `tool` with no id = a new one filled from it. */
export function openToolEditor(tool?: UserTool): void {
  state = { key: nextKey++, tool }
  emit()
}

export function closeToolEditor(): void {
  state = null
  emit()
}
