// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project
import type { LinkPart } from './wikilinks'

export interface Slice {
  from: number
  to: number
  editFrom: number
  editTo: number
  marker?: string
}

interface Line { start: number, end: number, text: string, inFence: boolean }

const HEADING = /^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/
const ALIGN = /^\[align:(?:left|center|right|justify)\]\s*/
const MARKER_END = /[ \t]\^([A-Za-z0-9-]+)$/
const MARKER_LINE = /^\^([A-Za-z0-9-]+)$/
const FENCE = /^ {0,3}(```|~~~)/
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/
const OWN_LINE_KIND = /^(?:\s*(?:[-*+]|\d+[.)])\s|>|\||\s{0,3}(?:```|~~~))/

/** Split on \n; fence delimiter lines and their contents are flagged inFence. */
function lines(content: string): Line[] {
  const out: Line[] = []
  let pos = 0
  let fence: string | null = null
  for (const text of content.split('\n')) {
    const m = FENCE.exec(text)
    let inFence = fence !== null
    if (m) {
      if (fence === null) {
        fence = m[1]
        inFence = true
      } else if (m[1] === fence) fence = null // closing line stays inFence
    }
    out.push({ start: pos, end: pos + text.length, text, inFence })
    pos += text.length + 1
  }
  return out
}

/** Heading text (alignment marker stripped) and level, or null. */
function heading(l: Line): { text: string, level: number } | null {
  const m = l.inFence ? null : HEADING.exec(l.text)
  return m ? { text: m[2].replace(ALIGN, ''), level: m[1].length } : null
}

interface Block extends Slice { id?: string }

function withMarker(from: number, to: number, last: Line, prevEnd: number | null): Block {
  const own = prevEnd !== null ? MARKER_LINE.exec(last.text) : null
  const inl = !own && !last.inFence ? MARKER_END.exec(last.text) : null
  const b: Block = { from, to, editFrom: from, editTo: to }
  if (own) {
    b.editTo = prevEnd as number
    b.id = own[1]
    b.marker = '\n^' + own[1]
  } else if (inl) {
    b.editTo = to - inl[0].length
    b.id = inl[1]
    b.marker = ' ^' + inl[1]
  }
  return b
}

/** Paragraphs / quotes / tables / fences are runs of non-blank non-heading lines; list items are blocks of their own. */
function blocks(content: string): Block[] {
  const ls = lines(content)
  const out: Block[] = []
  let i = 0
  while (i < ls.length) {
    if ((ls[i].text.trim() === '' && !ls[i].inFence) || heading(ls[i])) {
      i++
      continue
    }
    let j = i
    while (j + 1 < ls.length && (ls[j + 1].inFence || (ls[j + 1].text.trim() !== '' && !heading(ls[j + 1])))) j++
    const last = ls[j]
    const wholeMarked = j > i && MARKER_LINE.test(last.text)
    if (!wholeMarked && !ls[i].inFence && LIST_ITEM.test(ls[i].text)) {
      let s = i
      while (s <= j) {
        let e = s
        while (e + 1 <= j && !LIST_ITEM.test(ls[e + 1].text)) e++
        out.push(withMarker(ls[s].start, ls[e].end, ls[e], null))
        s = e + 1
      }
    } else {
      out.push(withMarker(ls[i].start, last.end, last, j > i ? ls[j - 1].end : null))
    }
    i = j + 1
  }
  return out
}

export function listHeadings(content: string): { text: string, level: number }[] {
  return lines(content).flatMap((l) => {
    const h = heading(l)
    return h ? [h] : []
  })
}

export function listBlocks(content: string): { id?: string, preview: string, from: number, to: number }[] {
  return blocks(content).map((b) => ({
    ...(b.id ? { id: b.id } : {}),
    preview: content.slice(b.editFrom, b.editTo).slice(0, 80),
    from: b.from,
    to: b.to,
  }))
}

export function findSlice(content: string, part: LinkPart | undefined): Slice | null {
  if (!part) return { from: 0, to: content.length, editFrom: 0, editTo: content.length }
  if ('blockId' in part) {
    const b = blocks(content).find((x) => x.id === part.blockId)
    if (!b) return null
    const { id: _id, ...s } = b
    return s
  }
  const want = part.heading.trim().toLowerCase()
  const ls = lines(content)
  const hi = ls.findIndex((l) => heading(l)?.text.trim().toLowerCase() === want)
  if (hi < 0) return null
  const level = heading(ls[hi])!.level
  let end = ls.length
  for (let k = hi + 1; k < ls.length; k++) {
    const h = heading(ls[k])
    if (h && h.level <= level) {
      end = k
      break
    }
  }
  while (end - 1 > hi && ls[end - 1].text.trim() === '') end-- // trailing blank lines stay outside
  const to = ls[end - 1].end
  const editFrom = end - 1 > hi ? ls[hi + 1].start : to
  return { from: ls[hi].start, to, editFrom, editTo: to }
}

export function replaceSlice(content: string, part: LinkPart | undefined, newText: string): string | null {
  const s = findSlice(content, part)
  if (!s) return null
  // empty section body: editFrom sits at the heading's line end, so open a new line
  const lead = part && 'heading' in part && s.editFrom === s.editTo && newText && content[s.editFrom - 1] !== '\n' ? '\n' : ''
  return content.slice(0, s.editFrom) + lead + newText + (s.marker ?? '') + content.slice(s.editTo + (s.marker?.length ?? 0))
}

export function newBlockId(existing: Set<string>, rand: () => number = Math.random): string {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789'
  for (;;) {
    let id = ''
    for (let i = 0; i < 6; i++) id += abc[Math.floor(rand() * abc.length)]
    if (!existing.has(id)) return id
  }
}

export function addBlockId(content: string, block: { from: number, to: number }): { content: string, id: string } {
  const id = newBlockId(new Set(listBlocks(content).flatMap((b) => (b.id ? [b.id] : []))))
  const text = content.slice(block.from, block.to)
  const ownLine = text.includes('\n') && OWN_LINE_KIND.test(text)
  return { content: content.slice(0, block.to) + (ownLine ? '\n^' : ' ^') + id + content.slice(block.to), id }
}
