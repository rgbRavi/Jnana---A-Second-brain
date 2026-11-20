// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { isAutoTag } from '../../core/tags'
import type { Note } from '../../types'

export type PickReason = 'pinned' | 'in-progress' | 'recent'

/** Pinned first, then continue-learning, then recently edited; each note once, at its best position. */
export function pickUp(
  input: { pinned: Note[]; inProgress: Note[]; recent: Note[] },
  cap = 8,
): { note: Note; reason: PickReason }[] {
  const seen = new Set<string>()
  const out: { note: Note; reason: PickReason }[] = []
  const groups: [Note[], PickReason][] = [
    [input.pinned, 'pinned'],
    [input.inProgress, 'in-progress'],
    [input.recent, 'recent'],
  ]
  for (const [list, reason] of groups) {
    for (const note of list) {
      if (seen.has(note.id)) continue
      seen.add(note.id)
      out.push({ note, reason })
    }
  }
  return out.slice(0, cap)
}

export interface Pair {
  a: Note
  b: Note
  tag: string
}

/**
 * Workspace health, scoped to its notes. Orphans/untagged are exact; "needs
 * indexing" is the RAG staleness set; "suggested links" are unlinked
 * in-workspace pairs sharing a user tag — a fast, AI-free heuristic.
 */
export function tidyUp(
  notes: Note[],
  links: [string, string][],
  staleIds: Set<string>,
): { orphans: Note[]; untagged: Note[]; needsIndexing: Note[]; suggested: Pair[] } {
  const scopeIds = new Set(notes.map((n) => n.id))
  const inLinks = links.filter(([f, t]) => scopeIds.has(f) && scopeIds.has(t))
  const degree = new Map<string, number>()
  const linkedKey = new Set<string>()
  for (const [f, t] of inLinks) {
    degree.set(f, (degree.get(f) ?? 0) + 1)
    degree.set(t, (degree.get(t) ?? 0) + 1)
    linkedKey.add(f < t ? `${f}|${t}` : `${t}|${f}`)
  }

  const orphans = notes.filter((n) => !degree.get(n.id))
  const untagged = notes.filter((n) => n.tags.filter((t) => !isAutoTag(t)).length === 0)
  const needsIndexing = notes.filter((n) => staleIds.has(n.id))

  const byId = new Map(notes.map((n) => [n.id, n]))
  const tagIndex = new Map<string, string[]>()
  for (const n of notes) {
    for (const t of n.tags) {
      if (isAutoTag(t)) continue
      const arr = tagIndex.get(t) ?? []
      arr.push(n.id)
      tagIndex.set(t, arr)
    }
  }
  const seenPair = new Set<string>()
  const suggested: Pair[] = []
  for (const [tag, ids] of tagIndex) {
    if (ids.length < 2 || ids.length > 25) continue
    for (let i = 0; i < ids.length && suggested.length < 10; i++) {
      for (let j = i + 1; j < ids.length && suggested.length < 10; j++) {
        const a = ids[i]
        const b = ids[j]
        const key = a < b ? `${a}|${b}` : `${b}|${a}`
        if (linkedKey.has(key) || seenPair.has(key)) continue
        seenPair.add(key)
        const na = byId.get(a)
        const nb = byId.get(b)
        if (na && nb) suggested.push({ a: na, b: nb, tag })
      }
    }
  }

  return { orphans, untagged, needsIndexing, suggested }
}
