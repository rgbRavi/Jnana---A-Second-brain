// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react'
import { ExternalLink, Pencil } from 'lucide-react'
import { parseWikilink, resolveNoteByTitle, type LinkPart } from '../../core/markdown/wikilinks'
import { findSlice } from '../../core/markdown/noteSlices'
import { registerCloseFlush } from '../../core/closeGuard'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { toast } from '../../lib/toast'
import { useNotesApi } from '../../lib/notesBridge'
import { openNoteAt } from '../../lib/pendingNotePart'
import { saveNoteSlice, toggleTask } from '../../lib/noteSliceSave'
import { claimActiveEmbed, heldBy, setEditHold, useActiveEmbed, useHeldBy } from '../../lib/noteEditHolds'
import { getNoteType, noteDisplayTitle } from '../../lib/noteTypes'
import type { Note } from '../../types'
import { MarkdownLite } from './MarkdownLite'
import { LiveEditor } from './LiveEditor'
import { WikilinkButton } from './NoteEmbeds'
import S from './NoteEmbedBox.module.css'

interface Props {
  /** Raw text between `![[` and `]]`. */
  inner: string
  hostNoteId: string
  /** Chain of `${noteId}|${partKey}` entries of the boxes enclosing this one. */
  chain: string[]
  mode: 'box' | 'chip'
  /** Whether the box may be edited in place (live editor yes, read mode no). */
  editable: boolean
  /** Saved width (px); without one the box fills the line. */
  width?: number
  height?: number
}

const MAX_DEPTH = 3
const AUTOSAVE_MS = 800
const GONE = 'Couldn’t save: that section is gone from the source note.'
const WRITE_FAILED = 'Couldn’t save the embedded note. Your text is still here.'
const PANE_NOTICE = 'Being edited in another tab'

function Missing({ text }: { text: string }): ReactElement {
  return <div className={S.missing}>{text}</div>
}

interface FrameProps {
  source: Note
  part: LinkPart | undefined
  label: string
  chain: string[]
  self: string
  hostNoteId: string
  editable: boolean
  width?: number
  height?: number
  /** Set when the section/block no longer exists; the frame stays mounted so an open editor keeps its text. */
  missing?: string
}

