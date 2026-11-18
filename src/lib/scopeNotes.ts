// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

/** Restrict notes to the workspace scope. `null` = unscoped: same array back. */
export function inScope<T extends { id: string }>(notes: T[], noteIds: Set<string> | null): T[] {
  return noteIds ? notes.filter((n) => noteIds.has(n.id)) : notes
}

/** Split items into in-scope / outside, preserving order. `null` = unscoped: all inside. */
export function splitByScope<T>(
  items: T[],
  idOf: (t: T) => string,
  noteIds: Set<string> | null,
): { inside: T[]; outside: T[] } {
  if (!noteIds) return { inside: items, outside: [] }
  const inside: T[] = []
  const outside: T[] = []
  for (const t of items) (noteIds.has(idOf(t)) ? inside : outside).push(t)
  return { inside, outside }
}
