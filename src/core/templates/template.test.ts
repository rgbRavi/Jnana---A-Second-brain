// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { exportTemplateFile, keyFromLabel, parseTemplateFile, validateTemplate, type NoteTemplate } from './template'

const field = { key: 'course', label: 'Course', type: 'text' as const, required: true }
const valid: NoteTemplate = {
  id: 'user:1', version: 1, source: 'user', name: 'Lecture', icon: '🎓', description: 'A lecture',
  fields: [field], title: '{{course}}', body: 'x {{cursor}}',
}

describe('validateTemplate', () => {
  it('accepts a valid template and drops unknown properties', () =>
    expect(validateTemplate({ ...valid, evil: 1 })).toEqual({ ok: true, template: valid }))

  it.each([
    ['empty name', { name: ' ' }],
    ['61-character name', { name: 'a'.repeat(61) }],
    ['21 fields', { fields: Array.from({ length: 21 }, (_, i) => ({ ...field, key: `k${i}` })) }],
    ['a duplicate key', { fields: [field, field] }],
    ['a reserved key', { fields: [{ ...field, key: 'date' }] }],
    ['key 2a', { fields: [{ ...field, key: '2a' }] }],
    ['a choice with no options', { fields: [{ ...field, type: 'choice' }] }],
    ['a default that is not an option', { fields: [{ ...field, type: 'choice', options: ['a'], default: 'b' }] }],
    ['{{title}} in the title', { title: '{{title}}' }],
    ['an unknown type', { fields: [{ ...field, type: 'script' }] }],
  ])('refuses %s', (_n, patch) => expect(validateTemplate({ ...valid, ...patch }).ok).toBe(false))

  it('refuses a non-object', () => expect(validateTemplate('x').ok).toBe(false))
})

describe('keys and files', () => {
  it('makes a key from a label', () => {
    expect(keyFromLabel('Course name', [])).toBe('course_name')
    expect(keyFromLabel('Course name', ['course_name'])).toBe('course_name_2')
    expect(keyFromLabel('Title', [])).toBe('title_field')
    expect(keyFromLabel('実験', [])).toBe('field')
  })
  it('round-trips a file without id and source', () => {
    expect(parseTemplateFile(exportTemplateFile(valid))).toEqual({ ok: true, template: { ...valid, id: '', source: 'user' } })
    expect(parseTemplateFile('nope')).toEqual({ ok: false, errors: ["This file isn't a note template (not valid JSON)."] })
  })
})

describe('long text and tables', () => {
  const table = { key: 'results', label: 'Results', type: 'table' as const, required: false, columns: ['A', 'B'] }
  it('keeps the columns and drops a default', () =>
    expect(validateTemplate({ ...valid, fields: [field, { ...table, default: 'x' }] })).toEqual({ ok: true, template: { ...valid, fields: [field, table] } }))
  it.each([[{ ...table, columns: [] }], [{ ...table, columns: Array.from({ length: 13 }, (_, i) => `c${i}`) }], [{ ...table, columns: ['a'.repeat(61)] }]])(
    'refuses bad columns', (f) => expect(validateTemplate({ ...valid, title: '', fields: [f] }).ok).toBe(false))
  it('refuses a table inside a table, and accepts AI in one', () => {
    const inTable = (cell: string) => validateTemplate({ ...valid, title: '', fields: [table], body: '```table\nA\n' + cell + '\n```' })
    expect(inTable('{{results}}')).toEqual({ ok: false, errors: ["{{results}} is a table, so it can't go inside another table."] })
    expect(inTable('<<ai: x>>').ok).toBe(true)
  })
  it('keeps long text and tables out of the title', () => {
    expect(validateTemplate({ ...valid, fields: [{ ...field, type: 'longtext' }] })).toEqual({ ok: false, errors: ["{{course}} is long text, so it can't be used in the title."] })
    expect(validateTemplate({ ...valid, title: '{{results}}', fields: [table] })).toEqual({ ok: false, errors: ["{{results}} is a table, so it can't be used in the title."] })
  })
})
