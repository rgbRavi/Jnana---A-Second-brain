// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Reading an answer, which may be a table. Pure.

import { plural } from '../../lib/plural'
import { LIMITS, type FieldValue, type TableAnswer, type TemplateField } from './template'

export const isTable = (v: unknown): v is TableAnswer => {
  const t = v as Partial<TableAnswer> | null | undefined
  return !!t && Array.isArray(t.columns) && Array.isArray(t.rows) && t.rows.every(Array.isArray)
}

/** Rows with text in at least one cell. */
export const filledRows = (t: TableAnswer): string[][] => t.rows.filter((r) => r.some((c) => c.trim()))

export const tableGrid = (t: TableAnswer): string[][] => [t.columns, ...filledRows(t)]

export const isBlank = (v: FieldValue | undefined): boolean =>
  v === undefined || (typeof v === 'string' ? !v.trim() : isTable(v) && !filledRows(v).length)

export const answerText = (v: FieldValue): string => {
  if (typeof v !== 'object') return String(v)
  if (isTable(v)) return plural(filledRows(v).length, 'row')
  return 'noteId' in v ? v.title : v.name
}

export const answerProblem = (f: TemplateField, v: FieldValue | undefined): string | null =>
  f.type === 'longtext' && typeof v === 'string' && v.length > LIMITS.longAnswer
    ? `${f.label} must be ${LIMITS.longAnswer.toLocaleString('en-US')} characters or fewer.`
    : null
