// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The "live preview" visual layer: a ViewPlugin that walks the syntax tree
// (CommonMark + GFM + lezerJnana) on every doc/selection change and builds a
// DecorationSet that hides markdown markers (showing real bold/italic/
// headings/etc. instead) and replaces media/wikilink/timestamp tokens with
// the same React embed components MarkdownLite uses — unless the selection
// is inside that span, in which case raw markdown is left visible for
// editing (Obsidian/Typora's "reveal near cursor" behavior).
//
// Decorations never touch the document text itself — purely a visual
// overlay, computed fresh each time from the current doc + selection.
//
// Scope note: plain `[text](url)` links are intentionally left undecorated
// in v1 (not part of the reported gap — media/bold/headings/wikilinks were);
// list markers (`-`/`1.`) are left visible too, matching most live-preview
// editors. Both can be added later without touching anything else here.

import type { ReactElement, PointerEvent as ReactPointerEvent } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'
import type { Note } from '../../types'
import { mediaWeight, type MediaLayout } from '../../core/mediaLayout'
import type { TableEditMode } from '../../hooks/useComposerOptions'
import type { TableMeta } from '../../core/table'
import {
  audioTimestampAnchored,
  simpleTimestampAnchored,
  noteEmbedAnchored,
  videoTimestampAnchored,
  wikilinkAnchored,
} from '../../core/markdown/tokenPatterns'
import { colorTokenRegex, highlightBackground, highlightTokenRegex, resolveColor } from '../../core/markdown/colors'
import { lineAlignRegex } from '../../core/markdown/tokenPatterns'
import { parseDocRefToken } from '../../core/markdown/pdfRef'
import { DocRefChip } from './DocRefChip'
import {
  AudioEmbed,
  EditorTableWidget,
  ExternalDocLink,
  ImageEmbed,
  PdfEmbed,
  TimestampButton,
  VideoEmbed,
  WikilinkButton,
  YouTubeEmbed,
} from './NoteEmbeds'
import { ResizableMediaFrame } from './ResizableMediaFrame'
import { NoteEmbedBox } from './NoteEmbedBox'
import { WebEmbed } from '../WebEmbed'
import styles from './LiveEditor.module.css'

export interface LiveContext {
  notes: Note[]
  noteId: string
  allowNavigate: boolean
  lazy: boolean
  /** Saved media sizes/alignment, keyed by media_key — see core/mediaLayout.ts. */
  mediaLayout: Map<string, MediaLayout>
  /** Swaps the media line identified by `mediaKey` with the adjacent block above/below.
   *  Stable reference (useCallback []) so widget eq() checks don't recreate on re-renders. */
  moveMedia: (mediaKey: string, direction: 'up' | 'down') => void
  /** Begins a pointer drag to reorder / row-up the media identified by `mediaKey`.
   *  Owned by LiveEditor (it has the EditorView for hit-testing). Stable ref so
   *  widget eq() checks don't recreate the React root on rebuilds. */
  onMediaDragStart: (mediaKey: string, event: ReactPointerEvent) => void
  /** Live width while an embed is being resized, so its row-mates re-share the
   *  line as it grows/shrinks (they read the row total from `mediaLayout`). Stable ref. */
  onMediaResize: (mediaKey: string, layout: MediaLayout) => void
  /** How ```table blocks appear while editing: 'widget' renders a live grid
   *  (via the table StateField below), 'inline' leaves the raw CSV fence. */
  tableEditMode: TableEditMode
  /** Replaces the `occurrence`-th (document-order) ```table block with a new CSV
   *  body + meta (header colour) via a CM6 doc change — keeps the document the
   *  source of truth for in-editor table edits. Stable ref so the widget's eq()
   *  holds (it never appears in the widget's compared props). */
  editTable: (occurrence: number, csv: string, meta: TableMeta) => void
  /** Removes the `occurrence`-th ```table block from the document. Stable ref. */
  deleteTable: (occurrence: number) => void
}

/** Dispatched once `mediaLayout` finishes its (async) load, so decorations
 *  rebuild with the saved sizes even though nothing else about the doc/
 *  selection changed — see LiveEditor.tsx. */
export const forceRebuildMediaLayout = StateEffect.define<void>()

// ── React-mounting widget base ──────────────────────────────────────────
// `eq()` must compare semantic props (not object identity) or CM6 destroys
// and recreates every widget — including video/PDF players — on every
// unrelated keystroke. Concrete widgets just provide props + a render fn.

// The React root lives on the DOM node (a WeakMap), not the widget instance, so
// `updateDOM` — which CM6 calls on the *new* widget with the *old* node — can
// re-render into the existing root instead of tearing it down. The constructor
// is stored alongside so a node is only ever reused for the same widget kind.
const widgetRoots = new WeakMap<HTMLElement, { root: Root; ctor: unknown }>()

/** Static DOM widgets (no props, so every instance is `eq`). */
class RuleWidget extends WidgetType {
  eq(o: WidgetType) { return o instanceof RuleWidget }
  toDOM() { const e = document.createElement('span'); e.className = styles.cmRule; return e }
}
class BulletWidget extends WidgetType {
  eq(o: WidgetType) { return o instanceof BulletWidget }
  toDOM() { const e = document.createElement('span'); e.className = styles.cmBullet; e.textContent = '•'; return e }
}

