// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// A live, Obsidian/Typora-style markdown editor: a thin React wrapper around
// a vanilla CodeMirror 6 EditorView. The stored value is always the literal
// markdown string — CM6 decorations (see LiveEditor.decorations.tsx) are a
// pure visual overlay that never touches it, so every other consumer of note
// content (export, tags, AI chunking, search, Rust sync_links) keeps reading
// exactly what's typed, unchanged.
//
// The EditorView is created once and never torn down/rebuilt on parent
// re-renders — callbacks are read through refs so a fresh inline arrow from
// the parent doesn't reset cursor/undo history.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { EditorSelection, EditorState, type Text } from '@codemirror/state'
import { EditorView, keymap, placeholder as placeholderExt } from '@codemirror/view'
import { search, searchKeymap } from '@codemirror/search'
import { defaultKeymap, history, historyKeymap, isolateHistory } from '@codemirror/commands'
import { commonmarkLanguage, markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { writeText, readText } from '@tauri-apps/plugin-clipboard-manager'
import { copyImage, readClipboardImage } from '../../lib/clipboardImage'
import { DEFAULT_VAULT_ID, type Note } from '../../types'
import { getActiveVaultId } from '../../hooks/useVaults'
import { applyColor, applyFormat, applyHighlight, escapeMarkdownText, mediaRemovalRange, minimalChange, moveMediaBlock, rearrangeMedia, scanMediaTokens, type FormatKind, type MediaPlacement } from '../../core/markdown/format'
import { COLOR_PALETTE } from '../../core/markdown/colors'
import { lezerJnana } from '../../core/markdown/lezerJnana'
import { getMediaLayout, setMediaLayoutDebounced, type MediaLayout } from '../../core/mediaLayout'
import type { ComposerToolbarProps } from '../../hooks/useComposer'
import type { AttachmentKind } from '../../hooks/useNoteAttachments'
import { DOCUMENT_EXTENSIONS, extensionOf } from '../../core/media/classify'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { showPromptDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'
import { ContextMenu, type MenuItem } from '../ContextMenu'
import { ALIGN_BUTTONS } from './FormatToolbar'
import { TableSizePicker } from './TableSizePicker'
import { tableBlockRange, buildTableBlock, emptyCsv, type TableMeta } from '../../core/table'
import { useComposerOptions } from '../../hooks/useComposerOptions'
import { SlashMenu } from './SlashMenu'
import { WikilinkMenu, buildWikilinkItems, type WikilinkItem } from './WikilinkMenu'
import { detectSlashContext, filterSlashCommands, type SlashCommand } from '../../core/markdown/slashCommands'
import { openTemplates } from '../templates/templateUiStore'
import { detectWikilinkContext, parseWikilink } from '../../core/markdown/wikilinks'
import { liveDecorations, tableDecorationsField, forceRebuildMediaLayout, forceRebuildTables, type LiveContext } from './LiveEditor.decorations'
import styles from './LiveEditor.module.css'
import { eventBus } from '../../lib/eventBus'
import { noteDisplayTitle } from '../../lib/noteTypes'
import { resolveNoteByTitle } from '../../core/markdown/wikilinks'
import { openNoteAt } from '../../lib/pendingNotePart'
import { heldBy } from '../../lib/noteEditHolds'
import { getNotesApi } from '../../lib/notesBridge'
import { addBlockId, listBlocks } from '../../core/markdown/noteSlices'
import { wikilinkRegex } from '../../core/markdown/tokenPatterns'
import { splitWorkingBeside } from '../../views/notes/working/useWorkingLayout'
import { ImageLightbox } from '../media/ImageLightbox'
import { assetUrl } from '../../core/notes'

/**
 * Clipboard MIME type -> the kind we store a pasted file as, or null to leave
 * the paste to CM6. Only these four have a bytes-only import path; a document
 * needs an on-disk path (LibreOffice/pandoc conversion, `external://` chips),
 * which the clipboard doesn't give us.
 */
function pasteKind(type: string): AttachmentKind | null {
  if (type.startsWith('image/')) return 'image'
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  if (type === 'application/pdf') return 'pdf'
  return null
}

/** A pasted file the document importer can handle (DOCX, spreadsheet, …).
 *  Matched on the file *name*, not the MIME type: a file copied in the OS file
 *  manager often arrives as `application/octet-stream` or with no type at all,
 *  and the importer branches on the extension anyway. */
const isImportableDocument = (file: File) => DOCUMENT_EXTENSIONS.includes(extensionOf(file.name))

/** Open-menu state for the `/` command popup. `from` is the `/`'s doc offset. */
interface SlashState {
  from: number
  query: string
  coords: { x: number; y: number }
  index: number
}

/** Open-menu state for the `[[` note-picker. `contentStart` is the offset just
 *  after the `[[`; `hasClose` records a `]]` already sitting after the cursor. */
interface WikilinkState {
  contentStart: number
  query: string
  hasClose: boolean
  coords: { x: number; y: number }
  index: number
}

export interface EditorViewState { anchor: number; head: number; scrollTop: number }

export interface LiveEditorHandle {
  focus(): void
  /** Caret + scroll, for restoring across a tab switch (which unmounts the view). */
  getViewState(): EditorViewState | null
  setViewState(s: EditorViewState): void
  applyFormatAtSelection(kind: FormatKind): void
  applyColorAtSelection(color: string): void
  applyHighlightAtSelection(color: string): void
  insertAtCursor(markdown: string): void
  cut(): Promise<void>
  copy(): Promise<void>
  paste(): Promise<void>
  pastePlain(): Promise<void>
  /** Caret to `pos` and scroll it to the centre. */
  scrollToPos(pos: number): void
}

interface Props {
  value: string
  onChange: (value: string) => void
  /** Cmd/Ctrl+Enter — typically "save". */
  onSubmit?: () => void
  /** Escape — typically "cancel edit". */
  onCancel?: () => void
  placeholder?: string
  className?: string
  autoFocus?: boolean
  noteId?: string
  notes: Note[]
  /** Gate clicking a wikilink through to the linked note (false for an
   *  unsaved draft, e.g. NoteCreator, where navigating away doesn't apply). */
  allowNavigate?: boolean
  lazy?: boolean
  /** Powers the right-click menu's Import submenu — wired by the parent as a
   *  second `useComposer` instance whose inserts route to the click position
   *  instead of appending. Omitted hides that submenu. */
  importHandlers?: Pick<ComposerToolbarProps, 'onImageUpload' | 'onFileUpload' | 'onVideoUpload' | 'onAudioUpload' | 'onDocumentUpload' | 'onDocumentPaste' | 'onDroppedPath'>
  /** Names the text box for screen readers. */
  ariaLabel?: string
  /** Slash command ids to leave out; 'table' also removes "Add table" from the right-click menu. */
  hiddenCommands?: readonly string[]
}

/** Find the document offset of the `![alt](url)` token whose media_key
 *  (url#ordinal) matches `targetMediaKey`. Used by `moveMedia` so the widget
 *  can pass a stable identity string instead of a shifting position number. */
function findMediaPositionByKey(doc: string, targetMediaKey: string): number | null {
  const regex = /!\[[^\]]*\]\(([^)]+)\)/g
  const urlOrdinals = new Map<string, number>()
  let match: RegExpExecArray | null
  while ((match = regex.exec(doc)) !== null) {
    const url = match[1]
    const ordinal = urlOrdinals.get(url) ?? 0
    urlOrdinals.set(url, ordinal + 1)
    if (`${url}#${ordinal}` === targetMediaKey) return match.index
  }
  return null
}

