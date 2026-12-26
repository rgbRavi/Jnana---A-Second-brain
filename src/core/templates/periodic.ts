// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Periodic notes: which period a moment is in, and the note that already has it.
// Pure. The period is kept as an answer under a key no field can use.

import { DEFAULT_VAULT_ID, type Note } from '../../types'
import type { NoteFields } from './noteFields'
import { formatPattern } from './render'

export type Period = 'day' | 'week' | 'month'
export const PERIOD_KEY = '_period'
/** Field keys start with a letter; these answers are the app's own. */
export const isHiddenKey = (key: string): boolean => key.startsWith('_')

/** Local midnight of the period's first day. */
export function periodStart(p: Period, now: Date, weekStart: 'sunday' | 'monday'): Date {
  const back = p === 'week' ? (now.getDay() - (weekStart === 'monday' ? 1 : 0) + 7) % 7 : p === 'month' ? now.getDate() - 1 : 0
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - back)
}

export const periodKey = (p: Period, now: Date, weekStart: 'sunday' | 'monday'): string =>
  `${p}:${formatPattern(periodStart(p, now, weekStart), 'YYYY-MM-DD')}`

/** The live note of this vault that has the period; the oldest when one came back from Trash. */
export function findPeriodNote(rows: NoteFields[], notes: Note[], vaultId: string, key: string): Note | undefined {
  const ids = new Set(rows.filter((r) => r.answers[PERIOD_KEY] === key).map((r) => r.noteId))
  return notes
    .filter((n) => ids.has(n.id) && (n.vaultId ?? DEFAULT_VAULT_ID) === vaultId)
    .sort((a, b) => a.createdAt - b.createdAt)[0]
}