abstract class ReactWidget<P extends Record<string, unknown>> extends WidgetType {
  constructor(protected readonly props: P) {
    super()
  }
  protected abstract renderWidget(): ReactElement

  eq(other: WidgetType): boolean {
    if (other.constructor !== this.constructor) return false
    const a = this.props
    const b = (other as ReactWidget<P>).props
    const keys = Object.keys(a) as (keyof P)[]
    if (keys.length !== Object.keys(b).length) return false
    return keys.every((k) => a[k] === b[k])
  }

  toDOM(): HTMLElement {
    const dom = document.createElement('span')
    const root = createRoot(dom)
    widgetRoots.set(dom, { root, ctor: this.constructor })
    root.render(this.renderWidget())
    return dom
  }

  // When a decoration rebuild yields a semantically-different widget of the same
  // kind (eq() false), re-render into the SAME DOM node rather than letting CM6
  // recreate it. This preserves scroll position, focus, and media playback across
  // rebuilds — and, crucially, keeps a stateful widget (the inline table grid)
  // mounted so its React state survives its own edits (no jump-to-top / focus
  // loss on every add/insert/resize). `constructor` match guards against reusing
  // one widget kind's node for another.
  updateDOM(dom: HTMLElement): boolean {
    const entry = widgetRoots.get(dom)
    if (!entry || entry.ctor !== this.constructor) return false
    entry.root.render(this.renderWidget())
    return true
  }

  destroy(dom: HTMLElement): void {
    // Deferred: CM6 can call destroy() while React is mid-render (e.g. the
    // editor view being torn down as part of an ancestor unmount), and
    // synchronously unmounting a root in that window triggers a React
    // warning/race. The dom node is already discarded by CM6 either way.
    const entry = widgetRoots.get(dom)
    widgetRoots.delete(dom)
    queueMicrotask(() => entry?.root.unmount())
  }
}

/** Media embeds: like any widget, CM ignores events inside them — except the
 *  right-click, which must reach the editor's `contextmenu` handler so the
 *  menu (image actions, Align row) opens on the embed itself. */
abstract class MediaWidget<P extends Record<string, unknown>> extends ReactWidget<P> {
  ignoreEvent(e: Event): boolean {
    return e.type !== 'contextmenu'
  }
}

class VideoWidget extends MediaWidget<{
  url: string
  index: number
  lazy: boolean
  noteId: string
  mediaKey: string
  layout: MediaLayout | undefined
  moveMedia: LiveContext['moveMedia']
  onMediaDragStart: LiveContext['onMediaDragStart']
  rowSize: number
  rowTotal: number
  onMediaResize: LiveContext['onMediaResize']
}> {
  renderWidget() {
    return (
      <ResizableMediaFrame
        noteId={this.props.noteId}
        mediaKey={this.props.mediaKey}
        layout={this.props.layout}
        onMoveUp={() => this.props.moveMedia(this.props.mediaKey, 'up')}
        onMoveDown={() => this.props.moveMedia(this.props.mediaKey, 'down')}
        onDragStart={(e) => this.props.onMediaDragStart(this.props.mediaKey, e)}
        rowSize={this.props.rowSize}
        rowTotal={this.props.rowTotal}
        onResize={this.props.onMediaResize}
      >
        {(layout) => <VideoEmbed url={this.props.url} videoIndex={this.props.index} lazy={this.props.lazy} layout={layout} />}
      </ResizableMediaFrame>
    )
  }
}

class AudioWidget extends MediaWidget<{
  url: string
  index: number
  noteId: string
  lazy: boolean
  mediaKey: string
  layout: MediaLayout | undefined
  moveMedia: LiveContext['moveMedia']
  onMediaDragStart: LiveContext['onMediaDragStart']
  rowSize: number
  rowTotal: number
  onMediaResize: LiveContext['onMediaResize']
}> {
  renderWidget() {
    return (
      <ResizableMediaFrame
        noteId={this.props.noteId}
        mediaKey={this.props.mediaKey}
        layout={this.props.layout}
        onMoveUp={() => this.props.moveMedia(this.props.mediaKey, 'up')}
        onMoveDown={() => this.props.moveMedia(this.props.mediaKey, 'down')}
        onDragStart={(e) => this.props.onMediaDragStart(this.props.mediaKey, e)}
        rowSize={this.props.rowSize}
        rowTotal={this.props.rowTotal}
        onResize={this.props.onMediaResize}
      >
        {(layout) => (
          <AudioEmbed url={this.props.url} audioIndex={this.props.index} noteId={this.props.noteId} lazy={this.props.lazy} layout={layout} />
        )}
      </ResizableMediaFrame>
    )
  }
}