const jnanaTheme = EditorView.theme({
  '&': { backgroundColor: 'transparent' },
})

/** What the context-menu click landed on, if anything actionable. Media
 *  targets carry their token's doc span (`from`/`to`) for "Delete". */
type MenuTarget =
  | { kind: 'wikilink'; title: string }
  | { kind: 'image'; url: string; alt: string; from: number; to: number }
  | { kind: 'media'; type: string; from: number; to: number }

/** Embed alt-markers → what "Delete …" calls them (anything else is an image). */
const MEDIA_NAMES: Record<string, string> = { video: 'video', audio: 'audio', youtube: 'YouTube video', pdf: 'PDF', webpage: 'web page' }

/** Wikilink / media embed whose source span contains `pos`, found on its line's text. */
function menuTargetAt(doc: Text, pos: number): MenuTarget | null {
  const line = doc.lineAt(Math.min(Math.max(pos, 0), doc.length))
  const rel = pos - line.from
  const hit = (re: RegExp) => [...line.text.matchAll(re)].find((m) => rel >= m.index! && rel <= m.index! + m[0].length)
  const wl = hit(wikilinkRegex())
  if (wl) return { kind: 'wikilink', title: wl[1].trim() }
  const emb = hit(/!\[(.*?)\]\((.*?)\)/g)
  if (!emb) return null
  const from = line.from + emb.index!
  const to = from + emb[0].length
  return MEDIA_NAMES[emb[1]]
    ? { kind: 'media', type: emb[1], from, to }
    : { kind: 'image', alt: emb[1], url: emb[2], from, to }
}

async function copyEmbeddedImage(url: string) {
  try {
    await copyImage(url.startsWith('jnana-asset://') ? assetUrl(url.replace('jnana-asset://', '')) : url)
    toast.success('Image copied')
  } catch {
    toast.error('Could not copy the image')
  }
}

const FORMAT_MENU_ITEMS: { kind: FormatKind; label: string }[] = [
  { kind: 'bold', label: 'Bold' },
  { kind: 'italic', label: 'Italic' },
  { kind: 'strike', label: 'Strikethrough' },
  { kind: 'code', label: 'Inline code' },
  { kind: 'h1', label: 'Heading 1' },
  { kind: 'h2', label: 'Heading 2' },
  { kind: 'ul', label: 'Bullet list' },
  { kind: 'ol', label: 'Numbered list' },
  { kind: 'quote', label: 'Quote' },
  { kind: 'codeblock', label: 'Code block' },
  { kind: 'link', label: 'Link' },
]

