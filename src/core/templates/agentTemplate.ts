// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// A template as `create_note` parameters for an agent: it gives the answers and
// writes the AI sections itself. Arguments are only ever text, never template syntax.

import { isPlaceholderTitle } from '../markdown/wikilinks'
import type { Resolved } from './placeholders'
import { composeSections, defaultAnswers, rawSections, renderTemplate } from './render'
import { isBlank } from './tableAnswer'
import { keyFromLabel, LIMITS, type Answers, type FieldValue, type NoteTemplate, type TemplateField } from './template'

/** `mainText` and `sections` are the parameter names used. */
export interface TemplateParams { properties: Record<string, object>; required: string[]; mainText: string; sections: string[] }

const askedFields = (t: NoteTemplate) => t.fields.filter((f) => f.type !== 'file') // an agent has no file to give

function fieldParam(f: TemplateField): object {
  if (f.type === 'number') return { type: 'number', description: f.label }
  if (f.type === 'date') return { type: 'string', description: `${f.label} (YYYY-MM-DD)` }
  if (f.type === 'choice') return { type: 'string', enum: f.options, description: f.label }
  if (f.type === 'note') return { type: 'string', description: `${f.label}: Title of an existing note` }
  if (f.type === 'longtext') return { type: 'string', description: `${f.label} (Markdown)` }
  if (f.type === 'table') {
    return {
      type: 'array',
      items: { type: 'array', items: { type: 'string' } },
      description: `${f.label}: a list of rows, each a list of ${f.columns!.length} cell texts in this order: ${f.columns!.join(', ')}`,
    }
  }
  return { type: 'string', description: f.label }
}

export function templateParams(t: NoteTemplate): TemplateParams {
  const properties: Record<string, object> = {}
  const required: string[] = []
  const taken = t.fields.map((f) => f.key)
  const claim = (label: string) => {
    const key = keyFromLabel(label, taken)
    taken.push(key)
    return key
  }
  for (const f of askedFields(t)) {
    properties[f.key] = fieldParam(f)
    if (f.required && !f.default) required.push(f.key)
  }
  const sections = rawSections(t.body).map((instruction, i) => {
    const key = claim(`section ${i + 1}`)
    properties[key] = { type: 'string', description: instruction }
    required.push(key)
    return key
  })
  const onlyText = Object.keys(properties).length === 0
  const mainText = claim('main text')
  properties[mainText] = { type: 'string', description: 'The main text of the note, in Markdown.' }
  if (onlyText) required.push(mainText)
  // Both are reserved keys, so no field can clash with them.
  properties.title = { type: 'string', description: "Leave out to use the template's own title. Give one only if that title is taken." }
  properties.tags = { type: 'array', items: { type: 'string' } }
  return { properties, required, mainText, sections }
}

const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && !v.trim())

function isRealDate(ymd: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return false
  const d = new Date(+m[1], +m[2] - 1, +m[3])
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3]
}

type FindNote = (wanted: string) => { id: string; title: string } | undefined

function readTable(columns: string[], raw: unknown): { value: FieldValue } | { problem: string } {
  const isCell = (c: unknown) => typeof c === 'string' || typeof c === 'number' || typeof c === 'boolean'
  if (!Array.isArray(raw) || !raw.every((row) => Array.isArray(row) && row.length === columns.length && row.every(isCell))) {
    return { problem: `must be a list of rows, each with ${columns.length} cells: ${columns.join(', ')}` }
  }
  if (raw.length > LIMITS.rows) return { problem: `must have ${LIMITS.rows} rows or fewer` }
  const rows = (raw as unknown[][]).map((row) => row.map((c) => String(c).replace(/\r\n/g, '\n')))
  if (rows.some((row) => row.some((c) => c.length > LIMITS.cell))) return { problem: `has a cell over ${LIMITS.cell.toLocaleString('en-US')} characters` }
  return { value: { columns, rows } }
}

/** The answer a field gets from an argument, or what is wrong with it. */
function readValue(f: TemplateField, raw: unknown, findNote: FindNote): { value: FieldValue } | { problem: string } {
  if (f.type === 'table') return readTable(f.columns!, raw)
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') return { problem: 'must be text' }
  const s = String(raw).trim()
  if (f.type === 'number') return Number.isFinite(Number(s)) ? { value: Number(s) } : { problem: 'must be a number' }
  if (f.type === 'date') return isRealDate(s) ? { value: s } : { problem: 'must be a date, YYYY-MM-DD' }
  if (f.type === 'choice') {
    const option = f.options?.find((o) => o.toLowerCase() === s.toLowerCase())
    return option ? { value: option } : { problem: `must be one of: ${f.options?.join(', ')}` }
  }
  if (f.type === 'note') {
    const note = findNote(s)
    return note && !isPlaceholderTitle(note.title) ? { value: { noteId: note.id, title: note.title } } : { problem: 'must be the title of an existing note' }
  }
  const long = f.type === 'longtext'
  const value = long ? s.replace(/\r\n/g, '\n') : s
  const limit = long ? LIMITS.longAnswer : LIMITS.answer
  return value.length <= limit ? { value } : { problem: `must be ${limit} characters or fewer` }
}

export function noteFromArgs(t: NoteTemplate, args: Record<string, unknown>, findNote: FindNote, now: Date, resolved: Resolved = {}):
  { ok: true; title: string; content: string; answers: Answers } | { ok: false; error: string } {
  const params = templateParams(t)
  const answers = defaultAnswers(askedFields(t), now)
  const problems: string[] = []
  for (const f of askedFields(t)) {
    const read = blank(args[f.key]) ? null : readValue(f, args[f.key], findNote)
    // An empty table is no answer either.
    if (!read || ('value' in read && isBlank(read.value))) {
      if (f.required && answers[f.key] === undefined) problems.push(`${f.key} is required`)
      continue
    }
    if ('value' in read) answers[f.key] = read.value
    else problems.push(`${f.key} ${read.problem}`)
  }
  const text = (key: string) => {
    const v = args[key]
    if (blank(v)) {
      if (params.required.includes(key)) problems.push(`${key} is required`)
      return ''
    }
    if (typeof v !== 'string') problems.push(`${key} must be text`)
    return String(v).trim()
  }
  const sections = params.sections.map(text)
  const main = text(params.mainText)
  if (problems.length) return { ok: false, error: `${problems.join('; ')}.` }

  // A given title goes through the renderer so {{title}} in the body matches it.
  const given = String(args.title ?? '').trim()
  const rendered = renderTemplate(given ? { ...t, title: given.replace(/\{\{/g, '\\{{') } : t, answers, now, resolved)
  const { body, caret } = composeSections(rendered.body, rendered.sections, sections, rendered.caret)
  const content = !main ? body : caret === null ? `${body.trimEnd()}\n\n${main}` : body.slice(0, caret) + main + body.slice(caret)
  return { ok: true, title: rendered.title, content, answers }
}
