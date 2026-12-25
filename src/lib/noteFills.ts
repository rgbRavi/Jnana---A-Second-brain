// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Which notes AI is filling right now, with their live text and how to stop.
// Module value + useSyncExternalStore.

import { useSyncExternalStore } from 'react'

export interface NoteFill { text: string; done: number; total: number }

const fills = new Map<string, { fill: NoteFill; stop?: () => void }>()
const listeners = new Set<() => void>()

function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function setNoteFill(noteId: string, fill: NoteFill | null, stop?: () => void): void {
  if (fill) fills.set(noteId, { fill, stop: stop ?? fills.get(noteId)?.stop })
  else fills.delete(noteId)
  listeners.forEach((l) => l())
}

export function useNoteFill(noteId: string): NoteFill | null {
  return useSyncExternalStore(subscribe, () => fills.get(noteId)?.fill ?? null)
}

export function stopNoteFill(noteId: string): void {
  fills.get(noteId)?.stop?.()
}
