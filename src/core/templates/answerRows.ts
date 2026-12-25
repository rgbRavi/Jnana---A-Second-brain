// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Columns, rows, filters and sorting of a view over saved answers. Pure.
// Rows come only from the notes passed in, so trashed and staged ones never show.

import { noteDisplayTitle } from '../../lib/noteTypes'
import type { Note } from '../../types'
import { formatDate } from '../dateFormat'
import type { NoteFields } from './noteFields'
import { localDate } from './render'
import { answerText, filledRows, isBlank, isTable } from './tableAnswer'
import type { Answers, FieldType, FieldValue, NoteTemplate } from './template'

export interface ViewFilter { key: string; text?: string; from?: string; to?: string }
export interface ViewSort { key: string; order: 'asc' | 'desc' }
/** What a view shows. With `rowsOf` set to a table field, one row per filled table row. */
export interface ViewSpec { templateId: string; filters: ViewFilter[]; sort: ViewSort; rowsOf?: string }
export interface AnswerColumn { key: string; label: string; type: FieldType | 'title' | 'updated' }
export interface AnswerRow { id: string; note: Note; values: Answers }
export const MAX_FILTERS = 5
export const DEFAULT_SORT: ViewSort = { key: '@updated', order: 'desc' }

const tableField = (t: NoteTemplate, rowsOf: string | undefined) => t.fields.find((f) => f.key === rowsOf && f.type === 'table')

/** `@` can't be in a field key, so these never clash. */
export function answerColumns(t: NoteTemplate, rowsOf?: string): AnswerColumn[] {
  const table = tableField(t, rowsOf)
  return [
    { key: '@title', label: 'Title', type: 'title' },
    ...t.fields.filter((f) => f !== table).map(({ key, label, type }) => ({ key, label, type })),
    // No field key holds a `/`, so these never clash either.
    ...(table?.columns ?? []).map((c): AnswerColumn => ({ key: `${table!.key}/${c}`, label: c, type: 'text' })),
    { key: '@updated', label: 'Updated', type: 'updated' },
  ]
}

function matches(v: FieldValue | undefined, type: FieldType | 'title' | 'updated', f: ViewFilter): boolean {
  if (type === 'table') return true
  const ranged = type === 'number' || type === 'date'
  const bound = (s: string | undefined) => (s && (type !== 'number' || Number.isFinite(Number(s))) ? s : '')
  const from = bound(f.from)
  const to = bound(f.to)
  if (ranged ? !from && !to : !f.text?.trim()) return true
  if (v === undefined || isBlank(v)) return false
  const s = answerText(v)
  if (type === 'choice') return s === f.text
  if (type === 'number') {
    const n = Number(s)
    return Number.isFinite(n) && (!from || n >= Number(from)) && (!to || n <= Number(to))
  }
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(s) && (!from || s >= from) && (!to || s <= to)
  return s.toLowerCase().includes(f.text!.trim().toLowerCase())
}

/** What a row sorts by; undefined is blank. */
function sortValue(row: AnswerRow, key: string): string | number | undefined {
  if (key === '@title') return noteDisplayTitle(row.note)
  if (key === '@updated') return row.note.updatedAt
  const v = row.values[key]
  if (v === undefined || isBlank(v)) return undefined
  return isTable(v) ? filledRows(v).length : answerText(v)
}

function compare(a: string | number, b: string | number): number {
  const [x, y] = [Number(a), Number(b)]
  if (Number.isFinite(x) && Number.isFinite(y)) return x - y
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
}

export function answerRows(rows: NoteFields[], notes: Note[], spec: ViewSpec, t: NoteTemplate): AnswerRow[] {
  const byId = new Map(notes.map((n) => [n.id, n]))
  const columns = answerColumns(t, spec.rowsOf)
  const table = tableField(t, spec.rowsOf)
  const filters = spec.filters.flatMap((f) => {
    const column = columns.find((c) => c.key === f.key && !c.key.startsWith('@'))
    return column ? [{ f, type: column.type }] : []
  })
  const out = rows.flatMap((r): AnswerRow[] => {
    const note = byId.get(r.noteId)
    if (!note || r.templateId !== t.id) return []
    if (!table) return [{ id: note.id, note, values: r.answers }]
    const v = r.answers[table.key]
    if (!isTable(v)) return []
    // Cells go by the column names saved with the answer.
    return v.rows.flatMap((cells, i) =>
      cells.some((c) => c.trim())
        ? [{ id: `${note.id}#${i}`, note, values: { ...r.answers, ...Object.fromEntries(v.columns.map((c, j) => [`${table.key}/${c}`, cells[j] ?? ''])) } }]
        : [],
    )
  }).filter((row) => filters.every(({ f, type }) => matches(row.values[f.key], type, f)))
  const sort = columns.some((c) => c.key === spec.sort.key) ? spec.sort : DEFAULT_SORT
  const dir = sort.order === 'asc' ? 1 : -1
  return out.sort((a, b) => {
    const [x, y] = [sortValue(a, sort.key), sortValue(b, sort.key)]
    // Blanks last in both directions.
    const order = x === undefined || y === undefined ? Number(x === undefined) - Number(y === undefined) : dir * compare(x, y)
    return order || b.note.updatedAt - a.note.updatedAt
  })
}

export function cellText(row: AnswerRow, c: AnswerColumn, titleOf: (id: string) => string | undefined): string {
  if (c.type === 'title') return noteDisplayTitle(row.note)
  if (c.type === 'updated') return formatDate(row.note.updatedAt)
  const v = row.values[c.key]
  if (v === undefined || isBlank(v)) return '—'
  if (typeof v === 'object' && 'noteId' in v) return titleOf(v.noteId) ?? v.title
  if (c.type === 'date') {
    const d = localDate(String(v))
    if (d) return formatDate(d.getTime())
  }
  const s = answerText(v)
  return c.type === 'longtext' ? s.split('\n').find((line) => line.trim())! : s
}
