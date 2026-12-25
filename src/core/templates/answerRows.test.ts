// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import type { Note } from '../../types'
import { formatDate } from '../dateFormat'
import { answerColumns, answerRows, cellText, type ViewSpec } from './answerRows'
import type { Answers, NoteTemplate } from './template'

const t = { id: 't', fields: [
  { key: 'course', label: 'Course', type: 'text', required: true },
  { key: 'number', label: 'Number', type: 'number', required: false },
  { key: 'on', label: 'Date', type: 'date', required: false },
] } as unknown as NoteTemplate
const note = (id: string, updatedAt = 0) => ({ id, title: id, content: '', tags: [], createdAt: 0, updatedAt }) as Note
const row = (noteId: string, answers: Answers, templateId = 't') => ({ noteId, templateId, answers })
const spec = (o: Partial<ViewSpec> = {}): ViewSpec => ({ templateId: 't', filters: [], sort: { key: 'number', order: 'asc' }, ...o })
const notes = ['a', 'b', 'c', 'd'].map((id) => note(id))
const rows = [
  row('a', { course: 'ML', number: 10, on: '2026-12-02' }), row('b', { course: 'ml intro', number: 2, on: '2026-12-01' }),
  row('c', { course: 'Art' }), row('gone', { course: 'ML', number: 1 }), row('d', { course: 'ML' }, 'other'),
]
const ids = (s: ViewSpec, r = rows) => answerRows(r, notes, s, t).map((x) => x.id)

describe('answerRows', () => {
  it('sorts by value with blanks last both ways', () => {
    expect(ids(spec())).toEqual(['b', 'a', 'c'])
    expect(ids(spec({ sort: { key: 'number', order: 'desc' } }))).toEqual(['a', 'b', 'c'])
  })
  it('filters by text and by an inclusive range', () => {
    expect(ids(spec({ filters: [{ key: 'course', text: 'ML' }] }))).toEqual(['b', 'a'])
    expect(ids(spec({ filters: [{ key: 'number', from: '2', to: '9' }] }))).toEqual(['b'])
    expect(ids(spec({ filters: [{ key: 'on', from: '2026-12-02' }] }))).toEqual(['a'])
    expect(ids(spec({ filters: [{ key: 'course', text: '' }, { key: 'removed', text: 'x' }] }))).toEqual(['b', 'a', 'c'])
  })
  it('sorts text left from before a field became a number', () =>
    expect(ids(spec(), [row('a', { number: 'ten' }), row('b', { number: '3' }), row('c', { number: 2 }), row('d', {})])).toEqual(['c', 'b', 'a', 'd']))
  it('keeps blanks last when text and numbers are sorted downwards', () =>
    expect(ids(spec({ sort: { key: 'number', order: 'desc' } }), [row('d', {}), row('a', { number: 'ten' }), row('b', { number: '3' }), row('c', { number: 2 })])).toEqual(['a', 'b', 'c', 'd']))
  it('lists the filled rows under the names they were saved with', () => {
    const lab = { id: 't', fields: [{ key: 'x', label: 'Experiment', type: 'text', required: true }, { key: 'r', label: 'Results', type: 'table', required: false, columns: ['Name', 'Value'] }] } as unknown as NoteTemplate
    const answers = { x: 'Acid', r: { columns: ['Name', 'Old'], rows: [['pH', '7'], ['', ''], ['temp', '20']] } }
    const s = spec({ rowsOf: 'r', sort: { key: 'r/Name', order: 'desc' } })
    const got = answerRows([row('a', answers), row('b', { x: 'Base' })], notes, s, lab)
    expect(got.map((r) => [r.id, r.values.x, r.values['r/Name'], r.values['r/Value']])).toEqual([['a#2', 'Acid', 'temp', undefined], ['a#0', 'Acid', 'pH', undefined]])
    expect(answerColumns(lab, 'r').map((c) => c.key)).toEqual(['@title', 'x', 'r/Name', 'r/Value', '@updated'])
    expect(answerColumns(lab, 'x').map((c) => c.key)).toEqual(['@title', 'x', 'r', '@updated'])
  })
  it('shows a dash, a current note title and a local date', () => {
    const [r] = answerRows([row('a', { course: { noteId: 'n', title: 'Old' }, on: '2026-12-02' })], notes, spec(), t)
    const [, course, number, on] = answerColumns(t)
    expect(cellText(r, course, () => 'New')).toBe('New')
    expect(cellText(r, number, () => undefined)).toBe('—')
    expect(cellText(r, on, () => undefined)).toBe(formatDate(new Date(2026, 11, 2).getTime()))
  })
})