function EmbedFrame({ source, part, label, chain, self, hostNoteId, editable, width, height, missing }: FrameProps): ReactElement {
  const owner = useId()
  const notes = useNotesApi()?.notes ?? []
  // Stable nested chain: a fresh array would re-parse the nested markdown on every note save.
  const nested = useMemo(() => [...chain, self], [chain, self])
  const typed = getNoteType(source)
  const held = useHeldBy(source.id, owner)
  const paneHeld = held !== null
  const active = useActiveEmbed()

  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [dirty, setDirty] = useState(false)
  const draftRef = useRef('')
  const dirtyRef = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const boxRef = useRef<HTMLDivElement>(null)
  const editingRef = useRef(false)
  editingRef.current = editing

  const selfPart = source.id === hostNoteId && !!part
  const canEdit = editable && !typed && !paneHeld && !selfPart

  /** Save pending text; true when nothing is left unsaved. */
  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current)
    if (!dirtyRef.current) return true
    let result: Awaited<ReturnType<typeof saveNoteSlice>>
    try {
      result = await saveNoteSlice(source.id, part, draftRef.current)
    } catch {
      toast.error(WRITE_FAILED)
      return false
    }
    if (result !== 'saved') {
      toast.error(GONE)
      return false
    }
    dirtyRef.current = false
    setDirty(false)
    return true
  }, [source.id, part])
  const flushRef = useRef(flush)
  flushRef.current = flush

  const leave = useCallback(async () => {
    if (await flushRef.current()) setEditing(false)
  }, [])

  const start = () => {
    if (!canEdit || editing) return
    const slice = findSlice(source.content, part)
    if (!slice) return
    const text = source.content.slice(slice.editFrom, slice.editTo)
    draftRef.current = text
    dirtyRef.current = false
    setDraft(text)
    setDirty(false)
    claimActiveEmbed(owner)
    setEditing(true)
  }

  const onChange = (text: string) => {
    draftRef.current = text
    dirtyRef.current = true
    setDraft(text)
    setDirty(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void flushRef.current(), AUTOSAVE_MS)
  }

  // Hold the source note only while there are unsaved edits (released on save / unmount).
  useEffect(() => {
    if (!dirty) return
    setEditHold(source.id, owner, 'embed', true)
    return () => setEditHold(source.id, owner, 'embed', false)
  }, [dirty, source.id, owner])

  // Closing the window must not lose pending text; unmounting flushes it too.
  useEffect(() => {
    const unregister = registerCloseFlush(async () => {
      await flushRef.current()
    })
    return () => {
      unregister()
      clearTimeout(timer.current)
      if (dirtyRef.current) void flushRef.current()
    }
  }, [])

  useEscapeKey(() => {
    if (editingRef.current) void leave()
  })

  useEffect(() => {
    if (!editing) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element
      // The editor's slash menu / [[ picker / context menu are portaled to <body>.
      if (t.closest?.('[role="listbox"], [role="menu"], [role="dialog"]')) return
      if (!boxRef.current?.contains(t)) void leave()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [editing, leave])

  // Someone else started writing this note: a clean editor yields (a dirty one
  // already holds the note, so nobody else can be typing).
  useEffect(() => {
    if (editing && paneHeld && !dirty) setEditing(false)
  }, [editing, paneHeld, dirty])

  // Another embed claimed the single editor slot.
  useEffect(() => {
    if (editing && active !== owner) void leave()
  }, [editing, active, owner, leave])

  const onToggleTask = (i: number) => {
    const hold = heldBy(source.id, owner)
    if (hold === 'pane' || hold === 'fill') return
    toggleTask(source.id, part, i)
      .then((r) => { if (r !== 'saved') toast.error(GONE) })
      .catch(() => toast.error(WRITE_FAILED))
  }

  if (missing && !editing) return <Missing text={missing} />

  let body: ReactElement
  if (typed) {
    const View = typed.View
    body = <View note={source} />
  } else if (editing) {
    body = <LiveEditor value={draft} onChange={onChange} notes={notes} noteId={source.id} allowNavigate={false} autoFocus className={S.editor} />
  } else {
    const slice = findSlice(source.content, part)
    const text = slice ? source.content.slice(slice.editFrom, slice.editTo) : ''
    body = <MarkdownLite content={text} noteId={source.id} embedChain={nested} embeds="box" onToggleTask={onToggleTask} />
  }

  const pencilTitle = paneHeld ? PANE_NOTICE : selfPart ? 'Can’t edit a section of its own note here' : 'Edit embed'
  const showPencil = editable && !editing
  const pencilDisabled = !typed && !canEdit

  return (
    <div
      ref={boxRef}
      className={S.box}
      style={width ? { width } : undefined}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null
        if (editingRef.current && next && !e.currentTarget.contains(next)) void leave()
      }}
    >
      <div className={S.header}>
        <span className={S.title}>{label}</span>
        {paneHeld && editable && <span className={S.notice}>{PANE_NOTICE}</span>}
        {showPencil && (
          <button
            type="button"
            className={S.open}
            title={pencilTitle}
            aria-label="Edit embed"
            disabled={pencilDisabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (typed ? openNoteAt(source) : start())}
          >
            <Pencil size={14} />
          </button>
        )}
        <button
          type="button"
          className={S.open}
          title="Open note"
          aria-label="Open note"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => openNoteAt(source, part)}
        >
          <ExternalLink size={14} />
        </button>
      </div>
      <div
        className={S.body}
        data-embed-body
        style={height ? { height } : { maxHeight: 480 }}
      >
        {body}
      </div>
    </div>
  )
}

export function NoteEmbedBox({ inner, hostNoteId, chain, mode, editable, width, height }: Props): ReactElement {
  const notes = useNotesApi()?.notes ?? []
  if (chain.length >= MAX_DEPTH) {
    return <WikilinkButton title={inner} notes={notes} allowNavigate={false} noteId={hostNoteId} />
  }

  const { title, part } = parseWikilink(inner)
  const vaultId = notes.find((n) => n.id === hostNoteId)?.vaultId ?? undefined
  const source = title ? resolveNoteByTitle(title, notes, vaultId) : notes.find((n) => n.id === hostNoteId)
  if (!source) return <Missing text="Note not found" />

  if (mode === 'chip') return <span className={S.chip}>{noteDisplayTitle(source)}</span>

  const partKey = !part ? '' : 'heading' in part ? `h:${part.heading.trim().toLowerCase()}` : `b:${part.blockId}`
  const self = `${source.id}|${partKey}`
  if ([`${hostNoteId}|`, ...chain].includes(self)) return <Missing text="Embed loop" />

  let missing: string | undefined
  if (getNoteType(source)) {
    if (part) return <Missing text="Section not found" />
  } else if (!findSlice(source.content, part)) {
    missing = part && 'blockId' in part ? 'Block not found' : 'Section not found'
  }

  const label = part && 'heading' in part ? `${noteDisplayTitle(source)} › ${part.heading}` : noteDisplayTitle(source)
  return <EmbedFrame source={source} part={part} label={label} chain={chain} self={self} hostNoteId={hostNoteId} editable={editable} width={width} height={height} missing={missing} />
}
