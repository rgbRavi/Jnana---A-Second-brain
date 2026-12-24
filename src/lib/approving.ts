// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Which review folders are being approved right now: one approve per folder, and
// every approve button can disable itself meanwhile.

import { useSyncExternalStore } from 'react'

const busy = new Set<string>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** Runs `fn` unless an approve is already running for this folder; false means it did nothing. */
export async function whileApproving(folderId: string, fn: () => Promise<unknown>): Promise<boolean> {
  if (busy.has(folderId)) return false
  busy.add(folderId)
  emit()
  try {
    await fn()
    return true
  } finally {
    busy.delete(folderId)
    emit()
  }
}

export const useApproving = (folderId: string): boolean => useSyncExternalStore(subscribe, () => busy.has(folderId))
