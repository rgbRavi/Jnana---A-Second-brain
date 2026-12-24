// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Turns a template and its answers into a title and a body. One pass over the
// template: answers are never read as syntax.

import { formatDate } from '../dateFormat'
import { classifyFile } from '../media/classify'
import { isTable } from './tableAnswer'
import type { Answers, FieldValue, NoteTemplate, TemplateField } from './template'

// `\{{`, or `{{key}}` / `{{key.name}}` / `{{key:format}}`.
const TOKEN = /\\\{\{|\{\{ *([a-z][a-z0-9_]{0,39}) *(?:(\. *name)|: *([^{}\n]*?))? *\}\}/g

// `\<<ai:`, or `<<ai: instruction>>` with no `<<` inside.
const SECTION = /\\<<ai:|<<ai:((?:(?!<<|>>)[\s\S])*)>>/g

export const UNFILLED = '*Not filled by AI.*'
export const MAX_SECTIONS = 10
/** `at`: where this section's UNFILLED line starts in `body`. */
export interface AiSection { at: number; instruction: string }

/** The body as text and sections (`ai`), in order. */
function splitSections(source: string): { text: string; ai: boolean }[] {
  const parts: { text: string; ai: boolean }[] = []
  let text = ''
  let last = 0
  for (const m of source.matchAll(SECTION)) {
    const instruction = m[1]?.trim()
    if (m[1] !== undefined && (!instruction || instruction.length > 1000)) continue
    text += source.slice(last, m.index)
    last = m.index + m[0].length
    if (!instruction) text += '<<ai:'
    else {
      parts.push({ text, ai: false }, { text: instruction, ai: true })
      text = ''
    }
  }
  parts.push({ text: text + source.slice(last), ai: false })
  return parts
}

/** The instructions as written, in order. */
export const rawSections = (body: string): string[] => splitSections(body.replace(/\r\n/g, '\n')).flatMap((p) => (p.ai ? [p.text] : []))

export const countSections = (text: string): number => rawSections(text).length

/** undefined keeps the UNFILLED line; '' empties the section. */
export function composeSections(body: string, sections: AiSection[], results: (string | undefined)[], caret: number | null): { body: string; caret: number | null } {
  let out = body
  let moved = caret
  // Back to front, so earlier `at`s stay true.
  for (let i = sections.length - 1; i >= 0; i--) {
    const result = results[i]
    if (result === undefined) continue
    const { at } = sections[i]
    out = out.slice(0, at) + result + out.slice(at + UNFILLED.length)
    if (caret !== null && moved !== null && at < caret) moved += result.length - UNFILLED.length
  }
  return { body: out, caret: moved }
}

export function defaultAnswers(fields: TemplateField[], now: Date): Answers {
  return Object.fromEntries(fields.flatMap((f): [string, FieldValue][] => {
    if (!f.default) return []
    if (f.type === 'number') return [[f.key, Number(f.default)]]
    return [[f.key, f.type === 'date' && f.default === 'today' ? formatPattern(now, 'YYYY-MM-DD') : f.default]]
  }))
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const pad = (n: number) => String(n).padStart(2, '0')

export function formatPattern(d: Date, pattern: string): string {
  const h12 = d.getHours() % 12 || 12
  const parts: Record<string, string> = {
    YYYY: String(d.getFullYear()), YY: pad(d.getFullYear() % 100),
    MMMM: MONTHS[d.getMonth()], MMM: MONTHS[d.getMonth()]?.slice(0, 3), MM: pad(d.getMonth() + 1), M: String(d.getMonth() + 1),
    dddd: DAYS[d.getDay()], ddd: DAYS[d.getDay()]?.slice(0, 3), DD: pad(d.getDate()), D: String(d.getDate()),
    HH: pad(d.getHours()), H: String(d.getHours()), hh: pad(h12), h: String(h12),
    mm: pad(d.getMinutes()), ss: pad(d.getSeconds()), A: d.getHours() < 12 ? 'AM' : 'PM',
  }
  return pattern.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|dddd|ddd|DD|D|HH|H|hh|h|mm|ss|A/g, (m, literal) => literal ?? parts[m])
}

/** Local midnight: `new Date('2026-12-24')` would be the 23rd west of UTC. */
function localDate(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null
}

const bare = (name: string) => name.replace(/\.[^.]+$/, '')

function printValue(value: FieldValue, field: TemplateField, inTitle: boolean, wantName: boolean, format: string | undefined): string {
  if (isTable(value)) return ''
  if (typeof value === 'object') {
    if ('noteId' in value) return inTitle || wantName ? value.title : `[[${value.title}]]`
    if (inTitle || wantName) return bare(value.name)
    const kind = classifyFile(value.name)
    const alt = kind === 'pdf' || kind === 'video' || kind === 'audio' ? kind : value.name.replace(/[[\]\r\n]/g, '')
    return `![${alt}](jnana-asset://${value.file})`
  }
  if (field.type === 'date') {
    const d = localDate(String(value))
    if (d) return format ? formatPattern(d, format) : formatDate(d.getTime())
  }
  return String(value)
}

export function renderTemplate(
  t: Pick<NoteTemplate, 'fields' | 'title' | 'body'>,
  answers: Answers,
  now: Date,
): { title: string; body: string; caret: number | null; sections: AiSection[] } {
  let caret: number | null = null
  let emptyInTitle = false
  let title = ''
  // `base`: where this piece starts in the output; null sets no caret.
  const fill = (source: string, inTitle: boolean, base: number | null = null) => {
    let shift = 0
    return source.replace(TOKEN, (match: string, key: string | undefined, name: string | undefined, format: string | undefined, offset: number) => {
      const out = ((): string => {
        if (!key) return '{{'
        const field = t.fields.find((f) => f.key === key)
        if (field) {
          const value = answers[key]
          if (value === undefined || value === '') {
            if (inTitle) emptyInTitle = true
            return ''
          }
          return printValue(value, field, inTitle, !!name, format)
        }
        if (name) return match
        if (key === 'date') return format ? formatPattern(now, format) : formatDate(now.getTime())
        if (key === 'time') return formatPattern(now, format || 'HH:mm')
        if (format !== undefined) return match
        if (key === 'title' && !inTitle) return title
        if (key === 'cursor') {
          if (base !== null && caret === null) caret = base + offset + shift
          return ''
        }
        return match
      })()
      shift += out.length - match.length
      return out
    })
  }
  title = fill(t.title.replace(/\r\n/g, '\n'), true).replace(/\s+/g, ' ').trim()
  if (emptyInTitle) title = title.replace(/^[ —–\-:|,]+|[ —–\-:|,]+$/g, '')
  // Split before filling, so an answer can never make a section.
  let body = ''
  const sections: AiSection[] = []
  for (const part of splitSections(t.body.replace(/\r\n/g, '\n'))) {
    if (part.ai) {
      sections.push({ at: body.length, instruction: fill(part.text, false).trim() })
      body += UNFILLED
    } else body += fill(part.text, false, body.length)
  }
  return { title, body, caret, sections }
}

/** Unique keys, escaped placeholders left out. */
export function placeholdersIn(text: string): string[] {
  return [...new Set([...text.matchAll(TOKEN)].flatMap((m) => (m[1] ? [m[1]] : [])))]
}

export function renamePlaceholder(text: string, from: string, to: string): string {
  return text.replace(TOKEN, (match: string, key: string | undefined, name: string | undefined, format: string | undefined) =>
    key === from ? `{{${to}${name ? '.name' : format !== undefined ? `:${format}` : ''}}}` : match,
  )
}

export function removePlaceholder(text: string, key: string): string {
  return text.replace(TOKEN, (match: string, k: string | undefined) => (k === key ? '' : match))
}

export function escapePlaceholders(text: string): string {
  return text.replace(/\{\{/g, '\\{{').replace(/<<ai:/g, '\\<<ai:')
}