class YouTubeWidget extends MediaWidget<{
  url: string
  lazy: boolean
  noteId: string
  mediaKey: string
  layout: MediaLayout | undefined
  moveMedia: LiveContext['moveMedia']
  onMediaDragStart: LiveContext['onMediaDragStart']
  rowSize: number
  rowTotal: number
  onMediaResize: LiveContext['onMediaResize']
}> {
  renderWidget() {
    return (
      <ResizableMediaFrame
        noteId={this.props.noteId}
        mediaKey={this.props.mediaKey}
        layout={this.props.layout}
        onMoveUp={() => this.props.moveMedia(this.props.mediaKey, 'up')}
        onMoveDown={() => this.props.moveMedia(this.props.mediaKey, 'down')}
        onDragStart={(e) => this.props.onMediaDragStart(this.props.mediaKey, e)}
        rowSize={this.props.rowSize}
        rowTotal={this.props.rowTotal}
        onResize={this.props.onMediaResize}
      >
        {(layout) => <YouTubeEmbed url={this.props.url} lazy={this.props.lazy} layout={layout} />}
      </ResizableMediaFrame>
    )
  }
}

class PdfWidget extends MediaWidget<{
  url: string
  noteId: string
  pdfIndex: number
  mediaKey: string
  layout: MediaLayout | undefined
  moveMedia: LiveContext['moveMedia']
  onMediaDragStart: LiveContext['onMediaDragStart']
  rowSize: number
  rowTotal: number
  onMediaResize: LiveContext['onMediaResize']
  view: EditorView
}> {
  renderWidget() {
    return (
      <ResizableMediaFrame
        noteId={this.props.noteId}
        mediaKey={this.props.mediaKey}
        layout={this.props.layout}
        onMoveUp={() => this.props.moveMedia(this.props.mediaKey, 'up')}
        onMoveDown={() => this.props.moveMedia(this.props.mediaKey, 'down')}
        onDragStart={(e) => this.props.onMediaDragStart(this.props.mediaKey, e)}
        rowSize={this.props.rowSize}
        rowTotal={this.props.rowTotal}
        onResize={this.props.onMediaResize}
      >
        {(layout) => (
          <PdfEmbed
            url={this.props.url}
            noteId={this.props.noteId}
            lazy={false}
            layout={layout}
            pdfIndex={this.props.pdfIndex}
            onAppendRef={(token) => this.props.view.dispatch(this.props.view.state.replaceSelection(`\n${token}`))}
          />
        )}
      </ResizableMediaFrame>
    )
  }
}

class ImageWidget extends MediaWidget<{
  url: string
  alt: string
  lazy: boolean
  noteId: string
  mediaKey: string
  layout: MediaLayout | undefined
  moveMedia: LiveContext['moveMedia']
  onMediaDragStart: LiveContext['onMediaDragStart']
  rowSize: number
  rowTotal: number
  onMediaResize: LiveContext['onMediaResize']
}> {
  renderWidget() {
    return (
      <ResizableMediaFrame
        noteId={this.props.noteId}
        mediaKey={this.props.mediaKey}
        layout={this.props.layout}
        onMoveUp={() => this.props.moveMedia(this.props.mediaKey, 'up')}
        onMoveDown={() => this.props.moveMedia(this.props.mediaKey, 'down')}
        onDragStart={(e) => this.props.onMediaDragStart(this.props.mediaKey, e)}
        rowSize={this.props.rowSize}
        rowTotal={this.props.rowTotal}
        onResize={this.props.onMediaResize}
      >
        {(layout) => <ImageEmbed url={this.props.url} altText={this.props.alt} lazy={this.props.lazy} fullscreen={false} layout={layout} />}
      </ResizableMediaFrame>
    )
  }
}

// Stable identity: the box's embed chain is empty at the top level (a later task
// threads the real chain through nested embeds).
const NO_CHAIN: string[] = []

// No `notes` prop on purpose: the box reads the notes bridge itself, and a notes
// prop would make eq() fail on every save.
class NoteEmbedWidget extends MediaWidget<{
  inner: string
  hostNoteId: string
  mediaKey: string
  layout: MediaLayout | undefined
  moveMedia: LiveContext['moveMedia']
  onMediaDragStart: LiveContext['onMediaDragStart']
  rowSize: number
  rowTotal: number
  onMediaResize: LiveContext['onMediaResize']
}> {
  renderWidget() {
    return (
      <ResizableMediaFrame
        noteId={this.props.hostNoteId}
        mediaKey={this.props.mediaKey}
        layout={this.props.layout}
        onMoveUp={() => this.props.moveMedia(this.props.mediaKey, 'up')}
        onMoveDown={() => this.props.moveMedia(this.props.mediaKey, 'down')}
        onDragStart={(e) => this.props.onMediaDragStart(this.props.mediaKey, e)}
        rowSize={this.props.rowSize}
        rowTotal={this.props.rowTotal}
        onResize={this.props.onMediaResize}
        resizeHeight
      >
        {(layout) => (
          <NoteEmbedBox inner={this.props.inner} hostNoteId={this.props.hostNoteId} chain={NO_CHAIN} mode="box" editable width={layout?.width} height={layout?.height} />
        )}
      </ResizableMediaFrame>
    )
  }
}

class WebpageWidget extends ReactWidget<{ url: string }> {
  renderWidget() {
    return <WebEmbed url={this.props.url} />
  }
}

