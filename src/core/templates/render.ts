// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Turns a template and its answers into a title and a body. One pass over the
// template: answers are never read as syntax.

import { formatDate } from '../dateFormat'
import { classifyFile } from '../media/classify'
import type { Answers, FieldValue, NoteTemplate, TemplateField } from './template'

// `\{{`, or `{{key}}` / `{{key.name}}` / `{{key:format}}`.
const TOKEN = /\\\{\{|\{\{ *([a-z][a-z0-9_]{0,39}) *(?:(\. *name)|: *([^{}\n]*?))? *\}\}/g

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
): { title: string; body: string; caret: number | null } {
  let caret: number | null = null
  let emptyInTitle = false
  let title = ''
  const fill = (source: string, inTitle: boolean) => {
    let shift = 0
    return source.replace(/\r\n/g, '\n').replace(TOKEN, (match: string, key: string | undefined, name: string | undefined, format: string | undefined, offset: number) => {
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
          if (!inTitle && caret === null) caret = offset + shift
          return ''
        }
        return match
      })()
      shift += out.length - match.length
      return out
    })
  }
  title = fill(t.title, true).replace(/\s+/g, ' ').trim()
  if (emptyInTitle) title = title.replace(/^[ —–\-:|,]+|[ —–\-:|,]+$/g, '')
  const body = fill(t.body, false)
  return { title, body, caret }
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
  return text.replace(/\{\{/g, '\\{{')
}
