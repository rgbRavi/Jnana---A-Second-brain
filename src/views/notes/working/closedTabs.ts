// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Session-only stack of recently closed Working Notes tabs, for Ctrl+Shift+T.
// Pure module state (no React); the caller decides which entries still exist.

export interface ClosedTab {
  noteId: string
  vaultId: string
}

const MAX_CLOSED = 20
let stack: ClosedTab[] = []

/** Remember a tab that was just closed (most recent first, no duplicates). */
export function rememberClosedTab(entry: ClosedTab): void {
  stack = [entry, ...stack.filter((e) => e.noteId !== entry.noteId)].slice(0, MAX_CLOSED)
}

/** Pop the most recently closed tab that `isOpenable` accepts; entries it
 *  rejects (deleted notes) are discarded. */
export function popClosedTab(isOpenable: (noteId: string) => boolean): ClosedTab | null {
  while (stack.length) {
    const entry = stack[0]
    stack = stack.slice(1)
    if (isOpenable(entry.noteId)) return entry
  }
  return null
}