class ExternalDocWidget extends ReactWidget<{ name: string; path: string }> {
  renderWidget() {
    return <ExternalDocLink name={this.props.name} path={this.props.path} />
  }
}

class WikilinkWidget extends ReactWidget<{ title: string; notes: Note[]; allowNavigate: boolean; noteId: string }> {
  renderWidget() {
    return <WikilinkButton title={this.props.title} notes={this.props.notes} allowNavigate={this.props.allowNavigate} noteId={this.props.noteId} />
  }
}

class TimestampWidget extends ReactWidget<{
  kind: 'video' | 'audio'
  index: number
  time: string
  onSeek: (kind: 'video' | 'audio', index: number, seconds: number) => void
}> {
  renderWidget() {
    return (
      <TimestampButton kind={this.props.kind} index={this.props.index} time={this.props.time} onSeek={this.props.onSeek} />
    )
  }
}

class DocRefWidget extends ReactWidget<{
  pdfIndex: number
  page: number
  x: number
  y: number
  noteId: string
  content: string
}> {
  renderWidget() {
    return (
      <DocRefChip
        pdfIndex={this.props.pdfIndex}
        page={this.props.page}
        x={this.props.x}
        y={this.props.y}
        noteId={this.props.noteId}
        content={this.props.content}
      />
    )
  }
}

// Block widget for a ```table fence (widget mode). `csv`/`occurrence`/`header`
// are primitives and `editTable` is a stable ref, so eq() holds across rebuilds
// (only a genuine content/colour change recreates it).
class TableWidget extends ReactWidget<{
  csv: string
  occurrence: number
  metaText: string
  editTable: LiveContext['editTable']
  deleteTable: LiveContext['deleteTable']
}> {
  renderWidget() {
    return (
      <EditorTableWidget
        csv={this.props.csv}
        metaText={this.props.metaText}
        onCommit={(csv, meta) => this.props.editTable(this.props.occurrence, csv, meta)}
        onDelete={() => this.props.deleteTable(this.props.occurrence)}
      />
    )
  }
}

// ── Decoration building ──────────────────────────────────────────────────

const HEADING_CLASS: Record<string, string> = {
  ATXHeading1: styles.cmHeading1,
  ATXHeading2: styles.cmHeading2,
  ATXHeading3: styles.cmHeading3,
  ATXHeading4: styles.cmHeading4,
  ATXHeading5: styles.cmHeading5,
  ATXHeading6: styles.cmHeading6,
}

