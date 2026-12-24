// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The slash-command registry + detection, kept pure (no CM6/React deps) so the
// menu is unit-testable and LiveEditor only has to map an `action` onto the
// imperative helper it already owns. The `/query` is real document text — see
// LiveEditor's slash wiring — so detection just reads the current line.

import type { FormatKind } from './format'
import { COLOR_PALETTE } from './colors'

/** Where a slash-insert command routes: reuse LiveEditor's existing helpers. */
export type ImportWhich = 'image' | 'video' | 'audio' | 'document' | 'youtube' | 'webpage'

export type SlashAction =
  | { kind: 'format'; format: FormatKind }
  | { kind: 'insert'; markdown: string }
  | { kind: 'import'; which: ImportWhich }
  // Insert `[[]]` and open the note-picker between the brackets.
  | { kind: 'wikilink' }
  // Insert `![[]]` and open the note-picker between the inner brackets.
  | { kind: 'embed-note' }
  // Wrap the selection (or drop an empty span ready to type) in a colour /
  // highlight token — routes to LiveEditor's applyColor/applyHighlight helper.
  | { kind: 'color'; variant: 'color' | 'highlight'; color: string }
  // Open the grid editor and insert a new ```table block on save.
  | { kind: 'table' }
  // Open the template picker; the chosen template's body goes in at the caret.
  | { kind: 'template' }

export interface SlashCommand {
  id: string
  label: string
  icon: string
  /** Extra match terms beyond the label (e.g. 'h1' for Heading 1). */
  keywords: string[]
  group: 'Format' | 'Insert' | 'Text colour' | 'Highlight'
  action: SlashAction
}

