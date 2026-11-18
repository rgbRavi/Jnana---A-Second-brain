// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

/** Restrict notes to the workspace scope. `null` = unscoped: same array back. */
export function inScope<T extends { id: string }>(notes: T[], noteIds: Set<string> | null): T[] {
  return noteIds ? notes.filter((n) => noteIds.has(n.id)) : notes
}
