// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Note template types, limits, validation and the export file format.
// Templates are data only: nothing in one is ever run.

import { placeholdersIn, tableText } from './render'

export type FieldType = 'text' | 'longtext' | 'number' | 'date' | 'choice' | 'note' | 'file' | 'table'
export interface TemplateField {
  key: string
  label: string
  type: FieldType
  required: boolean
  options?: string[] // choice only
  default?: string // text, long text, number, date ('today' or YYYY-MM-DD), choice (one of options)
  columns?: string[] // table only
}
export type WorkspaceKind = 'research' | 'course' | 'writing' | 'kb' | 'personal'
export interface NoteTemplate {
  id: string
  version: 1
  source: 'builtin' | 'user' | `plugin:${string}`
  name: string
  icon: string
  description: string
  fields: TemplateField[]
  title: string
  body: string
  workspaceKinds?: WorkspaceKind[]
}
export interface TableAnswer { columns: string[]; rows: string[][] }
/** An unanswered field is absent from `Answers`. */
export type FieldValue = string | number | { noteId: string; title: string } | { file: string; name: string } | TableAnswer
export type Answers = Record<string, FieldValue>
export type TemplateResult = { ok: true; template: NoteTemplate } | { ok: false; errors: string[] }

export const LIMITS = { name: 60, description: 200, fields: 20, label: 60, options: 50, option: 80, title: 300, body: 50_000, answer: 5000, longAnswer: 20_000, columns: 12, column: 60, rows: 200, cell: 1000 }
export const FIELD_TYPES: FieldType[] = ['text', 'longtext', 'number', 'date', 'choice', 'note', 'file', 'table']
export const WORKSPACE_KINDS: WorkspaceKind[] = ['research', 'course', 'writing', 'kb', 'personal']
export const RESERVED_KEYS = ['title', 'date', 'time', 'cursor', 'created', 'updated', 'tags', 'workspaces', 'id', 'template']
export const KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const text = (v: unknown) => (typeof v === 'string' ? v : '')

function defaultProblem(type: FieldType, value: string, options: string[]): boolean {
  if (type === 'number') return !Number.isFinite(Number(value))
  if (type === 'date') return value !== 'today' && !/^\d{4}-\d{2}-\d{2}$/.test(value)
  if (type === 'choice') return !options.includes(value)
  return value.length > (type === 'longtext' ? LIMITS.longAnswer : LIMITS.answer)
}

function validateField(raw: unknown, index: number, taken: Set<string>, errors: string[]): TemplateField {
  const r = record(raw)
  const key = text(r.key)
  const label = text(r.label).trim()
  const type = r.type as FieldType
  const name = label || key || `Field ${index + 1}`
  if (!label || label.length > LIMITS.label) errors.push(`${name}: the label must be 1 to ${LIMITS.label} characters.`)
  if (!KEY_PATTERN.test(key)) errors.push(`${name}: the placeholder must start with a letter and use only a-z, 0-9 and _ (40 at most).`)
  else if (RESERVED_KEYS.includes(key)) errors.push(`${name}: "${key}" is reserved.`)
  else if (taken.has(key)) errors.push(`${name}: two fields use the placeholder "${key}".`)
  taken.add(key)
  const field: TemplateField = { key, label, type, required: r.required === true }
  if (!FIELD_TYPES.includes(type)) {
    errors.push(`${name}: unknown field type.`)
    return field
  }
  if (type === 'choice') {
    const options = Array.isArray(r.options) ? [...new Set(r.options.map((o) => text(o).trim()))] : []
    if (!options.length || options.length > LIMITS.options || options.some((o) => !o || o.length > LIMITS.option)) {
      errors.push(`${name}: give 1 to ${LIMITS.options} options of 1 to ${LIMITS.option} characters.`)
    }
    field.options = options
  }
  if (type === 'table') {
    const columns = Array.isArray(r.columns) ? [...new Set(r.columns.map((c) => text(c).trim()))] : []
    if (!columns.length || columns.length > LIMITS.columns || columns.some((c) => !c || c.length > LIMITS.column)) {
      errors.push(`${name}: give 1 to ${LIMITS.columns} columns of 1 to ${LIMITS.column} characters.`)
    }
    field.columns = columns
  }
  const def = typeof r.default === 'number' ? String(r.default) : text(r.default)
  if (def && type !== 'note' && type !== 'file' && type !== 'table') {
    if (defaultProblem(type, def, field.options ?? [])) errors.push(`${name}: the default value doesn't fit the field.`)
    field.default = def
  }
  return field
}