/** Declarative registry — group order here is the display + filter order. */
export const SLASH_COMMANDS: SlashCommand[] = [
  // Format
  { id: 'h1', label: 'Heading 1', icon: 'H1', keywords: ['heading', 'title', 'h1'], group: 'Format', action: { kind: 'format', format: 'h1' } },
  { id: 'h2', label: 'Heading 2', icon: 'H2', keywords: ['heading', 'subtitle', 'h2'], group: 'Format', action: { kind: 'format', format: 'h2' } },
  { id: 'ul', label: 'Bullet list', icon: '•', keywords: ['bullet', 'unordered', 'list', 'ul'], group: 'Format', action: { kind: 'format', format: 'ul' } },
  { id: 'ol', label: 'Numbered list', icon: '1.', keywords: ['numbered', 'ordered', 'list', 'ol'], group: 'Format', action: { kind: 'format', format: 'ol' } },
  { id: 'quote', label: 'Quote', icon: '❝', keywords: ['blockquote', 'quote'], group: 'Format', action: { kind: 'format', format: 'quote' } },
  { id: 'codeblock', label: 'Code block', icon: '{ }', keywords: ['code', 'fence', 'block'], group: 'Format', action: { kind: 'format', format: 'codeblock' } },
  { id: 'bold', label: 'Bold', icon: 'B', keywords: ['strong', 'bold'], group: 'Format', action: { kind: 'format', format: 'bold' } },
  { id: 'italic', label: 'Italic', icon: 'I', keywords: ['emphasis', 'italic'], group: 'Format', action: { kind: 'format', format: 'italic' } },
  { id: 'code', label: 'Inline code', icon: '`', keywords: ['code', 'monospace', 'inline'], group: 'Format', action: { kind: 'format', format: 'code' } },

  // Insert
  { id: 'wikilink', label: 'Link to note', icon: '🔗', keywords: ['link', 'wikilink', 'note', 'connect', 'reference'], group: 'Insert', action: { kind: 'wikilink' } },
  { id: 'embed-note', label: 'Embed note', icon: '🧩', keywords: ['embed', 'transclude', 'note'], group: 'Insert', action: { kind: 'embed-note' } },
  { id: 'divider', label: 'Divider', icon: '―', keywords: ['divider', 'rule', 'separator', 'hr'], group: 'Insert', action: { kind: 'insert', markdown: '\n\n---\n\n' } },
  { id: 'template', label: 'Template', icon: '📋', keywords: ['template', 'form', 'lecture', 'meeting'], group: 'Insert', action: { kind: 'template' } },
  { id: 'table', label: 'Table', icon: '▦', keywords: ['table', 'grid', 'csv', 'spreadsheet', 'row', 'column'], group: 'Insert', action: { kind: 'table' } },
  { id: 'image', label: 'Image', icon: '📷', keywords: ['image', 'picture', 'photo'], group: 'Insert', action: { kind: 'import', which: 'image' } },
  { id: 'video', label: 'Video', icon: '🎬', keywords: ['video', 'movie', 'clip'], group: 'Insert', action: { kind: 'import', which: 'video' } },
  { id: 'audio', label: 'Audio', icon: '🎵', keywords: ['audio', 'sound', 'music'], group: 'Insert', action: { kind: 'import', which: 'audio' } },
  { id: 'document', label: 'Document / File', icon: '📄', keywords: ['document', 'file', 'pdf', 'doc'], group: 'Insert', action: { kind: 'import', which: 'document' } },
  { id: 'youtube', label: 'YouTube embed', icon: '▶️', keywords: ['youtube', 'video', 'embed'], group: 'Insert', action: { kind: 'import', which: 'youtube' } },
  { id: 'webpage', label: 'Web page', icon: '🌐', keywords: ['web', 'page', 'link', 'url', 'bookmark'], group: 'Insert', action: { kind: 'import', which: 'webpage' } },

  // Text colour / Highlight — one row per palette swatch (generated from the same
  // COLOR_PALETTE the toolbar uses). Applied to the selection, or an empty span
  // ready to type into when there's none.
  ...COLOR_PALETTE.map((c): SlashCommand => ({
    id: `color-${c.name}`,
    label: `${c.label} text`,
    icon: '🎨',
    keywords: ['colour', 'color', 'text', c.name],
    group: 'Text colour',
    action: { kind: 'color', variant: 'color', color: c.name },
  })),
  ...COLOR_PALETTE.map((c): SlashCommand => ({
    id: `highlight-${c.name}`,
    label: `${c.label} highlight`,
    icon: '🖍️',
    keywords: ['highlight', 'mark', 'marker', c.name],
    group: 'Highlight',
    action: { kind: 'color', variant: 'highlight', color: c.name },
  })),
]

/**
 * Detect an active slash context at `cursor`. Returns the `/`'s document offset
 * and the query typed after it, or null. A context is active only when the `/`
 * is at line start or preceded by whitespace and the run after it (up to the
 * cursor) has no whitespace — so `http://…` and mid-word `/` never trigger.
 * The caller is responsible for having verified the selection is empty.
 */
export function detectSlashContext(doc: string, cursor: number): { from: number; query: string } | null {
  if (cursor < 1 || cursor > doc.length) return null
  // Walk back from the cursor over non-whitespace to find the run's start.
  let i = cursor
  while (i > 0 && !/\s/.test(doc[i - 1])) i--
  // `i` is the start of the current word-run; it must begin with `/`.
  if (doc[i] !== '/') return null
  // The char before `/` must be start-of-doc, a newline, or whitespace.
  if (i > 0 && !/\s/.test(doc[i - 1])) return null
  return { from: i, query: doc.slice(i + 1, cursor) }
}

/**
 * Filter the registry by a case-insensitive match over label + keywords,
 * preserving the registry's group/definition order. An empty query returns all.
 * `hidden`: command ids this editor doesn't offer.
 */
export function filterSlashCommands(query: string, hidden: readonly string[] = []): SlashCommand[] {
  const q = query.trim().toLowerCase()
  const offered = hidden.length ? SLASH_COMMANDS.filter((c) => !hidden.includes(c.id)) : SLASH_COMMANDS
  if (!q) return offered
  return offered.filter(
    (c) => c.label.toLowerCase().includes(q) || c.keywords.some((k) => k.toLowerCase().includes(q)),
  )
}
