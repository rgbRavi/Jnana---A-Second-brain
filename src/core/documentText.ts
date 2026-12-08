// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Plain text out of a DOCX or ODT without Pandoc. Both are zips of XML: Rust hands
// over the main XML part (`read_document_xml`) and this walks it. Text only: no
// images, headers/footers, or styling.
// ponytail: footnotes are skipped and every list is bulleted (numbering lives in a
// separate part); read those parts too if someone needs them.

interface Block {
  text: string
  /** List items and table rows sit on consecutive lines; paragraphs get a gap. */
  tight: boolean
}

/** Elements whose text isn't part of the document body (properties, field codes,
 *  deleted text, comments, notes, and the duplicate of a text box for old Word). */
const SKIP = new Set([
  'pPr', 'rPr', 'trPr', 'tcPr', 'tblPr', 'sectPr', 'instrText', 'delText', 'Fallback',
  'annotation', 'tracked-changes', 'note', 'sequence-decls', 'automatic-styles', 'font-face-decls', 'scripts',
])

const named = (el: Element, name: string) => Array.from(el.children).find((c) => c.localName === name)
const attr = (el: Element, name: string) => Array.from(el.attributes).find((a) => a.localName === name)?.value

function inline(el: Element, odt: boolean): string {
  let out = ''
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 3 /* text */) {
      // DOCX keeps text in <w:t>; ODT has it anywhere, with XML line breaks as spaces.
      if (odt) out += (node.nodeValue ?? '').replace(/\s+/g, ' ')
      else if (el.localName === 't') out += node.nodeValue ?? ''
      continue
    }
    if (node.nodeType !== 1 /* element */) continue
    const child = node as Element
    if (SKIP.has(child.localName)) continue
    switch (child.localName) {
      case 'tab': out += '\t'; break
      case 'br': case 'cr': case 'line-break': out += '\n'; break
      case 'noBreakHyphen': out += '-'; break
      case 's': out += ' '.repeat(Number(attr(child, 'c') ?? 1)); break
      case 'p': out += `\n${inline(child, odt)}`; break // a text box inside a paragraph
      default: out += inline(child, odt)
    }
  }
  return out
}

/** A row's cells, including ones wrapped in a content control (forms). */
function cells(row: Element): Element[] {
  return Array.from(row.children).flatMap((c) =>
    c.localName === 'tc' || c.localName === 'table-cell' ? [c] : SKIP.has(c.localName) ? [] : cells(c),
  )
}

function blocks(el: Element, odt: boolean, depth: number): Block[] {
  return Array.from(el.children).flatMap((child): Block[] => {
    if (SKIP.has(child.localName)) return []
    if (child.localName === 'p' || child.localName === 'h') {
      const text = inline(child, odt).trim()
      if (!text) return []
      const props = named(child, 'pPr')
      const num = props && named(props, 'numPr')
      const level = num && named(num, 'ilvl')
      const indent = num ? Number((level && attr(level, 'val')) ?? 0) : depth - 1
      return [indent >= 0 ? { text: `${'  '.repeat(indent)}- ${text}`, tight: true } : { text, tight: false }]
    }
    if (child.localName === 'tr' || child.localName === 'table-row') {
      const row = cells(child).map((c) => blocks(c, odt, 0).map((b) => b.text.replace(/\n/g, ' ')).join(' '))
      return row.some(Boolean) ? [{ text: row.join(' | '), tight: true }] : []
    }
    return blocks(child, odt, child.localName === 'list' ? depth + 1 : depth)
  })
}

/** Plain text of a DOCX `word/document.xml` or an ODT `content.xml`. */
export function documentXmlToText(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('The document is damaged.')
  const odt = doc.documentElement.localName === 'document-content'
  return blocks(doc.documentElement, odt, 0).reduce(
    (out, b, i, all) => out + (i === 0 ? '' : b.tight && all[i - 1].tight ? '\n' : '\n\n') + b.text,
    '',
  )
}