function seekInView(view: EditorView, kind: 'video' | 'audio', index: number, seconds: number): void {
  const attr = kind === 'video' ? 'data-video-index' : 'data-audio-index'
  const wrapper = view.dom.querySelector(`[${attr}="${index}"]`) as HTMLElement | null
  if (!wrapper) return
  const media = wrapper.querySelector(kind) as HTMLMediaElement | null
  if (!media) return
  media.currentTime = seconds
  media.play()
  wrapper.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

/** A value only ever fed to `EditorView.atomicRanges`, which reads from/to. */
const atomicMark = Decoration.mark({})

interface LiveSets {
  decorations: DecorationSet
  /** Embed token spans the caret treats as one object (see `atomicMark`). */
  atomic: DecorationSet
}

function buildDecorations(view: EditorView, context: LiveContext): LiveSets {
  // A plain array (sorted at the end via Decoration.set) rather than a
  // RangeSetBuilder: line-level `text-align` decorations for aligned media sit
  // at their line's start — a position *before* the inline widget that
  // triggered them — so we can't add strictly left-to-right as the builder
  // requires. `add` keeps the existing call sites unchanged.
  const ranges: Range<Decoration>[] = []
  const atomicRanges: Range<Decoration>[] = []
  const builder = {
    add: (from: number, to: number, deco: Decoration) => ranges.push(deco.range(from, to)),
  }
  const state = view.state
  const text = state.doc.toString()
  const selection = state.selection
  // Lines that already carry a media `text-align` decoration — one per line, so
  // a row of several aligned embeds justifies together instead of fighting.
  const alignedLines = new Set<number>()
  const alignLine = (pos: number, alignment: string) => {
    const line = state.doc.lineAt(pos)
    if (alignedLines.has(line.number)) return
    alignedLines.add(line.number)
    ranges.push(Decoration.line({ attributes: { style: `text-align:${alignment}` } }).range(line.from))
  }

  // Strict overlap — NOT `<=`/`>=` — so a collapsed cursor merely touching a
  // construct's boundary (notably position 0 against a construct that starts
  // the document, which is where a freshly-loaded editor's cursor defaults
  // to) doesn't count as "inside" it. The decision is always made against
  // the *whole* construct's span (`from`/`to`), even though only a narrower
  // sub-range (the marker) actually gets hidden — so clicking anywhere in,
  // say, a heading's text (not just on the `#`) reveals that heading's marker.
  const revealed = (from: number, to: number): boolean =>
    selection.ranges.some((r) => r.from < to && r.to > from)

  let videoIndex = 0
  let audioIndex = 0
  let pdfIndex = 0
  // Mirrors remarkJnana.ts's media_key derivation (url + document-order
  // occurrence ordinal) so both renderers agree on which saved layout
  // applies to which embed.
  const mediaKeyOrdinals = new Map<string, number>()
  const nextMediaKey = (url: string): string => {
    const ordinal = mediaKeyOrdinals.get(url) ?? 0
    mediaKeyOrdinals.set(url, ordinal + 1)
    return `${url}#${ordinal}`
  }
  // Note embeds count separately, keyed `[[inner]]#ordinal` (remarkJnana / scanMediaTokens).
  const noteKeyOrdinals = new Map<string, number>()
  const nextNoteKey = (inner: string): string => {
    const k = `[[${inner}]]`
    const ordinal = noteKeyOrdinals.get(k) ?? 0
    noteKeyOrdinals.set(k, ordinal + 1)
    return `${k}#${ordinal}`
  }
  const noteEmbedInner = (from: number, to: number): string | undefined =>
    noteEmbedAnchored().exec(text.slice(from, to))?.[1]

  // Paragraph alignment `[align:…]` (tokenPatterns.ts): justify the line and
  // always hide the marker. Atomic, so Backspace at the start of the text drops
  // the whole marker (back to left) instead of exposing a broken raw token.
  // Scanned before the tree walk so an explicit text alignment wins over a
  // media row's saved one in `alignLine`'s one-per-line dedupe.
  const tree = syntaxTree(state)

  // Shared media rows (mediaRowStyle): each line's embed count + summed weight,
  // in a pre-pass so every widget knows its whole row when it's built. Keys use
  // the same url#ordinal walk as the main pass below (web-page cards excluded).
  const rows = new Map<number, { size: number; total: number }>()
  const rowOrdinals = new Map<string, number>()
  const rowNoteOrdinals = new Map<string, number>()
  tree.iterate({
    enter(ref) {
      if (ref.name === 'JnanaNoteEmbed') {
        const inner = noteEmbedInner(ref.from, ref.to)
        if (inner === undefined) return false
        const k = `[[${inner}]]`
        const ordinal = rowNoteOrdinals.get(k) ?? 0
        rowNoteOrdinals.set(k, ordinal + 1)
        const line = state.doc.lineAt(ref.from).number
        const row = rows.get(line) ?? { size: 0, total: 0 }
        row.size += 1
        row.total += mediaWeight(context.mediaLayout.get(`${k}#${ordinal}`))
        rows.set(line, row)
        return false
      }
      if (ref.name !== 'Image') return undefined
      const marks = ref.node.getChildren('LinkMark')
      const urlNode = ref.node.getChild('URL')
      if (marks.length < 4 || !urlNode) return false
      const url = text.slice(urlNode.from, urlNode.to)
      const ordinal = rowOrdinals.get(url) ?? 0
      rowOrdinals.set(url, ordinal + 1)
      if (text.slice(marks[0].to, marks[1].from) === 'webpage') return false
      const line = state.doc.lineAt(ref.from).number
      const row = rows.get(line) ?? { size: 0, total: 0 }
      row.size += 1
      row.total += mediaWeight(context.mediaLayout.get(`${url}#${ordinal}`))
      rows.set(line, row)
      return false
    },
  })
  const alignRe = lineAlignRegex()
  let am: RegExpExecArray | null
  while ((am = alignRe.exec(text)) !== null) {
    const from = am.index + am[1].length
    const to = am.index + am[0].length
    if (tree.resolveInner(from, 1).name.includes('Code')) continue
    alignLine(from, am[2])
    builder.add(from, to, Decoration.replace({}))
    atomicRanges.push(atomicMark.range(from, to))
  }

  // Block-ID markers (` ^id` ending a line, or `^id` alone on one): dimmed,
  // raw (undimmed) while the selection touches the marker.
  const blockMarkerRe = /(?:^|[ \t])(\^[A-Za-z0-9-]+)$/gm
  let bm: RegExpExecArray | null
  while ((bm = blockMarkerRe.exec(text)) !== null) {
    const from = bm.index + bm[0].length - bm[1].length
    const to = from + bm[1].length
    if (tree.resolveInner(from, 1).name.includes('Code') || revealed(from, to)) continue
    builder.add(from, to, Decoration.mark({ class: styles.blockMarker }))
  }

  syntaxTree(state).iterate({
    enter(ref) {
      const { name, from, to } = ref

      if (name === 'HorizontalRule' || (name === 'ListMark' && ref.node.parent?.parent?.name === 'BulletList')) {
        // Raw text while the caret/selection touches the line.
        const l1 = state.doc.lineAt(from).number
        const l2 = state.doc.lineAt(to).number
        const onLine = selection.ranges.some(
          (r) => state.doc.lineAt(r.from).number <= l2 && state.doc.lineAt(r.to).number >= l1,
        )
        if (!onLine) builder.add(from, to, Decoration.replace({ widget: name === 'HorizontalRule' ? new RuleWidget() : new BulletWidget() }))
        return false
      }

      const heading = HEADING_CLASS[name]
      if (heading) {
        const node: SyntaxNode = ref.node
        const mark = node.getChild('HeaderMark')
        if (mark) {
          let contentStart = mark.to
          while (text[contentStart] === ' ') contentStart++
          if (!revealed(from, to)) builder.add(mark.from, contentStart, Decoration.replace({}))
          builder.add(contentStart, to, Decoration.mark({ class: heading }))
        }
        return false
      }

      if (name === 'StrongEmphasis' || name === 'Emphasis' || name === 'Strikethrough') {
        const node: SyntaxNode = ref.node
        const markName = name === 'Strikethrough' ? 'StrikethroughMark' : 'EmphasisMark'
        const marks = node.getChildren(markName)
        if (marks.length === 2) {
          // Ranges must be added to the builder in increasing `from` order —
          // hide-open, then the content mark, then hide-close (not both hides
          // before the content mark, which would add a smaller `from` late).
          const hide = !revealed(from, to)
          if (hide) builder.add(marks[0].from, marks[0].to, Decoration.replace({}))
          const cls = name === 'StrongEmphasis' ? styles.cmStrong : name === 'Emphasis' ? styles.cmEmphasis : styles.cmStrikethrough
          builder.add(marks[0].to, marks[1].from, Decoration.mark({ class: cls }))
          if (hide) builder.add(marks[1].from, marks[1].to, Decoration.replace({}))
        }
        return false
      }

      if (name === 'InlineCode') {
        const node: SyntaxNode = ref.node
        const marks = node.getChildren('CodeMark')
        if (marks.length === 2) {
          const hide = !revealed(from, to)
          if (hide) builder.add(marks[0].from, marks[0].to, Decoration.replace({}))
          builder.add(marks[0].to, marks[1].from, Decoration.mark({ class: styles.cmInlineCode }))
          if (hide) builder.add(marks[1].from, marks[1].to, Decoration.replace({}))
        }
        return false
      }

      if (name === 'Blockquote') {
        const node: SyntaxNode = ref.node
        const mark = node.getChild('QuoteMark')
        if (mark) {
          let contentStart = mark.to
          if (text[contentStart] === ' ') contentStart++
          if (!revealed(from, to)) builder.add(mark.from, contentStart, Decoration.replace({}))
          // Style content only (not the full from..to, which would tie with
          // the hide range's `from` and rely on an unverified tie-break rule).
          builder.add(contentStart, to, Decoration.mark({ class: styles.cmQuote }))
        } else {
          builder.add(from, to, Decoration.mark({ class: styles.cmQuote }))
        }
        return false
      }

      if (name === 'FencedCode') {
        // A ```table fence is owned by the table StateField in widget mode
        // (it emits the block widget) — skip it here so an inline code mark
        // never overlaps that block replace. In inline mode we style it as
        // code like any other fence.
        if (context.tableEditMode === 'widget') {
          const info = ref.node.getChild('CodeInfo')
          const trimmed = info ? text.slice(info.from, info.to).trim() : ''
          if (trimmed === 'table' || trimmed.startsWith('table ')) return false
        }
        builder.add(from, to, Decoration.mark({ class: styles.cmInlineCode }))
        return false
      }

      if (name === 'JnanaNoteEmbed') {
        const inner = noteEmbedInner(from, to)
        if (inner === undefined) return false
        // Keep the counter in step even while revealed as raw text.
        const mediaKey = nextNoteKey(inner)
        if (revealed(from, to)) return false
        const layout = context.mediaLayout.get(mediaKey)
        atomicRanges.push(atomicMark.range(from, to))
        if (layout?.alignment) alignLine(from, layout.alignment)
        const { size: rowSize, total: rowTotal } = rows.get(state.doc.lineAt(from).number) ?? { size: 1, total: 0 }
        builder.add(from, to, Decoration.replace({
          widget: new NoteEmbedWidget({ inner, hostNoteId: context.noteId, mediaKey, layout, moveMedia: context.moveMedia, onMediaDragStart: context.onMediaDragStart, rowSize, rowTotal, onMediaResize: context.onMediaResize }),
        }))
        return false
      }

      if (name === 'Image') {
        const node: SyntaxNode = ref.node
        const marks = node.getChildren('LinkMark')
        const urlNode = node.getChild('URL')
        if (marks.length < 4 || !urlNode) return false
        const alt = text.slice(marks[0].to, marks[1].from)
        const url = text.slice(urlNode.from, urlNode.to)
        // Computed unconditionally (matches remarkJnana.ts incrementing for
        // every image node regardless of alt type) so both renderers agree.
        const mediaKey = nextMediaKey(url)
        const layout = context.mediaLayout.get(mediaKey)

        // An embed is one object, not a string of characters, so — unlike every
        // other construct here — it is NOT gated on `revealed`: it stays a
        // widget even while the selection covers it (dragging across an image
        // used to flip it back to raw `![alt](url)` mid-gesture). Its span also
        // goes into `EditorView.atomicRanges`, so the arrow keys step over the
        // embed rather than crawling through hidden markup, and Backspace or
        // Delete takes the whole token — a one-character delete would break the
        // parse and leave the raw markdown on screen. Nothing reveals the token
        // now, which is consistent: being atomic, it was never editable inline.
        atomicRanges.push(atomicMark.range(from, to))

        // Justify the whole line (row) for a saved alignment instead of forcing
        // the embed onto its own line — only while it's rendered as a widget.
        const applyAlign = () => { if (layout?.alignment) alignLine(from, layout.alignment) }
        const drag = context.onMediaDragStart
        const { size: rowSize, total: rowTotal } = rows.get(state.doc.lineAt(from).number) ?? { size: 1, total: 0 }
        const onMediaResize = context.onMediaResize

        if (alt === 'video') {
          const idx = videoIndex++
          applyAlign()
          builder.add(from, to, Decoration.replace({
            widget: new VideoWidget({ url, index: idx, lazy: context.lazy, noteId: context.noteId, mediaKey, layout, moveMedia: context.moveMedia, onMediaDragStart: drag, rowSize, rowTotal, onMediaResize }),
          }))
        } else if (alt === 'audio') {
          const idx = audioIndex++
          applyAlign()
          builder.add(from, to, Decoration.replace({
            widget: new AudioWidget({ url, index: idx, noteId: context.noteId, lazy: context.lazy, mediaKey, layout, moveMedia: context.moveMedia, onMediaDragStart: drag, rowSize, rowTotal, onMediaResize }),
          }))
        } else if (alt === 'youtube') {
          applyAlign()
          builder.add(from, to, Decoration.replace({
            widget: new YouTubeWidget({ url, lazy: context.lazy, noteId: context.noteId, mediaKey, layout, moveMedia: context.moveMedia, onMediaDragStart: drag, rowSize, rowTotal, onMediaResize }),
          }))
        } else if (alt === 'pdf') {
          const idx = pdfIndex++
          applyAlign()
          builder.add(from, to, Decoration.replace({
            widget: new PdfWidget({ url, noteId: context.noteId, pdfIndex: idx, mediaKey, layout, moveMedia: context.moveMedia, onMediaDragStart: drag, rowSize, rowTotal, onMediaResize, view }),
          }))
        } else if (alt === 'webpage') {
          builder.add(from, to, Decoration.replace({ widget: new WebpageWidget({ url }) }))
        } else {
          applyAlign()
          builder.add(from, to, Decoration.replace({
            widget: new ImageWidget({ url, alt, lazy: context.lazy, noteId: context.noteId, mediaKey, layout, moveMedia: context.moveMedia, onMediaDragStart: drag, rowSize, rowTotal, onMediaResize }),
          }))
        }
        return false
      }

      if (name === 'Link') {
        const node: SyntaxNode = ref.node
        const marks = node.getChildren('LinkMark')
        const urlNode = node.getChild('URL')
        if (marks.length < 4 || !urlNode) return false
        const url = text.slice(urlNode.from, urlNode.to)
        if (url.startsWith('external://') && !revealed(from, to)) {
          const name_ = text.slice(marks[0].to, marks[1].from)
          builder.add(from, to, Decoration.replace({
            widget: new ExternalDocWidget({ name: name_, path: decodeURIComponent(url.replace('external://', '')) }),
          }))
        }
        return false
      }

      if (name === 'JnanaWikilink') {
        if (!revealed(from, to)) {
          const match = wikilinkAnchored().exec(text.slice(from, to))
          const title = match?.[1]?.trim() ?? ''
          builder.add(from, to, Decoration.replace({
            widget: new WikilinkWidget({ title, notes: context.notes, allowNavigate: context.allowNavigate, noteId: context.noteId }),
          }))
        }
        return false
      }

      if (name === 'JnanaTimestamp') {
        if (!revealed(from, to)) {
          const raw = text.slice(from, to)
          let kind: 'video' | 'audio' = 'video'
          let index = 0
          let time = ''
          const v = videoTimestampAnchored().exec(raw)
          const a = audioTimestampAnchored().exec(raw)
          const s = simpleTimestampAnchored().exec(raw)
          if (v) {
            kind = 'video'
            index = Number(v[1])
            time = v[2]
          } else if (a) {
            kind = 'audio'
            index = Number(a[1])
            time = a[2]
          } else if (s) {
            kind = 'video'
            index = 0
            time = s[1]
          }
          builder.add(from, to, Decoration.replace({
            widget: new TimestampWidget({ kind, index, time, onSeek: (k, i, sec) => seekInView(view, k, i, sec) }),
          }))
        }
        return false
      }

      if (name === 'JnanaDocRef') {
        if (!revealed(from, to)) {
          const parsed = parseDocRefToken(text.slice(from, to))
          if (parsed) {
            builder.add(from, to, Decoration.replace({
              widget: new DocRefWidget({
                pdfIndex: parsed.index,
                page: parsed.page,
                x: parsed.x,
                y: parsed.y,
                noteId: context.noteId,
                content: text,
              }),
            }))
          }
        }
        return false
      }

      return undefined
    },
  })

  // Colour `[c:NAME]text[/c]` and highlight `[h:NAME]text[/h]` tokens aren't
  // Lezer nodes (they're plain text to the markdown grammar), so scan the raw
  // doc for them separately. When the cursor is outside the token we hide the
  // open/close markers (replace) and style the inner run (mark). The two marker
  // ranges sit at the token edges, so they never overlap an inner media/wikilink
  // *replace* widget; the *mark* may overlap other marks/widgets freely, so this
  // can't throw. (The `open`/`close` markers are the same length for both — a
  // 3-char prefix `[x:` + NAME + `]`, and a 4-char closer.)
  const colorScans: { re: RegExp; style: (resolved: string) => string }[] = [
    { re: colorTokenRegex(), style: (c) => `color:${c}` },
    { re: highlightTokenRegex(), style: (c) => `background-color:${highlightBackground(c)};border-radius:0.2em` },
  ]
  for (const { re, style } of colorScans) {
    let cm: RegExpExecArray | null
    while ((cm = re.exec(text)) !== null) {
      const from = cm.index
      const to = from + cm[0].length
      const resolved = resolveColor(cm[1])
      if (!resolved || revealed(from, to)) continue
      const innerFrom = from + `[c:${cm[1]}]`.length
      const innerTo = to - 4
      builder.add(from, innerFrom, Decoration.replace({}))
      if (innerFrom < innerTo) {
        builder.add(innerFrom, innerTo, Decoration.mark({ attributes: { style: style(resolved) } }))
      }
      builder.add(innerTo, to, Decoration.replace({}))
    }
  }

  return { decorations: Decoration.set(ranges, true), atomic: Decoration.set(atomicRanges, true) }
}

// ── Table block widgets (StateField) ──────────────────────────────────────
// Block-level / line-crossing decorations can't be provided by a ViewPlugin
// (CM6 throws) — a ```table fence spans multiple lines, so its widget lives in
// a StateField. Rebuilds on doc/selection change (for reveal-near-cursor) and
// on `forceRebuildTables` (dispatched when the tableEditMode setting toggles,
// which isn't a doc/selection change).

/** Nudge the table StateField to recompute after the tableEditMode setting
 *  changes — mirrors forceRebuildMediaLayout for the async media-layout load. */
export const forceRebuildTables = StateEffect.define<void>()

function buildTableDecorations(state: EditorState, context: LiveContext): DecorationSet {
  if (context.tableEditMode !== 'widget') return Decoration.none
  const ranges: Range<Decoration>[] = []
  const text = state.doc.toString()
  const selection = state.selection
  const revealed = (from: number, to: number): boolean =>
    selection.ranges.some((r) => r.from < to && r.to > from)

  // Count every table fence in document order so `occurrence` stays stable even
  // for a block the cursor is currently revealing (no widget) — matches
  // remarkJnana's tableIndex and replaceTableBlock's ordering.
  let tableIndex = 0
  syntaxTree(state).iterate({
    enter(ref) {
      if (ref.name !== 'FencedCode') return undefined
      const node: SyntaxNode = ref.node
      const info = node.getChild('CodeInfo')
      // CodeInfo is the whole info string ('table header=indigo'); check the
      // first word, then parse the rest for the header colour.
      const infoText = info ? text.slice(info.from, info.to) : ''
      const trimmed = infoText.trim()
      if (trimmed !== 'table' && !trimmed.startsWith('table ')) return false
      const metaText = trimmed.slice('table'.length) // presentation options, parsed by the widget
      const occurrence = tableIndex++
      const bodyNode = node.getChild('CodeText')
      const csv = bodyNode ? text.slice(bodyNode.from, bodyNode.to) : ''
      // Snap to whole lines — block replace decorations must align to line
      // boundaries.
      const bFrom = state.doc.lineAt(ref.from).from
      const bTo = state.doc.lineAt(ref.to).to
      if (!revealed(bFrom, bTo)) {
        ranges.push(
          Decoration.replace({
            widget: new TableWidget({ csv, occurrence, metaText, editTable: context.editTable, deleteTable: context.deleteTable }),
            block: true,
          }).range(bFrom, bTo),
        )
      }
      return false
    },
  })
  return Decoration.set(ranges, true)
}

export function tableDecorationsField(contextRef: { current: LiveContext }) {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildTableDecorations(state, contextRef.current)
    },
    update(deco, tr) {
      if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(forceRebuildTables))) {
        return buildTableDecorations(tr.state, contextRef.current)
      }
      return deco.map(tr.changes)
    },
    provide: (f) => EditorView.decorations.from(f),
  })
}

export function liveDecorations(contextRef: { current: LiveContext }) {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      atomic: DecorationSet
      constructor(view: EditorView) {
        const sets = buildDecorations(view, contextRef.current)
        this.decorations = sets.decorations
        this.atomic = sets.atomic
      }
      update(update: ViewUpdate) {
        const forced = update.transactions.some((tr) => tr.effects.some((e) => e.is(forceRebuildMediaLayout)))
        if (update.docChanged || update.selectionSet || forced) {
          const sets = buildDecorations(update.view, contextRef.current)
          this.decorations = sets.decorations
          this.atomic = sets.atomic
        }
      }
    },
    {
      decorations: (v) => v.decorations,
      // Cursor motion and character deletion treat each embed as one unit.
      provide: (p) => EditorView.atomicRanges.of((view) => view.plugin(p)?.atomic ?? Decoration.none),
    },
  )
  return plugin
}
