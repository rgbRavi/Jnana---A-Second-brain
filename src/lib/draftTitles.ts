// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Live draft titles of the open Working Notes panes. The saved title lags the
// editor by the autosave debounce, so the tab strip reads what is being typed
// from here. Same shape as activeNote.ts: a module value + useSyncExternalStore.

import { useSyncExternalStore } from 'react'

let drafts: Record<string, string> = {}
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((l) => l())
}

/** Publish a pane's current draft title (no-op when unchanged). */
export function setDraftTitle(noteId: string, title: string): void {
  if (drafts[noteId] === title) return
  drafts = { ...drafts, [noteId]: title }
  emit()
}

/** Forget a note's draft title once its pane lets go of it. */
export function clearDraftTitle(noteId: string): void {
  if (!(noteId in drafts)) return
  const next = { ...drafts }
  delete next[noteId]
  drafts = next
  emit()
}

/** All published draft titles, keyed by note id. Identity changes on every edit. */
export function useDraftTitles(): Record<string, string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => drafts,
    () => drafts,
  )
}