/** Picks known properties only. */
export function validateTemplate(raw: unknown): TemplateResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['A template must be an object.'] }
  const r = record(raw)
  const errors: string[] = []
  if (r.version !== undefined && r.version !== 1) errors.push('This template was made by a newer version of Jnana.')
  const name = text(r.name).trim()
  if (!name || name.length > LIMITS.name) errors.push(`The name must be 1 to ${LIMITS.name} characters.`)
  const description = text(r.description).trim()
  if (description.length > LIMITS.description) errors.push(`The description must be ${LIMITS.description} characters or fewer.`)
  const list = Array.isArray(r.fields) ? r.fields : []
  if (!Array.isArray(r.fields)) errors.push('Fields must be a list.')
  if (list.length > LIMITS.fields) errors.push(`A template can have ${LIMITS.fields} fields at most.`)
  const taken = new Set<string>()
  const fields = list.slice(0, LIMITS.fields).map((f, i) => validateField(f, i, taken, errors))
  const title = text(r.title)
  if (typeof r.title !== 'string' || title.length > LIMITS.title) errors.push(`The title must be text of ${LIMITS.title} characters or fewer.`)
  else if (placeholdersIn(title).includes('title')) errors.push("The title can't use {{title}}.")
  for (const key of placeholdersIn(title)) {
    const type = fields.find((f) => f.key === key)?.type
    if (type === 'longtext' || type === 'table') errors.push(`{{${key}}} is ${type === 'table' ? 'a table' : 'long text'}, so it can't be used in the title.`)
  }
  const body = text(r.body)
  if (typeof r.body !== 'string' || body.length > LIMITS.body) errors.push(`The body must be text of ${LIMITS.body} characters or fewer.`)
  for (const key of placeholdersIn(tableText(body))) {
    if (fields.some((f) => f.key === key && f.type === 'table')) errors.push(`{{${key}}} is a table, so it can't go inside another table.`)
  }
  if (errors.length) return { ok: false, errors }
  const kinds = Array.isArray(r.workspaceKinds) ? [...new Set(r.workspaceKinds as WorkspaceKind[])].filter((k) => WORKSPACE_KINDS.includes(k)) : []
  return {
    ok: true,
    template: {
      id: text(r.id),
      version: 1,
      source: r.source === 'builtin' ? 'builtin' : 'user',
      name,
      icon: text(r.icon).trim() || '📄',
      description,
      fields,
      title,
      body,
      ...(kinds.length ? { workspaceKinds: kinds } : {}),
    },
  }
}

export function keyFromLabel(label: string, taken: string[]): string {
  const slug = label
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  let base = !slug ? 'field' : /^[a-z]/.test(slug) ? slug : `field_${slug}`
  if (RESERVED_KEYS.includes(base)) base = `${base}_field`
  base = base.slice(0, 40)
  let key = base
  for (let n = 2; taken.includes(key); n++) key = `${base.slice(0, 40 - String(n).length - 1)}_${n}`
  return key
}

/** Without id and source. */
export function exportTemplateFile(t: NoteTemplate): string {
  const { id: _id, source: _source, ...rest } = t
  return JSON.stringify(rest, null, 2)
}

export function parseTemplateFile(file: string): TemplateResult {
  let raw: unknown
  try {
    raw = JSON.parse(file)
  } catch {
    return { ok: false, errors: ["This file isn't a note template (not valid JSON)."] }
  }
  const v = validateTemplate(raw)
  // An imported file must never take over an existing template.
  return v.ok ? { ok: true, template: { ...v.template, id: '', source: 'user' } } : v
}
