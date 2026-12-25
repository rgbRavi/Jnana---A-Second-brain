// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Turns a template and its answers into a title and a body. One pass over the
// template: answers are never read as syntax.

import { formatDate } from '../dateFormat'
import { classifyFile } from '../media/classify'
import { parseCsv, serializeCsv, tableToGfm } from '../table'
import { isBlank, isTable, tableGrid } from './tableAnswer'
import type { Resolved } from './placeholders'
import type { Answers, FieldValue, NoteTemplate, TemplateField } from './template'

// `\{{`, or `{{key}}` / `{{key.name}}` / `{{key:format}}`.
const TOKEN = /\\\{\{|\{\{ *([a-z][a-z0-9_]{0,39}) *(?:(\. *name)|: *([^{}\n]*?))? *\}\}/g

// `\<<ai:`, `<<ai: instruction>>` with no `<<` inside, or a ```table block.
const PART = /\\<<ai:|<<ai:((?:(?!<<|>>)[\s\S])*)>>|```table((?: [^\n]*)?)\n([\s\S]*?)```/g

// Long text that starts a list, heading, quote or code block.
const BLOCK_START = /^ {0,3}(?:[-*+] |\d+[.)] |#{1,6} |>|```)/

export const UNFILLED = '*Not filled by AI.*'
export const MAX_SECTIONS = 10
/** `at`: where this section's UNFILLED line starts in `body`. */
export interface AiSection { at: number; instruction: string }

/** `at`: where `text` starts in the source. A table's `text` is the whole block. */
type Part = { at: number; text: string } & ({ kind: 'text' | 'ai' } | { kind: 'table'; info: string; csv: string })

/** The body as text, sections and tables, in order. */
function splitParts(source: string): Part[] {
  const parts: Part[] = []
  let last = 0
  const text = (end: number) => parts.push({ kind: 'text', at: last, text: source.slice(last, end) })
  const re = new RegExp(PART.source, 'g')
  for (let m = re.exec(source); m; m = re.exec(source)) {
    const [match, instruction, info, csv] = m
    if (match === '\\<<ai:') {
      text(m.index)
      last = m.index + 1 // drops the backslash
      continue
    }
    if (instruction !== undefined) {
      const trimmed = instruction.trim()
      if (!trimmed || trimmed.length > 1000) {
        re.lastIndex = m.index + 1 // what it holds may still be a table
        continue
      }
      text(m.index)
      parts.push({ kind: 'ai', at: m.index + 5 + instruction.length - instruction.trimStart().length, text: trimmed })
    } else {
      text(m.index)
      parts.push({ kind: 'table', at: m.index, text: match, info, csv })
    }
    last = m.index + match.length
  }
  text(source.length)
  return parts
}

/** The CSV of every ```table block in a body, joined by line breaks. */
export const tableText = (body: string): string =>
  splitParts(body.replace(/\r\n/g, '\n')).flatMap((p) => (p.kind === 'table' ? [p.csv] : [])).join('\n')

/** The instructions as written, in order. */
export const rawSections = (body: string): string[] => splitParts(body.replace(/\r\n/g, '\n')).flatMap((p) => (p.kind === 'ai' ? [p.text] : []))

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
export function localDate(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null
}

const bare = (name: string) => name.replace(/\.[^.]+$/, '')

const noFence = (s: string) => s.replace(/```/g, "'''")

function printValue(value: FieldValue, field: TemplateField, inTitle: boolean, wantName: boolean, format: string | undefined, inAi: boolean): string {
  if (isTable(value)) {
    const grid = tableGrid(value).map((row) => row.map(noFence))
    return inAi ? tableToGfm(grid) : `\`\`\`table\n${serializeCsv(grid)}\n\`\`\``
  }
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
  resolved: Resolved = {},
): { title: string; body: string; caret: number | null; sections: AiSection[] } {
  let caret: number | null = null
  let emptyInTitle = false
  let title = ''
  // `base`: where this piece starts in the output; null sets no caret.
  // `at`: where it starts in `source`, the whole body; null keeps an answer where it is.
  const source = t.body.replace(/\r\n/g, '\n')
  const fill = (piece: string, inTitle: boolean, base: number | null = null, at: number | null = null, inAi = false) => {
    let shift = 0
    /** A table or a Markdown block needs lines of its own; `at` null keeps it where it is. */
    const ownLines = (printed: string, offset: number, length: number) => {
      const start = at! + offset
      const end = source.indexOf('\n', start + length)
      const before = source.slice(source.lastIndexOf('\n', start - 1) + 1, start)
      const after = source.slice(start + length, end < 0 ? undefined : end)
      return `${/\S/.test(before) ? '\n\n' : ''}${printed}${/\S/.test(after) ? '\n\n' : ''}`
    }
    return piece.replace(TOKEN, (match: string, key: string | undefined, name: string | undefined, format: string | undefined, offset: number) => {
      const out = ((): string => {
        if (!key) return '{{'
        const field = t.fields.find((f) => f.key === key)
        if (field) {
          const value = answers[key]
          if (value === undefined || value === '' || (isTable(value) && isBlank(value))) {
            if (inTitle) emptyInTitle = true
            return ''
          }
          const printed = printValue(value, field, inTitle, !!name, format, inAi)
          if (at === null || !(isTable(value) || (field.type === 'longtext' && BLOCK_START.test(printed)))) return printed
          return ownLines(printed, offset, match.length)
        }
        if (name) return match
        if (key === 'date') return format ? formatPattern(now, format) : formatDate(now.getTime())
        if (key === 'time') return formatPattern(now, format || 'HH:mm')
        // A plugin placeholder's result, printed like an answer. Built-in names are reserved.
        const call = format ? `${key}:${format}` : key
        if (Object.prototype.hasOwnProperty.call(resolved, call)) {
          const value = resolved[call]
          if (!value && inTitle) emptyInTitle = true
          return at !== null && BLOCK_START.test(value) ? ownLines(value, offset, match.length) : value
        }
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
  /** A block's cells are filled one by one, so an answer can't add a column or end the block. */
  const fillTable = (block: string, info: string, csv: string) => {
    if (csv.search(TOKEN) < 0 && !csv.includes('\\<<ai:')) return block
    const rows = parseCsv(csv).map((row) => row.map((cell) => noFence(fill(cell.replace(/\\<<ai:/g, '<<ai:'), false))))
    return `\`\`\`table${info}\n${serializeCsv(rows)}\n\`\`\``
  }
  title = fill(t.title.replace(/\r\n/g, '\n'), true).replace(/\s+/g, ' ').trim()
  if (emptyInTitle) title = title.replace(/^[ —–\-:|,]+|[ —–\-:|,]+$/g, '')
  // Split before filling, so an answer can never make a section or a table.
  let body = ''
  const sections: AiSection[] = []
  for (const part of splitParts(source)) {
    if (part.kind === 'ai') {
      sections.push({ at: body.length, instruction: fill(part.text, false, null, part.at, true).trim() })
      body += UNFILLED
    } else if (part.kind === 'table') body += fillTable(part.text, part.info, part.csv)
    else body += fill(part.text, false, body.length, part.at)
  }
  return { title, body, caret, sections }
}

/** Unique keys, escaped placeholders left out. */
export function placeholdersIn(text: string): string[] {
  return [...new Set([...text.matchAll(TOKEN)].flatMap((m) => (m[1] ? [m[1]] : [])))]
}

/** Each distinct `{{name}}` / `{{name:text}}`, escaped ones left out. */
export function placeholderCalls(text: string): { name: string; text: string }[] {
  const calls = new Map<string, { name: string; text: string }>()
  for (const [, name, dotName, format = ''] of text.replace(/\r\n/g, '\n').matchAll(TOKEN)) {
    if (name && !dotName) calls.set(`${name}:${format}`, { name, text: format })
  }
  return [...calls.values()]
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
