// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// A template as `create_note` parameters for an agent: it gives the answers and
// writes the AI sections itself. Arguments are only ever text, never template syntax.

import { isPlaceholderTitle } from '../markdown/wikilinks'
import { composeSections, defaultAnswers, rawSections, renderTemplate } from './render'
import { keyFromLabel, LIMITS, type Answers, type FieldValue, type NoteTemplate, type TemplateField } from './template'

/** `mainText` and `sections` are the parameter names used. */
export interface TemplateParams { properties: Record<string, object>; required: string[]; mainText: string; sections: string[] }

const askedFields = (t: NoteTemplate) => t.fields.filter((f) => f.type !== 'file') // an agent has no file to give

function fieldParam(f: TemplateField): object {
  if (f.type === 'number') return { type: 'number', description: f.label }
  if (f.type === 'date') return { type: 'string', description: `${f.label} (YYYY-MM-DD)` }
  if (f.type === 'choice') return { type: 'string', enum: f.options, description: f.label }
  if (f.type === 'note') return { type: 'string', description: `${f.label}: Title of an existing note` }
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

/** The answer a field gets from an argument, or what is wrong with it. */
function readValue(f: TemplateField, raw: unknown, findNote: FindNote): { value: FieldValue } | { problem: string } {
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
  return s.length <= LIMITS.answer ? { value: s } : { problem: `must be ${LIMITS.answer} characters or fewer` }
}

export function noteFromArgs(t: NoteTemplate, args: Record<string, unknown>, findNote: FindNote, now: Date):
  { ok: true; title: string; content: string; answers: Answers } | { ok: false; error: string } {
  const params = templateParams(t)
  const answers = defaultAnswers(askedFields(t), now)
  const problems: string[] = []
  for (const f of askedFields(t)) {
    if (blank(args[f.key])) {
      if (f.required && answers[f.key] === undefined) problems.push(`${f.key} is required`)
      continue
    }
    const read = readValue(f, args[f.key], findNote)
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
  const rendered = renderTemplate(given ? { ...t, title: given.replace(/\{\{/g, '\\{{') } : t, answers, now)
  const { body, caret } = composeSections(rendered.body, rendered.sections, sections, rendered.caret)
  const content = !main ? body : caret === null ? `${body.trimEnd()}\n\n${main}` : body.slice(0, caret) + main + body.slice(caret)
  return { ok: true, title: rendered.title, content, answers }
}
