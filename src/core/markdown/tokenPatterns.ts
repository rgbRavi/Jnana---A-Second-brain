// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Shared regex *sources* for Jnana's custom note tokens — wikilinks and
// timestamps — consumed by both the read-mode remark plugin (remarkJnana.ts)
// and the live editor's lezer extension (lezerJnana.ts), so the two parsers
// can never silently diverge on what counts as a token.
//
// Exported as sources + factories rather than shared regex instances: a
// regex with the `g` flag carries mutable `lastIndex` state, so handing the
// same instance to two independent consumers risks cross-contaminating
// matches (e.g. one parser's in-progress scan resetting the other's).

export const WIKILINK_SOURCE = '\\[\\[(.*?)\\]\\]'
export const NOTE_EMBED_SOURCE = '!\\[\\[(.*?)\\]\\]'
export const VIDEO_TIMESTAMP_SOURCE = '\\[V(\\d+)::(\\d{2}:\\d{2}:\\d{2})\\]'
export const AUDIO_TIMESTAMP_SOURCE = '\\[A(\\d+)::(\\d{2}:\\d{2}:\\d{2})\\]'
export const SIMPLE_TIMESTAMP_SOURCE = '\\[(\\d{1,2}:\\d{2}(?::\\d{2})?)\\]'
export const DOC_REF_SOURCE = '\\[D(\\d+)::p(\\d+)@([0-9]*\\.?[0-9]+),([0-9]*\\.?[0-9]+)\\]'

/** A fresh global-flagged regex per call, for scanning an entire text node (remark). */
export const wikilinkRegex = (): RegExp => new RegExp(WIKILINK_SOURCE, 'g')
export const noteEmbedRegex = (): RegExp => new RegExp(NOTE_EMBED_SOURCE, 'g')
export const videoTimestampRegex = (): RegExp => new RegExp(VIDEO_TIMESTAMP_SOURCE, 'g')
export const audioTimestampRegex = (): RegExp => new RegExp(AUDIO_TIMESTAMP_SOURCE, 'g')
export const simpleTimestampRegex = (): RegExp => new RegExp(SIMPLE_TIMESTAMP_SOURCE, 'g')
export const docRefRegex = (): RegExp => new RegExp(DOC_REF_SOURCE, 'g')

/** A fresh start-anchored regex per call, for matching at a specific position (lezer). */
export const wikilinkAnchored = (): RegExp => new RegExp('^' + WIKILINK_SOURCE)
export const noteEmbedAnchored = (): RegExp => new RegExp('^' + NOTE_EMBED_SOURCE)
export const videoTimestampAnchored = (): RegExp => new RegExp('^' + VIDEO_TIMESTAMP_SOURCE)
export const audioTimestampAnchored = (): RegExp => new RegExp('^' + AUDIO_TIMESTAMP_SOURCE)
export const simpleTimestampAnchored = (): RegExp => new RegExp('^' + SIMPLE_TIMESTAMP_SOURCE)
export const docRefAnchored = (): RegExp => new RegExp('^' + DOC_REF_SOURCE)

// Paragraph alignment — `[align:center|right|justify|left]` at the start of a
// line's content (left is the default and normally carries no marker). One line
// is one paragraph, as in read-mode (remarkBreaks). The marker goes AFTER any
// heading/list/quote prefix: before `# ` it would stop the line being a heading.
export type TextAlign = 'left' | 'center' | 'right' | 'justify'
export const ALIGN_MARKER_SOURCE = '\\[align:(left|center|right|justify)\\]'
/** Leading block markup of a line (indent, `#`, `>`, list bullet/number, task box) — may be empty. */
export const LINE_PREFIX_SOURCE =
  '^(?:[ \\t]*(?:#{1,6}[ \\t]+|>[ \\t]?|(?:[-*+]|\\d{1,9}[.)])[ \\t]+(?:\\[[ xX]\\][ \\t]+)?))*[ \\t]*'
/** Every aligned line in a document: group 1 = prefix, group 2 = alignment. */
export const lineAlignRegex = (): RegExp => new RegExp(`(${LINE_PREFIX_SOURCE})${ALIGN_MARKER_SOURCE}`, 'gm')
export const alignMarkerAnchored = (): RegExp => new RegExp('^' + ALIGN_MARKER_SOURCE)