export const LiveEditor = forwardRef<LiveEditorHandle, Props>(function LiveEditor(
  {
    value,
    onChange,
    onSubmit,
    onCancel,
    placeholder,
    className,
    autoFocus,
    noteId = '',
    notes,
    allowNavigate = false,
    lazy = true,
    importHandlers,
    ariaLabel,
    hiddenCommands,
  },
  ref,
) {
  const hiddenRef = useRef(hiddenCommands)
  hiddenRef.current = hiddenCommands
  const slashItems = (query: string) => filterSlashCommands(query, hiddenRef.current)
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const [{ tableEditMode }] = useComposerOptions()
  const [menuState, setMenuState] = useState<{ x: number; y: number; hasSelection: boolean; target: MenuTarget | null } | null>(null)
  const [lightbox, setLightbox] = useState<{ url: string; alt: string } | null>(null)
  const [slash, setSlash] = useState<SlashState | null>(null)
  const [wl, setWl] = useState<WikilinkState | null>(null)
  const [tableOpen, setTableOpen] = useState(false)
  // Read by the mount-once updateListener / capture keydown handlers, which
  // can't close over fresh render state.
  const slashRef = useRef<SlashState | null>(slash)
  slashRef.current = slash
  const wlRef = useRef<WikilinkState | null>(wl)
  wlRef.current = wl
  const updateSlashRef = useRef((_state: EditorState, _head: number) => {})
  const runSlashRef = useRef((_item: SlashCommand) => {})
  const updateWikilinkRef = useRef((_state: EditorState, _head: number, _docChanged: boolean) => {})
  const runWikilinkRef = useRef((_item: WikilinkItem) => {})

  // Stable callback refs — read by extensions created once at mount.
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onSubmitRef = useRef(onSubmit)
  onSubmitRef.current = onSubmit
  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel
  const importHandlersRef = useRef(importHandlers)
  importHandlersRef.current = importHandlers
  const showMenuRef = useRef((_x: number, _y: number, _hasSelection: boolean, _target: MenuTarget | null) => {})
  showMenuRef.current = (x, y, hasSelection, target) => setMenuState({ x, y, hasSelection, target })

  // Stable — closes only over `viewRef` (never changes), so widget `eq()`
  // checks comparing this reference stay `true` across decoration rebuilds.
  // Accepts `mediaKey` (url#ordinal) and finds the document position at
  // call-time, so `tokenFrom` never appears in widget props — otherwise every
  // keystroke above a media widget shifts its position, fails eq(), and
  // remounts the React root (video player reset, image flicker, etc.).
  const moveMedia = useCallback((mediaKey: string, direction: 'up' | 'down') => {
    const view = viewRef.current
    if (!view) return
    const doc = view.state.doc.toString()
    const tokenFrom = findMediaPositionByKey(doc, mediaKey)
    if (tokenFrom == null) return
    const result = moveMediaBlock(doc, tokenFrom, direction)
    if (!result) return
    view.dispatch({ changes: result })
    view.focus()
  }, [])

  // Pointer-driven drag to rearrange media: grab a frame's grip and drop it
  // onto another embed — left/right edge = same-row (side by side), top/bottom
  // edge = stacked. LiveEditor owns this (not the widget) because it needs the
  // EditorView + DOM to hit-test drop targets. A fixed-position bar previews
  // where the embed will land.
  const dragRef = useRef<{ sourceKey: string; target: { key: string; placement: MediaPlacement } | null } | null>(null)
  const [dropBar, setDropBar] = useState<{ x: number; y: number; w: number; h: number } | null>(null)

  const onMediaDragStart = useCallback((mediaKey: string, e: ReactPointerEvent) => {
    const view = viewRef.current
    const host = hostRef.current
    if (!view || !host) return
    dragRef.current = { sourceKey: mediaKey, target: null }

    const BAR = 3
    const computeTarget = (clientX: number, clientY: number) => {
      const frames = Array.from(host.querySelectorAll<HTMLElement>('[data-media-key]'))
      let best: { key: string; rect: DOMRect; dist: number } | null = null
      for (const el of frames) {
        const key = el.getAttribute('data-media-key')
        if (!key || key === mediaKey) continue
        const rect = el.getBoundingClientRect()
        if (rect.width === 0 && rect.height === 0) continue
        const cx = rect.left + rect.width / 2
        const cy = rect.top + rect.height / 2
        const inside = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
        const dist = inside ? -1 : Math.hypot(clientX - cx, clientY - cy)
        if (!best || dist < best.dist) best = { key, rect, dist }
      }
      if (!best) {
        if (dragRef.current) dragRef.current.target = null
        setDropBar(null)
        return
      }
      const { rect } = best
      const dxN = (clientX - (rect.left + rect.width / 2)) / (rect.width / 2 || 1)
      const dyN = (clientY - (rect.top + rect.height / 2)) / (rect.height / 2 || 1)
      let placement: MediaPlacement
      let bar: { x: number; y: number; w: number; h: number }
      if (Math.abs(dxN) >= Math.abs(dyN)) {
        placement = dxN < 0 ? 'left' : 'right'
        bar = { x: (placement === 'left' ? rect.left : rect.right) - BAR / 2, y: rect.top, w: BAR, h: rect.height }
      } else {
        placement = dyN < 0 ? 'above' : 'below'
        bar = { x: rect.left, y: (placement === 'above' ? rect.top : rect.bottom) - BAR / 2, w: rect.width, h: BAR }
      }
      if (dragRef.current) dragRef.current.target = { key: best.key, placement }
      setDropBar(bar)
    }

    const onMove = (ev: PointerEvent) => {
      ev.preventDefault()
      computeTarget(ev.clientX, ev.clientY)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.classList.remove('jnanaMediaDragging')
      const drag = dragRef.current
      dragRef.current = null
      setDropBar(null)
      if (drag?.target) {
        const doc = view.state.doc.toString()
        const next = rearrangeMedia(doc, drag.sourceKey, drag.target.key, drag.target.placement)
        // Only the span that actually changed — replacing the whole doc would
        // rebuild every media widget in the note (and re-load each embed).
        if (next != null && next !== doc) view.dispatch({ changes: minimalChange(doc, next) })
      }
      view.focus()
    }

    document.body.classList.add('jnanaMediaDragging')
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    computeTarget(e.clientX, e.clientY)
  }, [])

  // Live context for the decorations plugin — same ref-read pattern, since
  // `notes`/`allowNavigate` can change without the doc/selection changing.
  const [mediaLayout, setMediaLayout] = useState<Map<string, MediaLayout>>(new Map())

  // Live widths from an in-progress resize, folded into `mediaLayout` once per
  // frame so row-mates re-share the line (decorations rebuild from the map).
  // The batch is taken *outside* the updater, which StrictMode may call twice.
  const pendingResize = useRef(new Map<string, MediaLayout>())
  const resizeFrame = useRef(0)
  const onMediaResize = useCallback((mediaKey: string, layout: MediaLayout) => {
    pendingResize.current.set(mediaKey, layout)
    if (resizeFrame.current) return
    resizeFrame.current = requestAnimationFrame(() => {
      resizeFrame.current = 0
      const batch = new Map(pendingResize.current)
      pendingResize.current.clear()
      setMediaLayout((prev) => {
        const next = new Map(prev)
        batch.forEach((l, k) => next.set(k, l))
        return next
      })
    })
  }, [])


  // Rewrite the occurrence-th ```table block's body + meta as a **targeted**
  // range replace (just that block's characters, not the whole doc). Keeping the
  // change minimal means the surrounding selection/scroll stay put (no jump on
  // add/delete row) and each edit is a normal, undoable CM6 transaction. Stable
  // ref for the widget's eq(). scrollTop is restored as belt-and-suspenders.
  const editTable = useCallback((occurrence: number, csv: string, meta: TableMeta) => {
    const view = viewRef.current
    if (!view) return
    const doc = view.state.doc.toString()
    const range = tableBlockRange(doc, occurrence)
    if (!range) return
    const insert = buildTableBlock(csv, meta)
    if (doc.slice(range.from, range.to) === insert) return
    const st = view.scrollDOM.scrollTop
    view.dispatch({ changes: { from: range.from, to: range.to, insert } })
    view.scrollDOM.scrollTop = st
  }, [])

  // Remove the whole table block (targeted), swallowing up to the two trailing
  // newlines a block is inserted with so the gap closes. Undoable. Stable ref.
  const deleteTable = useCallback((occurrence: number) => {
    const view = viewRef.current
    if (!view) return
    const doc = view.state.doc.toString()
    const range = tableBlockRange(doc, occurrence)
    if (!range) return
    let to = range.to
    while (to < doc.length && doc[to] === '\n' && to - range.to < 2) to++
    const st = view.scrollDOM.scrollTop
    view.dispatch({ changes: { from: range.from, to, insert: '' } })
    view.scrollDOM.scrollTop = st
  }, [])

  const contextRef = useRef<LiveContext>({ notes, noteId, allowNavigate, lazy, mediaLayout, moveMedia, onMediaDragStart, onMediaResize, tableEditMode, editTable, deleteTable })
  contextRef.current = { notes, noteId, allowNavigate, lazy, mediaLayout, moveMedia, onMediaDragStart, onMediaResize, tableEditMode, editTable, deleteTable }

  // Loaded async (a local SQLite query, but still after first paint) — nudge
  // the decoration plugin to rebuild once it lands, since loading it doesn't
  // touch the doc/selection (the only two things that normally trigger a
  // rebuild) and resize affordances live entirely in the live editor.
  useEffect(() => {
    if (!noteId) return
    let active = true
    getMediaLayout(noteId)
      .then((map) => { if (active) setMediaLayout(map) })
      .catch(() => {})
    return () => { active = false }
  }, [noteId])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: forceRebuildMediaLayout.of() })
  }, [mediaLayout])

  // ── Drag-and-drop from the OS ───────────────────────────────────────────
  // Tauri intercepts file drops at the window level, so there is no DOM drop
  // event to listen for (the same reason every in-app drag here is hand-rolled
  // with pointer events). The payload carries window-relative *physical* pixels
  // and real filesystem paths — which is better than a paste: no bytes cross
  // the webview, and the document importer is path-based already.
  //
  // Every mounted LiveEditor subscribes, so each one hit-tests the point
  // against itself and only the editor actually under the pointer reacts.
  const [dropActive, setDropActive] = useState(false)
  useEffect(() => {
    let unlisten: UnlistenFn | undefined
    let cancelled = false

    // elementFromPoint, not a bounding-rect check: it respects stacking, so a
    // NoteModal overlay can't let the editor buried underneath claim the drop.
    const pointInEditor = (position: { x: number; y: number }) => {
      const view = viewRef.current
      if (!view) return null
      const dpr = window.devicePixelRatio || 1
      const x = position.x / dpr
      const y = position.y / dpr
      const el = document.elementFromPoint(x, y)
      return el && view.dom.contains(el) ? { x, y } : null
    }

    // Browser dev / tests have no webview — nothing to subscribe to.
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return () => {}
    void getCurrentWebview()
      .onDragDropEvent(async (event) => {
        const payload = event.payload
        if (payload.type === 'leave') {
          setDropActive(false)
          return
        }
        const point = pointInEditor(payload.position)
        if (payload.type !== 'drop') {
          // enter / over — the only states that should show the affordance.
          setDropActive(point != null)
          return
        }
        // A drop ends the drag and Tauri sends no 'leave' after it, so clear
        // the highlight here — and before the awaits below, or a failed import
        // (or one waiting on a choice dialog) leaves the editor tinted.
        setDropActive(false)
        if (!point) return

        const view = viewRef.current
        const drop = importHandlersRef.current?.onDroppedPath
        if (!view || !drop) return
        // Land the files where they were dropped, not wherever the caret was.
        const pos = view.posAtCoords(point)
        if (pos != null) view.dispatch({ selection: { anchor: pos } })
        view.focus()
        // Sequential: each import may open a choice dialog, and inserts must
        // keep the dropped order.
        for (const path of payload.paths) await drop(path)
      })
      .then((fn) => {
        if (cancelled) fn()
        else unlisten = fn
      })

    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [])

  // Toggling the tables setting isn't a doc/selection change, so nudge the
  // table StateField to recompute (widget ⇄ raw fence) on the current note.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: forceRebuildTables.of() })
  }, [tableEditMode])

  // While the slash menu is open, own the nav keys in the capture phase — before
  // CM6's own bubble-phase keydown handlers — so Arrow/Enter/Tab drive the menu
  // and Escape closes it without triggering the composer's Cmd+Enter save or
  // Escape cancel. Character keys fall through to CM6, extend the doc, and the
  // updateListener re-filters.
  const slashOpen = slash != null
  useEffect(() => {
    if (!slashOpen) return
    const onKey = (e: KeyboardEvent) => {
      const s = slashRef.current
      if (!s) return
      const items = slashItems(s.query)
      if (items.length === 0) return
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault(); e.stopPropagation()
          setSlash((cur) => (cur ? { ...cur, index: (cur.index + 1) % items.length } : cur))
          break
        case 'ArrowUp':
          e.preventDefault(); e.stopPropagation()
          setSlash((cur) => (cur ? { ...cur, index: (cur.index - 1 + items.length) % items.length } : cur))
          break
        case 'Enter':
        case 'Tab':
          e.preventDefault(); e.stopPropagation()
          runSlashRef.current(items[s.index] ?? items[0])
          break
        case 'Escape':
          e.preventDefault(); e.stopPropagation()
          setSlash(null)
          break
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [slashOpen])

  // Same capture-phase nav ownership for the `[[` note picker.
  const wlOpen = wl != null
  useEffect(() => {
    if (!wlOpen) return
    const onKey = (e: KeyboardEvent) => {
      const s = wlRef.current
      if (!s) return
      const items = buildWikilinkItems(s.query, pickerNotes())
      if (items.length === 0) return
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault(); e.stopPropagation()
          setWl((cur) => (cur ? { ...cur, index: (cur.index + 1) % items.length } : cur))
          break
        case 'ArrowUp':
          e.preventDefault(); e.stopPropagation()
          setWl((cur) => (cur ? { ...cur, index: (cur.index - 1 + items.length) % items.length } : cur))
          break
        case 'Enter':
        case 'Tab':
          e.preventDefault(); e.stopPropagation()
          runWikilinkRef.current(items[s.index] ?? items[0])
          break
        case 'Escape':
          e.preventDefault(); e.stopPropagation()
          setWl(null)
          break
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [wlOpen])

  const applyFormatAtSelection = (kind: FormatKind) => {
    const view = viewRef.current
    if (!view) return
    const { from, to } = view.state.selection.main
    const text = view.state.doc.toString()
    const result = applyFormat(text, from, to, kind)
    view.dispatch({
      changes: minimalChange(text, result.text),
      selection: { anchor: result.selStart, head: result.selEnd },
    })
    if (kind.startsWith('align')) clearLegacyMediaAlignment(text, from, to)
    view.focus()
  }

  // Media used to carry its own saved alignment (note_media_layout); line
  // alignment owns that now, so drop the old value on the embeds in the lines
  // just aligned — otherwise "Align left" (no marker) would leave them centred.
  const clearLegacyMediaAlignment = (text: string, from: number, to: number) => {
    const lineFrom = text.lastIndexOf('\n', from - 1) + 1
    const nl = text.indexOf('\n', to)
    const lineTo = nl === -1 ? text.length : nl
    const { mediaLayout: prev, noteId: id } = contextRef.current
    let next: Map<string, MediaLayout> | null = null
    for (const t of scanMediaTokens(text)) {
      const layout = prev.get(t.key)
      if (t.from < lineFrom || t.from > lineTo || !layout?.alignment) continue
      const cleared = { ...layout, alignment: undefined }
      next ??= new Map(prev)
      next.set(t.key, cleared)
      setMediaLayoutDebounced(id, t.key, cleared, 0)
    }
    if (next) setMediaLayout(next)
  }

  const applyColorAtSelection = (color: string) => {
    const view = viewRef.current
    if (!view) return
    const { from, to } = view.state.selection.main
    const text = view.state.doc.toString()
    const result = applyColor(text, from, to, color)
    view.dispatch({
      changes: minimalChange(text, result.text),
      selection: { anchor: result.selStart, head: result.selEnd },
    })
    view.focus()
  }

  const applyHighlightAtSelection = (color: string) => {
    const view = viewRef.current
    if (!view) return
    const { from, to } = view.state.selection.main
    const text = view.state.doc.toString()
    const result = applyHighlight(text, from, to, color)
    view.dispatch({
      changes: minimalChange(text, result.text),
      selection: { anchor: result.selStart, head: result.selEnd },
    })
    view.focus()
  }

  const insertAtCursor = (md: string) => {
    const view = viewRef.current
    if (!view) return
    // `replaceSelection` rather than a hand-computed `anchor: from + md.length`:
    // CM6 normalizes line endings when text enters the document, so a string
    // carrying CRLF (pandoc's extracted text, anything off the Windows
    // clipboard) is *shorter* inside the document than in JS, and the arithmetic
    // put the cursor past the end — "Selection points outside of document".
    view.dispatch(view.state.replaceSelection(md))
    view.focus()
  }

  const doCopy = async () => {
    const view = viewRef.current
    if (!view) return
    const { from, to } = view.state.selection.main
    if (from === to) return
    await writeText(view.state.sliceDoc(from, to))
  }

  const doCut = async () => {
    const view = viewRef.current
    if (!view) return
    const { from, to } = view.state.selection.main
    if (from === to) return
    await writeText(view.state.sliceDoc(from, to))
    view.dispatch({ changes: { from, to, insert: '' } })
    view.focus()
  }

  /** Paste an image the paste event (or `readText`) can't show us. */
  const pasteClipboardImage = async () => {
    const handlers = importHandlersRef.current
    const png = handlers && (await readClipboardImage())
    if (png) await handlers.onFileUpload(new File([png as BlobPart], 'pasted.png', { type: 'image/png' }), 'image')
  }
  const pasteClipboardImageRef = useRef(pasteClipboardImage)
  pasteClipboardImageRef.current = pasteClipboardImage

  const doPaste = async (plain: boolean) => {
    // Rejects when the clipboard holds no text, e.g. an image.
    const text = await readText().catch(() => '')
    if (!text) {
      if (!plain) await pasteClipboardImage()
      return
    }
    insertAtCursor(plain ? escapeMarkdownText(text) : text)
  }

  const handleYouTubeImport = async () => {
    const url = await showPromptDialog({
      title: 'Embed YouTube video',
      message: 'Paste a YouTube link to embed the video in your note.',
      placeholder: 'https://youtube.com/watch?v=…',
      confirmLabel: 'Embed',
    })
    if (!url) return
    const shortMatch = url.match(/youtu\.be\/([a-zA-Z0-9_-]+)/)
    const watchMatch = url.match(/(?:youtube\.com\/watch\?v=|youtube\.com\/embed\/)([a-zA-Z0-9_-]+)/)
    const videoId = shortMatch?.[1] || watchMatch?.[1]
    if (!videoId) {
      toast.error('Could not extract a YouTube video ID from that URL.')
      return
    }
    insertAtCursor(`\n\n![youtube](https://youtube.com/watch?v=${videoId})`)
  }

  const handleWebpageImport = async () => {
    const raw = await showPromptDialog({
      title: 'Embed web page',
      message: 'Paste a link to embed it as a preview card in your note.',
      placeholder: 'https://example.com/article',
      confirmLabel: 'Embed',
    })
    if (!raw) return
    const url = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`
    insertAtCursor(`\n\n![webpage](${url})`)
  }

  // --- Slash (`/`) command menu ---------------------------------------------
  // Recompute the open/closed state from the current doc + caret. Runs from the
  // updateListener on every doc/selection change. The `/query` is real document
  // text, so this is pure inspection — detection never mutates the doc.
  const updateSlash = (state: EditorState, head: number) => {
    const view = viewRef.current
    const sel = state.selection.main
    if (!view || !sel.empty) {
      setSlash((prev) => (prev ? null : prev))
      return
    }
    const ctx = detectSlashContext(state.doc.toString(), head)
    const coords = ctx ? view.coordsAtPos(ctx.from) : null
    if (!ctx || !coords || slashItems(ctx.query).length === 0) {
      setSlash((prev) => (prev ? null : prev))
      return
    }
    const filteredLen = slashItems(ctx.query).length
    setSlash((prev) => ({
      from: ctx.from,
      query: ctx.query,
      coords: { x: coords.left, y: coords.top },
      // Keep the highlight while narrowing the same query; else reset to the top.
      index: prev && prev.query === ctx.query ? Math.min(prev.index, filteredLen - 1) : 0,
    }))
  }
  updateSlashRef.current = updateSlash

  // Delete the typed `/query`, then run the command against the helpers this
  // component already owns (format / insert / the shared import handlers).
  const runSlashCommand = (item: SlashCommand) => {
    const view = viewRef.current
    const s = slashRef.current
    if (!view || !s) return
    const cursor = view.state.selection.main.head
    view.dispatch({ changes: { from: s.from, to: cursor, insert: '' }, selection: { anchor: s.from } })
    setSlash(null)
    view.focus()
    const action = item.action
    if (action.kind === 'format') {
      applyFormatAtSelection(action.format)
    } else if (action.kind === 'insert') {
      insertAtCursor(action.markdown)
    } else if (action.kind === 'wikilink') {
      // Insert `[[]]` and drop the caret between the brackets — the `[[`
      // detector then opens the note picker automatically.
      const pos = view.state.selection.main.head
      view.dispatch({ changes: { from: pos, to: pos, insert: '[[]]' }, selection: { anchor: pos + 2 } })
      view.focus()
    } else if (action.kind === 'embed-note') {
      // `![[]]`, caret inside — the `[[` detector opens the note picker.
      const pos = view.state.selection.main.head
      view.dispatch({ changes: { from: pos, to: pos, insert: '![[]]' }, selection: { anchor: pos + 3 } })
      view.focus()
    } else if (action.kind === 'color') {
      if (action.variant === 'highlight') applyHighlightAtSelection(action.color)
      else applyColorAtSelection(action.color)
    } else if (action.kind === 'table') {
      setTableOpen(true)
    } else if (action.kind === 'template') {
      openTemplates({
        view: 'pick',
        insert: (body, caret) => {
          // The editor may have unmounted (or been rebuilt) while the form was open.
          if (viewRef.current !== view) return
          const { from, to } = view.state.selection.main
          view.dispatch({
            changes: { from, to, insert: body },
            selection: { anchor: from + (caret ?? body.length) },
            annotations: isolateHistory.of('full'), // one undo removes it
          })
          view.focus()
        },
      })
    } else {
      switch (action.which) {
        case 'image': imageInputRef.current?.click(); break
        case 'video': importHandlers?.onVideoUpload(); break
        case 'audio': importHandlers?.onAudioUpload(); break
        case 'document': importHandlers?.onDocumentUpload(); break
        case 'youtube': void handleYouTubeImport(); break
        case 'webpage': void handleWebpageImport(); break
      }
    }
  }
  runSlashRef.current = runSlashCommand

  // --- Wikilink (`[[`) note picker ------------------------------------------
  // Same real-document-text model as the slash menu: `[[` and the query are
  // literal text, so this is pure inspection. `contextRef.current.notes` gives
  // the always-fresh note list without adding it to any closure deps.
  // The picker only offers notes from this note's vault (the active vault for a
  // not-yet-saved draft, which is where `create` will put it) — vaults are
  // separate worlds app-wide. Rendering/resolving existing links is unchanged.
  const pickerNotes = (): Note[] => {
    const { notes: all, noteId: id } = contextRef.current
    const vault = all.find((n) => n.id === id)?.vaultId ?? getActiveVaultId()
    return all.filter((n) => (n.vaultId ?? DEFAULT_VAULT_ID) === vault)
  }

  const updateWikilink = (state: EditorState, head: number, docChanged: boolean) => {
    const view = viewRef.current
    const sel = state.selection.main
    if (!view || !sel.empty) {
      setWl((prev) => (prev ? null : prev))
      return
    }
    const ctx = detectWikilinkContext(state.doc.toString(), head)
    const coords = ctx ? view.coordsAtPos(ctx.contentStart) : null
    if (!ctx || !coords || buildWikilinkItems(ctx.query, pickerNotes()).length === 0) {
      setWl((prev) => (prev ? null : prev))
      return
    }
    // Only *open* on a doc change (typing `[[…` or the slash "Link to note"
    // insert) — never spontaneously when the caret merely lands inside an
    // existing `[[Foo]]`. Once open, keep tracking so navigating out closes it.
    if (!docChanged && !wlRef.current) return
    const len = buildWikilinkItems(ctx.query, pickerNotes()).length
    setWl((prev) => ({
      contentStart: ctx.contentStart,
      query: ctx.query,
      hasClose: ctx.hasClose,
      coords: { x: coords.left, y: coords.top },
      index: prev && prev.query === ctx.query ? Math.min(prev.index, len - 1) : 0,
    }))
  }
  updateWikilinkRef.current = updateWikilink

  // Complete the `[[…` to `[[Title]]` — replacing the typed query and consuming
  // an existing `]]` so it isn't duplicated. A 'create' pick inserts the typed
  // title verbatim; the note itself is materialized later (clicking the missing
  // wikilink, or its faded pseudo-node in the graph).
  const completeWikilink = async (item: WikilinkItem) => {
    const view = viewRef.current
    const s = wlRef.current
    if (!view || !s) return
    const cursor = view.state.selection.main.head
    const to = s.hasClose ? cursor + 2 : cursor
    const replaced = view.state.doc.sliceString(s.contentStart, to)
    let tail = ''
    if (item.kind === 'heading') tail = `#${item.heading}`
    else if (item.kind === 'block') {
      let id = item.id
      if (!id) {
        // A block with no `^id` yet: write one into the SOURCE note first, and
        // only link once that write has succeeded.
        setWl(null)
        id = (await addIdToSourceBlock(item)) ?? undefined
        if (!id) { view.focus(); return }
        // The doc may have moved while the write was in flight — bail if so.
        if (view.state.doc.sliceString(s.contentStart, to) !== replaced) {
          toast.info('Added a block id, but your text changed — pick the block again.')
          return
        }
      }
      tail = `#^${id}`
    }
    const insert = `${item.title}${tail}]]`
    view.dispatch({
      changes: { from: s.contentStart, to, insert },
      selection: { anchor: s.contentStart + insert.length },
    })
    setWl(null)
    view.focus()
  }
  // Returns the new block id, or null after toasting why nothing was written.
  const addIdToSourceBlock = async (item: Extract<WikilinkItem, { kind: 'block' }>): Promise<string | null> => {
    if (heldBy(item.noteId, '')) {
      toast.error('Can’t add a block link while that note has unsaved edits.')
      return null
    }
    const api = getNotesApi()
    const note = api?.notes.find((n) => n.id === item.noteId)
    const block = note && listBlocks(note.content).find((b) => b.from === item.from && b.to === item.to && b.preview === item.preview)
    if (!api || !note || !block) {
      toast.error('That block changed — try again.')
      return null
    }
    try {
      const { content, id } = addBlockId(note.content, block)
      await api.update(note.id, note.title, content)
      return id
    } catch {
      toast.error('Couldn’t add a block id.')
      return null
    }
  }
  runWikilinkRef.current = completeWikilink

  const buildTargetItems = (target: MenuTarget | null): MenuItem[] => {
    if (!target) return []
    if (target.kind === 'wikilink') {
      const { notes: all, noteId: id } = contextRef.current
      const vault = all.find((n) => n.id === id)?.vaultId ?? getActiveVaultId()
      const parsed = parseWikilink(target.title)
      const host = all.find((n) => n.id === id)
      const found = parsed.title ? resolveNoteByTitle(parsed.title, all, vault) : host
      if (found) {
        return [
          { label: `Open “${noteDisplayTitle(found)}”`, onClick: () => openNoteAt(found, parsed.part) },
          { label: 'Open in split', onClick: () => { splitWorkingBeside(found.id, 'right'); openNoteAt(found, parsed.part) } },
        ]
      }
      const name = parsed.title.trim()
      return name ? [{ label: `Create note “${name}”`, onClick: () => eventBus.emit('wikilink:create', { title: name }) }] : []
    }
    const del: MenuItem = {
      label: `Delete ${target.kind === 'image' ? 'image' : MEDIA_NAMES[target.type]}`,
      danger: true,
      separator: target.kind === 'image',
      onClick: () => deleteEmbedAt(target.from, target.to),
    }
    if (target.kind === 'media') return [del]
    return [
      { label: 'Open in lightbox', onClick: () => setLightbox({ url: target.url, alt: target.alt }) },
      { label: 'Copy image', onClick: () => void copyEmbeddedImage(target.url) },
      del,
    ]
  }

  // Remove an embed from the note (the asset file is untouched). A plain CM
  // change, so Ctrl+Z brings it back. Re-checks the span against the current
  // doc in case it moved since the menu opened.
  const deleteEmbedAt = (from: number, to: number) => {
    const view = viewRef.current
    if (!view) return
    const text = view.state.doc.toString()
    const tok = scanMediaTokens(text).find((t) => t.from === from && t.to === to)
    if (!tok) return
    view.dispatch({ changes: { ...mediaRemovalRange(text, tok), insert: '' } })
    view.focus()
  }

  const buildMenuItems = (hasSelection: boolean, target: MenuTarget | null = null): MenuItem[] => {
    const targetItems = buildTargetItems(target)
    const items: MenuItem[] = [
      ...targetItems,
      {
        label: 'Formatting',
        separator: targetItems.length > 0,
        children: FORMAT_MENU_ITEMS.map(({ kind, label }) => ({
          label,
          onClick: () => applyFormatAtSelection(kind),
        })),
      },
      {
        label: 'Align',
        icons: ALIGN_BUTTONS.map((b) => ({ label: b.title, icon: b.label, onClick: () => applyFormatAtSelection(b.kind) })),
      },
      {
        label: 'Text colour',
        disabled: !hasSelection,
        children: COLOR_PALETTE.map((c) => ({
          label: c.label,
          onClick: () => applyColorAtSelection(c.name),
        })),
      },
      {
        label: 'Highlight',
        disabled: !hasSelection,
        children: COLOR_PALETTE.map((c) => ({
          label: c.label,
          onClick: () => applyHighlightAtSelection(c.name),
        })),
      },
    ]
    if (importHandlers) {
      items.push({
        label: 'Import',
        children: [
          { label: 'Image', onClick: () => imageInputRef.current?.click() },
          { label: 'Video', onClick: importHandlers.onVideoUpload },
          { label: 'Audio', onClick: importHandlers.onAudioUpload },
          { label: 'Document / File', onClick: importHandlers.onDocumentUpload },
          { label: 'YouTube embed', onClick: () => void handleYouTubeImport() },
          { label: 'Web page', onClick: () => void handleWebpageImport() },
        ],
      })
    }
    items.push(
      { label: 'Cut', separator: true, disabled: !hasSelection, onClick: () => void doCut() },
      { label: 'Copy', disabled: !hasSelection, onClick: () => void doCopy() },
      { label: 'Paste', onClick: () => void doPaste(false) },
      { label: 'Paste as plain text', onClick: () => void doPaste(true) },
    )
    if (!hiddenCommands?.includes('table')) items.push({ label: 'Add table', separator: true, onClick: () => setTableOpen(true) })
    return items
  }

  useImperativeHandle(ref, () => ({
    focus() {
      viewRef.current?.focus()
    },
    getViewState() {
      const v = viewRef.current
      if (!v) return null
      const { anchor, head } = v.state.selection.main
      return { anchor, head, scrollTop: v.scrollDOM.scrollTop }
    },
    setViewState({ anchor, head, scrollTop }) {
      const v = viewRef.current
      if (!v) return
      const n = v.state.doc.length
      v.dispatch({ selection: EditorSelection.single(Math.min(anchor, n), Math.min(head, n)) })
      v.scrollDOM.scrollTop = scrollTop
      requestAnimationFrame(() => { v.scrollDOM.scrollTop = scrollTop })
    },
    applyFormatAtSelection,
    applyColorAtSelection,
    applyHighlightAtSelection,
    insertAtCursor,
    scrollToPos(pos) {
      const v = viewRef.current
      if (!v) return
      const at = Math.min(Math.max(pos, 0), v.state.doc.length)
      v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    },
    cut: doCut,
    copy: doCopy,
    paste: () => doPaste(false),
    pastePlain: () => doPaste(true),
    // No deps: rebuilt each render so callers never hold a stale closure (a
    // [] handle kept pre-hot-reload code alive in dev). Callers read
    // `editorRef.current` at call time, so identity churn costs nothing.
  }))

  // Mount once. Intentionally empty deps — value/placeholder/autoFocus are
  // handled by the sync effects below, not by recreating the view.
  useEffect(() => {
    if (!hostRef.current) return

    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        search({ top: true }),
        // Sentence-case labels for the find panel (CM ships them lowercase).
        EditorState.phrases.of({
          Find: 'Find', Replace: 'Replace', next: 'Next', previous: 'Previous', all: 'All',
          'match case': 'Match case', regexp: 'Regex', 'by word': 'Whole word',
          replace: 'Replace', 'replace all': 'Replace all', close: 'Close',
        }),
        markdown({ base: commonmarkLanguage, extensions: [GFM, lezerJnana], completeHTMLTags: false }),
        EditorView.lineWrapping,
        ariaLabel ? EditorView.contentAttributes.of({ 'aria-label': ariaLabel }) : [],
        placeholder ? placeholderExt(placeholder) : [],
        liveDecorations(contextRef),
        tableDecorationsField(contextRef),
        // domEventHandlers (not keymap) so we get the raw event and can
        // stopPropagation() — neither combo has a default CM6 binding, but
        // the composers also attach their own Cmd+Enter/Escape handling to
        // an ancestor element (e.g. for the title field), and preventDefault
        // alone doesn't stop bubbling, which would double-fire save/cancel.
        EditorView.domEventHandlers({
          keydown(event) {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              event.stopPropagation()
              onSubmitRef.current?.()
              return true
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              onCancelRef.current?.()
              return true
            }
            return false
          },
          paste(event) {
            // Pasting a screenshot or a file copied in the OS file manager is
            // the same gesture as the toolbar's import, so the editor owns it.
            // This used to hang off an optional `onPaste` prop that only
            // NoteCreator passed — which is why paste silently did nothing in
            // Desk and the inline note editor. Every mount site
            // already passes `importHandlers`.
            const handlers = importHandlersRef.current
            if (!handlers) return false
            // `kind === 'file'` is what separates the real file from the
            // text/plain fallback the clipboard carries alongside it.
            const file = Array.from(event.clipboardData?.items ?? [])
              .find((item) => item.kind === 'file')
              ?.getAsFile()
            if (!file) {
              // WebKitGTK reports an image on the clipboard as no items at all.
              if (event.clipboardData?.types.length) return false
              event.preventDefault()
              void pasteClipboardImageRef.current()
              return true
            }

            // Media goes straight in as an embed; a document first asks how to
            // import it (convert / extract text / link), exactly as the
            // toolbar's document button does.
            const kind = pasteKind(file.type)
            if (kind) {
              event.preventDefault()
              void handlers.onFileUpload(file, kind)
            } else if (isImportableDocument(file)) {
              event.preventDefault()
              void handlers.onDocumentPaste(file)
            } else {
              return false
            }
            // Handled — stops CM6 inserting the clipboard's text/plain fallback
            // (on Windows, the file's path) alongside the embed.
            return true
          },
          contextmenu(event, view) {
            event.preventDefault()
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
            if (pos != null) {
              const sel = view.state.selection.main
              if (pos < sel.from || pos > sel.to) view.dispatch({ selection: EditorSelection.cursor(pos) })
            }
            const dom = event.target instanceof Node && view.contentDOM.contains(event.target) ? view.posAtDOM(event.target) : pos
            showMenuRef.current(event.clientX, event.clientY, !view.state.selection.main.empty, menuTargetAt(view.state.doc, dom ?? pos ?? view.state.selection.main.head))
            return true
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString())
          if (update.docChanged || update.selectionSet) {
            const head = update.state.selection.main.head
            updateSlashRef.current(update.state, head)
            updateWikilinkRef.current(update.state, head, update.docChanged)
          }
        }),
        jnanaTheme,
      ],
    })

    const view = new EditorView({ state, parent: hostRef.current })
    viewRef.current = view
    if (autoFocus) view.focus()

    return () => {
      view.destroy()
      viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Sync external changes (e.g. toolbar/AI-inserted markdown) into the view.
  // User-driven edits already match by the time this runs, so this is a
  // no-op for the common case — it only actually dispatches when `value`
  // diverges from the editor's own current document.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === value) return
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value },
      selection: { anchor: value.length },
    })
  }, [value])

  return (
    <>
      <div
        ref={hostRef}
        data-fx-solid
        className={`${styles.host} ${dropActive ? styles.dropActive : ''} ${className ?? ''}`}
      />
      {dropBar && (
        <div data-fx-escape
          className={styles.dropBar}
          style={{ position: 'fixed', left: dropBar.x, top: dropBar.y, width: dropBar.w, height: dropBar.h }}
        />
      )}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          void importHandlers?.onImageUpload(e.target.files?.[0], () => {
            if (imageInputRef.current) imageInputRef.current.value = ''
          })
        }}
      />
      {slash && (
        <SlashMenu
          items={slashItems(slash.query)}
          activeIndex={slash.index}
          coords={slash.coords}
          onPick={(item) => runSlashCommand(item)}
          onHover={(i) => setSlash((cur) => (cur ? { ...cur, index: i } : cur))}
          onClose={() => setSlash(null)}
        />
      )}
      {wl && (
        <WikilinkMenu
          items={buildWikilinkItems(wl.query, pickerNotes())}
          activeIndex={wl.index}
          coords={wl.coords}
          onPick={(item) => completeWikilink(item)}
          onHover={(i) => setWl((cur) => (cur ? { ...cur, index: i } : cur))}
          onClose={() => setWl(null)}
        />
      )}
      {menuState && (
        <ContextMenu
          x={menuState.x}
          y={menuState.y}
          items={buildMenuItems(menuState.hasSelection, menuState.target)}
          onClose={() => setMenuState(null)}
        />
      )}
      {lightbox && <ImageLightbox url={lightbox.url} alt={lightbox.alt} onClose={() => setLightbox(null)} />}
      {tableOpen && (
        <TableSizePicker
          onInsert={(rows, cols) => {
            setTableOpen(false)
            insertAtCursor(`\n\n${buildTableBlock(emptyCsv(rows, cols))}\n\n`)
          }}
          onClose={() => setTableOpen(false)}
        />
      )}
    </>
  )
})
