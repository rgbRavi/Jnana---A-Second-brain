// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { Note } from '../types'
import { isAutoTag } from '../core/tags'

/** User tags across `notes` (auto-tags excluded), most used first, then by name. */
export function workspaceTagCounts(notes: Note[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const n of notes) {
    for (const t of new Set(n.tags)) if (!isAutoTag(t)) counts.set(t, (counts.get(t) ?? 0) + 1)
  }
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}
