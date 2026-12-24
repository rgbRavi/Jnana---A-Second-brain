// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useState, useRef, useEffect, useLayoutEffect, useCallback, useId } from 'react'
import { setEditHold, useHeldBy } from '../../../lib/noteEditHolds'
import { stopNoteFill, useNoteFill } from '../../../lib/noteFills'
import { subscribePendingPart, takePendingPart } from '../../../lib/pendingNotePart'
import { findSlice } from '../../../core/markdown/noteSlices'
import type { Note } from '../../../types'
import { useNotesContext } from '../../../context/NotesContext'
import { useComposer } from '../../../hooks/useComposer'
import { isAutoTag } from '../../../core/tags'
import { setNoteProgress, convertNoteKind } from '../../../core/notes'
import { CANVAS_NOTE_KIND } from '../../../plugins/canvas'
import { EMPTY_CANVAS_CONTENT } from '../../../plugins/canvas/canvasNote'
import { exportNotes, toastExported } from '../../../core/export'
import { toast } from '../../../lib/toast'
import { NoteView, NoteTypeEditor } from '../../../ui/editor/NoteRenderer'
import { getNoteType } from '../../../lib/noteTypes'
import { LiveEditor, type LiveEditorHandle } from '../../../ui/editor/LiveEditor'
import { useFavourites } from '../../../hooks/useFavourites'
import { MoreVertical, SlidersHorizontal, Circle, BookOpen, PenLine } from 'lucide-react'
import { ContextMenu, type MenuItem } from '../../../ui/ContextMenu'
import { log } from '../../../lib/logger'
import { eventBus } from '../../../lib/eventBus'
import { openRailPanel, isRailHidden, getOpenRailPanel, useOpenRailPanel, useRailVisible } from '../../../ui/rail/RightRail'
import { setActiveNote, clearActiveNote, noteOpened, mayPublishActiveNote, useOwnsActiveNote } from '../../../lib/activeNote'
import { setDraftTitle, clearDraftTitle } from '../../../lib/draftTitles'
import { useLinkRename } from '../../../hooks/useLinkRename'
import { usePluginActions } from '../../../hooks/usePluginActions'
import { runPluginAction, type StoredAction } from '../../../lib/pluginActions'
import Styles from './EditorPane.module.css'
import { registerCloseFlush } from '../../../core/closeGuard'
import { useFullWidth } from '../../../lib/editorWidth'
import { countWords } from './wordCount'
import { noteMode, setNoteMode, type NoteMode as Mode } from './noteModes'
import { viewStateByNote } from './noteViewState'

const AUTOSAVE_MS = 800
/** A change unsaved this long means a save is overdue — only then do we warn. */
const OVERDUE_MS = 3000
const TOOLS_AUTO_KEY = 'jnana.noteTools.autoOpened.v1'
/** Wait before the nth automatic retry of a failed save (last value repeats). */
const RETRY_MS = [5000, 15000, 60000]

function sameUserTags(a: string[], b: string[]): boolean {
  const ua = a.filter((t) => !isAutoTag(t))
  const ub = b.filter((t) => !isAutoTag(t))
  return ua.length === ub.length && ua.every((t, i) => t === ub[i])
}

/**
 * The full editing surface for one open note — the edit-mode half of the old
 * NoteModal lifted out of the overlay and given a full-height layout, a
 * read/edit toggle, and *debounced autosave* (the whole point of leaving the
 * click-Save modal behind). Autosave is scoped to the Desk; NoteModal /
 * NoteItem keep their explicit-save behaviour. Only the *active* tab of a group
 * mounts an EditorPane, so N open tabs never means N live CM6 editors.
 *
 * `active`: this is the pane last worked in (the layout's `activeGroup`).
 */
export function EditorPane({ noteId, active = true }: { noteId: string; active?: boolean }) {
  const { notes, update, remove } = useNotesContext()
  // Set once "Delete note" is confirmed — stops any later autosave/unmount flush.
  const deletedRef = useRef(false)
  const note = notes.find((n) => n.id === noteId)
  // flushSave is memoized on [noteId, update] and also captured by the debounce
  // timer and the unmount flush, so it must read the *current* notes through a
  // ref — a closed-over `notes` would compare the draft against a stale copy.
  const notesRef = useRef(notes)
  notesRef.current = notes
  // What this pane last wrote (or seeded) — tells our own saves apart from
  // changes made to the note elsewhere.
  const lastSavedRef = useRef({ title: note?.title ?? '', content: note?.content ?? '' })
  // Title when the title field gained focus — the rename's "from" on blur.
  const titleAtFocusRef = useRef('')
  const offerLinkRename = useLinkRename()

  const [mode, setModeState] = useState<Mode>(() => noteMode(noteId))
  const paneRef = useRef<HTMLDivElement>(null)
  // Where the reader was (0–1 of the scroll range) when the mode flipped. The two modes
  // scroll different elements, so without this every toggle lands at the top.
  // ponytail: proportional, not line-exact (rendered images/headings shift it a little).
  const scrollFracRef = useRef<number | null>(null)
  const scroller = (): HTMLElement | null =>
    paneRef.current?.querySelector<HTMLElement>(`.${Styles.readBody}, .cm-scroller`) ?? null
  const setMode = (m: Mode) => {
    const el = scroller()
    const range = el ? el.scrollHeight - el.clientHeight : 0
    scrollFracRef.current = el && range > 0 ? el.scrollTop / range : null
    setNoteMode(noteId, m)
    setModeState(m)
  }
  // Passive, not layout: the live editor builds its view in its own passive effect.
  useEffect(() => {
    const frac = scrollFracRef.current
    scrollFracRef.current = null
    if (frac === null) return
    const restore = () => {
      const el = scroller()
      if (el) el.scrollTop = frac * (el.scrollHeight - el.clientHeight)
    }
    restore()
    const raf = requestAnimationFrame(restore) // again once the editor has measured its lines
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])
  const [fullWidth, setFullWidthOn] = useFullWidth()
  const failsRef = useRef(0)
  const [title, setTitle] = useState(note?.title ?? '')
  const [content, setContent] = useState(note?.content ?? '')
  const [tags, setTags] = useState<string[]>(note?.tags ?? [])
  const [status, setStatus] = useState<'saved' | 'dirty' | 'saving' | 'failed'>('saved')
  const [overdue, setOverdue] = useState(false)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  // The menu closes on any outside pointerdown, including the button's own;
  // remember that so the following click doesn't reopen it.
  const menuWasOpenRef = useRef(false)
  const saveFailToastedRef = useRef(false)
  const toolbarActions = usePluginActions('editor.toolbar')
  const menuActions = usePluginActions('note.menu')

  const { addToFavourites, removeFromFavourites, fetchFavourites } = useFavourites()
  const [isFavourite, setIsFavourite] = useState(false)

  useEffect(() => {
    if (noteId) {
      fetchFavourites().then(ids => setIsFavourite(ids.includes(noteId)))
    }
  }, [noteId])

  // Stay in step when the gallery/peek toggles this same note.
  useEffect(() => {
    const h = (p: { id: string; on: boolean }) => {
      if (p.id === noteId) setIsFavourite(p.on)
    }
    eventBus.on('favourite:changed', h)
    return () => eventBus.off('favourite:changed', h)
  }, [noteId])

  // Overdue = still unsaved/saving 3 s after the last edit. The timer restarts on
  // every edit, so steady typing (normal debounce) never turns the pill amber.
  useEffect(() => {
    setOverdue(false)
    if (status !== 'dirty' && status !== 'saving') return
    const t = window.setTimeout(() => setOverdue(true), OVERDUE_MS)
    return () => window.clearTimeout(t)
  }, [status, title, content, tags])

  const editorRef = useRef<LiveEditorHandle>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const maxProgressRef = useRef(0)
  const saveTimer = useRef<number | undefined>(undefined)
  const seededFor = useRef<string | null>(null)
  // Latest draft, for the unmount flush (avoids stale-closure saves).
  const draftRef = useRef({ title, content, tags })
  draftRef.current = { title, content, tags }

  // Media/embeds insert at the editor's cursor (where the insertion bar is), not
  // appended to the end — so importing next to a table/paragraph lands there.
  // Falls back to appending only if the editor isn't mounted.
  const { uploading, isRecording, toolbarProps } = useComposer({
    noteId,
    appendMarkdown: (md) => {
      const handle = editorRef.current
      if (handle) handle.insertAtCursor(md)
      else setContent((prev) => prev + md)
    },
    focusTextarea: () => editorRef.current?.focus(),
  })

  const flushSave = useCallback(async () => {
    const n = notesRef.current.find((x) => x.id === noteId)
    // Never seeded (the note hadn't loaded yet): the draft is blank, not an edit.
    if (!n || deletedRef.current || seededFor.current !== noteId) return
    const { title: t, content: c, tags: tg } = draftRef.current
    if (t.trim() === n.title.trim() && c.trim() === (n.content || '').trim() && sameUserTags(tg, n.tags)) {
      setStatus('saved')
      return
    }
    setStatus('saving')
    try {
      await update(noteId, t.trim(), c.trim(), tg.filter((x) => !isAutoTag(x)))
      lastSavedRef.current = { title: t.trim(), content: c.trim() }
      saveFailToastedRef.current = false
      failsRef.current = 0
      setStatus('saved')
    } catch (err) {
      log.error('Autosave failed', err)
      // One toast per failure streak, not one per keystroke-driven retry.
      if (!saveFailToastedRef.current) {
        saveFailToastedRef.current = true
        toast.error("Couldn't save this note. Your changes are still here; retrying automatically.")
      }
      failsRef.current += 1
      setStatus('failed')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, update])

  // Window close doesn't unmount React, so the unmount flush below never runs —
  // flush through the close guard too. Ref keeps the latest flushSave.
  const flushRef = useRef(flushSave)
  flushRef.current = flushSave
  useEffect(() => registerCloseFlush(() => flushRef.current()), [])

  // Timed retry while a save is failing: 5s, 15s, then every 60s. Any status
  // change (an edit going dirty, a success, a manual retry) or unmount cancels it.
  useEffect(() => {
    if (status !== 'failed') return
    const t = window.setTimeout(
      () => void flushRef.current(),
      RETRY_MS[Math.min(failsRef.current - 1, RETRY_MS.length - 1)] ?? RETRY_MS[0],
    )
    return () => window.clearTimeout(t)
  }, [status])

  // Seed drafts when the pane switches to a different note. Deliberately keyed
  // on noteId only (not note identity) so our own autosave — which gives the
  // note a fresh object on every save — doesn't clobber in-flight edits.
  // `!!note` re-runs it when the note first *arrives*: after a page reload the
  // pane mounts before notes load, and seeding only on noteId left the draft
  // empty for good (and the unmount flush then saved that empty draft over the note).
  useEffect(() => {
    if (!note || seededFor.current === noteId) return
    setTitle(note.title)
    setContent(note.content || '')
    setTags(note.tags)
    seededFor.current = noteId
    lastSavedRef.current = { title: note.title, content: note.content || '' }
    setStatus('saved')
    failsRef.current = 0
    setModeState(noteMode(noteId))
    maxProgressRef.current = 0
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, !!note])

  // Adopt changes made to this note from *elsewhere* (e.g. a rename elsewhere
  // rewriting its [[links]]) while the draft has no unsaved edits — otherwise
  // the next autosave would write the stale draft back over them. Our own saves
  // match `lastSavedRef`, so they never trigger this.
  useEffect(() => {
    if (!note || seededFor.current !== noteId || status !== 'saved') return
    const last = lastSavedRef.current
    if (note.content !== last.content) setContent(note.content || '')
    if (note.title !== last.title) setTitle(note.title)
    lastSavedRef.current = { title: note.title, content: note.content || '' }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?.content, note?.title, status])

  // Debounced autosave on any draft change.
  useEffect(() => {
    if (seededFor.current !== noteId || !note) return
    if (title.trim() === note.title.trim() && content.trim() === (note.content || '').trim() && sameUserTags(tags, note.tags)) {
      setStatus((st) => (st === 'dirty' ? 'saved' : st))
      return
    }
    setStatus('dirty')
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => void flushSave(), AUTOSAVE_MS)
    return () => window.clearTimeout(saveTimer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, content, tags])

  // While AI fills this note the pane only shows the live text (ui/templates/fillNote.ts).
  const fill = useNoteFill(noteId)
  const filling = !!fill
  const wasFillingRef = useRef(filling)

  // Restore caret/scroll on mount, and when a fill ends, and focus; save them on unmount.
  // Layout effect so the cleanup runs before the editor handle detaches.
  useEffect(() => {
    const fillEnded = wasFillingRef.current && !filling
    wasFillingRef.current = filling
    if (filling) return
    // Passive: LiveEditor creates its view in a passive effect, which runs before this one.
    const saved = viewStateByNote.get(noteId)
    if (saved) editorRef.current?.setViewState(saved)
    // With several panes restored at once, only the one last worked in takes the focus.
    // After a fill, never pull the user out of another box.
    if (active && (!fillEnded || document.activeElement === document.body)) editorRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, filling])
  // A part link (`[[Note#Heading]]`) opened this note: scroll to that part.
  // Runs on mount (note just opened) and on notification (note already open).
  const modeRef = useRef(mode)
  modeRef.current = mode
  const noteRef = useRef(note)
  noteRef.current = note
  const scrollToPendingPart = useCallback(() => {
    const n = noteRef.current
    if (!n) return
    const part = takePendingPart(noteId)
    if (!part) return
    const text = n.content || ''
    const slice = findSlice(text, part)
    if (!slice) return
    // No cancel on cleanup: StrictMode re-runs the effect after the part was taken.
    requestAnimationFrame(() => {
      if (modeRef.current === 'edit') {
        editorRef.current?.scrollToPos(slice.from)
        return
      }
      const body = bodyRef.current
      if (!body) return
      const want = 'heading' in part ? part.heading.trim().toLowerCase() : ''
      const h = want
        ? [...body.querySelectorAll('h1,h2,h3,h4,h5,h6')].find((el) => el.textContent?.trim().toLowerCase() === want)
        : undefined
      if (h) h.scrollIntoView({ block: 'start' })
      // ponytail: blocks scroll by position fraction in read mode; exact block anchors if anyone notices.
      else body.scrollTop = (slice.from / Math.max(text.length, 1)) * body.scrollHeight
    })
  }, [noteId])
  useEffect(() => {
    scrollToPendingPart()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, !!note])
  useEffect(
    () => subscribePendingPart((id) => { if (id === noteId) scrollToPendingPart() }),
    [noteId, scrollToPendingPart],
  )
  useLayoutEffect(() => {
    return () => {
      const s = editorRef.current?.getViewState()
      if (s) viewStateByNote.set(noteId, s)
    }
  }, [noteId])

  // Flush pending edits + persist reading progress when the note changes or the
  // pane unmounts (tab closed / switched).
  useEffect(() => {
    const id = noteId
    return () => {
      window.clearTimeout(saveTimer.current)
      void flushSave()
      if (maxProgressRef.current > 0) void setNoteProgress(id, maxProgressRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId])

  // Publish this pane's tools to the right rail. The last pane pressed/focused
  // owns the rail (see the pane's capture handlers); otherwise re-publish every
  // render so the rail tracks live draft state.
  const toolToken = useRef({}).current
  const publishRef = useRef<(opened?: boolean) => void>(() => {})
  useEffect(() => {
    if (mayPublishActiveNote(toolToken)) publishRef.current(false)
  })
  // The active pane shows another note, or this pane becomes the active one.
  useEffect(() => {
    if (active && note) noteOpened(note)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, !!note, active])
  useEffect(() => () => clearActiveNote(toolToken), [toolToken])

  // Tab labels read the live draft title (see lib/draftTitles.ts).
  useEffect(() => () => clearDraftTitle(noteId), [noteId])
  useEffect(() => setDraftTitle(noteId, title), [noteId, title])

  // Publish unsaved-edit hold (lib/noteEditHolds.ts); an embed holding this note makes us read-only.
  const ownerId = useId()
  const heldByEmbed = useHeldBy(noteId, ownerId) === 'embed'
  const holding = status !== 'saved'
  useEffect(() => {
    setEditHold(noteId, ownerId, 'pane', holding)
    return () => setEditHold(noteId, ownerId, 'pane', false)
  }, [noteId, ownerId, holding])

  // First ever pane: open Note tools once so they're discoverable. The one-time
  // flag means a user who closes the panel is never overruled.
  useEffect(() => {
    try {
      if (localStorage.getItem(TOOLS_AUTO_KEY) || isRailHidden() || getOpenRailPanel() !== '') return
      localStorage.setItem(TOOLS_AUTO_KEY, '1')
      openRailPanel('note-tools')
    } catch {
      /* storage unavailable: skip the nudge */
    }
  }, [])

  const openPanel = useOpenRailPanel()
  const railVisible = useRailVisible()
  // Ownership via useOwnsActiveNote (a boolean snapshot), not useActiveNote():
  // this pane re-publishes every render, so subscribing to the state would loop.
  const ownsTools = useOwnsActiveNote(toolToken)
  const toolsOpen = railVisible && openPanel === 'note-tools' && ownsTools

  const handleBodyScroll = () => {
    const el = bodyRef.current
    if (!el) return
    const scrollable = el.scrollHeight - el.clientHeight
    const frac = scrollable > 4 ? el.scrollTop / scrollable : 1
    if (frac > maxProgressRef.current) maxProgressRef.current = Math.min(1, frac)
  }

  if (!note) {
    return <div className={Styles.missing}>This note is no longer available.</div>
  }

  const saveView =
    status === 'failed'
      ? { state: 'failed', text: "Couldn't save", title: "Couldn't save — retry now" }
      : overdue
        ? { state: 'overdue', text: 'Not saved yet', title: 'Changes are taking a while to save' }
        : status === 'saved'
          ? { state: 'saved', text: 'Saved', title: 'All changes saved' }
          : { state: 'saving', text: 'Saving…', title: 'Saving…' }

  const preview: Note = { ...note, title, content, tags }
  const noteType = getNoteType(note)

  publishRef.current = (opened) =>
    setActiveNote(
      {
        note: preview,
        allNotes: notes,
        setUserTags: (userTags) => setTags((prev) => [...prev.filter(isAutoTag), ...userTags]),
        addTag: (tag) => setTags((prev) => (prev.includes(tag) ? prev : [...prev, tag])),
        addLink: (linkTitle) => {
          const wl = `[[${linkTitle}]]`
          setContent((prev) => (prev.includes(wl) ? prev : `${prev.trimEnd()}\n\n${wl}\n`))
        },
        typed: !!noteType,
        editing: mode === 'edit' && !noteType && !fill,
        editorRef,
        toolbarProps,
        uploading,
      },
      toolToken,
      opened,
    )

  // A plugin acts on what's on screen: save pending edits first, or it reads
  // stale content and the pending autosave overwrites whatever it writes.
  const runAfterSave = async (a: StoredAction) => {
    window.clearTimeout(saveTimer.current)
    await flushSave()
    runPluginAction(a, { noteId })
  }

  const toggleFavourite = async () => {
    const next = !isFavourite
    setIsFavourite(next)
    try {
      if (next) await addToFavourites(note.id)
      else await removeFromFavourites(note.id)
    } catch (err) {
      setIsFavourite(!next)
      log.error('Toggling favourite failed', err)
      toast.error("Couldn't update favourites. Please try again.")
    }
  }

  const menuItems: MenuItem[] = [
    { label: isFavourite ? 'Remove from favourites' : 'Add to favourites', onClick: () => void toggleFavourite() },
    { label: 'Full width', checked: fullWidth, onClick: () => setFullWidthOn(!fullWidth) },
    {
      label: 'Export',
      onClick: () =>
        void (async () => {
          try {
            toastExported(await exportNotes([{ ...note, title, content }]))
          } catch (err) {
            log.error('Export failed', err)
            toast.error("Couldn't export this note. Please try again.")
          }
        })(),
    },
    // Only a blank plain note can become a canvas: nothing to lose.
    ...(!noteType && content.trim() === ''
      ? [
          {
            label: 'Convert to canvas',
            onClick: () =>
              void (async () => {
                window.clearTimeout(saveTimer.current)
                try {
                  await flushSave()
                  if (await convertNoteKind(noteId, CANVAS_NOTE_KIND, EMPTY_CANVAS_CONTENT)) {
                    setContent(EMPTY_CANVAS_CONTENT)
                    if (!title.trim()) setTitle('Canvas')
                  } else {
                    toast.error('Only a blank note can be converted to a canvas.')
                  }
                } catch (err) {
                  log.error('Convert to canvas failed', err)
                  toast.error("Couldn't convert this note. Please try again.")
                }
              })(),
          },
        ]
      : []),
    ...menuActions.map((a) => ({ label: a.label, onClick: () => void runAfterSave(a) })),
    {
      label: 'Delete note',
      danger: true,
      separator: true,
      onClick: () =>
        void (async () => {
          window.clearTimeout(saveTimer.current)
          // Save pending edits first so a restore from Trash has them; then
          // block every later save, since the tab unmounts once the note leaves
          // the list and its flush must not resurrect it.
          await flushSave()
          deletedRef.current = true
          try {
            if (!(await remove(noteId))) deletedRef.current = false
          } catch (err) {
            deletedRef.current = false
            log.error('Delete note failed', err)
            toast.error("Couldn't delete this note. Please try again.")
          }
        })(),
    },
  ]

  return (
    <div
      ref={paneRef}
      data-anchor="editor"
      data-anchor-key={noteId}
      className={fullWidth ? Styles.pane : `${Styles.pane} ${Styles.capped}`}
      onPointerDownCapture={() => publishRef.current()}
      onFocusCapture={() => publishRef.current()}
    >
      <div className={Styles.header}>
        <input
          className={Styles.titleInput}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          readOnly={filling}
          onFocus={() => {
            titleAtFocusRef.current = title
          }}
          onBlur={() => void offerLinkRename(noteId, titleAtFocusRef.current, title)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          placeholder="Title (optional)"
          aria-label="Note title"
          spellCheck={false}
        />
        <div className={Styles.headerActions}>
          {isRecording && (
            <span className={Styles.recording} role="status">
              <Circle size={10} fill="currentColor" aria-hidden="true" /> Recording…
            </span>
          )}
          <button
            className={`${Styles.toolsBtn} ${toolsOpen ? Styles.iconBtnOn : ''}`}
            aria-pressed={toolsOpen}
            title="Tags, formatting, AI suggestions and media"
            aria-label="Tags and tools"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              publishRef.current()
              openRailPanel(toolsOpen ? '' : 'note-tools')
            }}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            <span className={Styles.toolsLabel}>Tags &amp; tools</span>
          </button>
          <button
            className={`${Styles.iconBtn} ${mode === 'read' ? Styles.iconBtnOn : ''}`}
            aria-pressed={mode === 'read'}
            aria-label="Reading view"
            title={mode === 'read' ? 'Edit' : 'Reading view'}
            onClick={() => setMode(mode === 'edit' ? 'read' : 'edit')}
          >
            {mode === 'read' ? <PenLine size={16} aria-hidden="true" /> : <BookOpen size={16} aria-hidden="true" />}
          </button>
          {toolbarActions.map((a) => (
            <button
              key={`${a.pluginId}:${a.id}`}
              className={Styles.iconBtn}
              onClick={() => void runAfterSave(a)}
              aria-label={a.label}
              title={`${a.label} — ${a.pluginName}`}
            >
              <span aria-hidden="true">{a.icon}</span>
            </button>
          ))}
          {status === 'failed' ? (
            <button
              className={`${Styles.status} ${Styles.statusBtn}`}
              data-state="failed"
              title={saveView.title}
              aria-label="Retry now"
              onClick={() => void flushSave()}
            >
              <span className={Styles.statusText}>{saveView.text}</span>
            </button>
          ) : (
            <span className={Styles.status} data-state={saveView.state} title={saveView.title}>
              <span className={Styles.statusText}>{saveView.text}</span>
            </span>
          )}
          {/* Only a failure is announced; cleared on the next success. */}
          <span className={Styles.srOnly} role="alert">
            {status === 'failed' ? "Couldn't save this note." : ''}
          </span>
          <button
            className={Styles.iconBtn}
            onPointerDown={() => {
              menuWasOpenRef.current = menuAt !== null
            }}
            onClick={(e) => {
              if (menuWasOpenRef.current) return setMenuAt(null)
              const r = e.currentTarget.getBoundingClientRect()
              setMenuAt({ x: r.right - 200, y: r.bottom + 4 })
            }}
            aria-label="More options"
            aria-haspopup="menu"
            aria-expanded={menuAt !== null}
            title="More options"
          >
            <MoreVertical size={16} aria-hidden="true" />
          </button>
          {menuAt && <ContextMenu x={menuAt.x} y={menuAt.y} items={menuItems} onClose={() => setMenuAt(null)} />}
        </div>
      </div>

      {/* Tags, AI suggestions, media + formatting live in the right rail's
          "Note tools" panel (NoteToolsPanel), fed through lib/activeNote. */}
      {heldByEmbed && <p className={Styles.holdNotice} role="status">Being edited in an embed</p>}
      {fill && (
        <div className={Styles.fillBar}>
          <span role="status">Writing section {fill.done + 1} of {fill.total}…</span>
          <button type="button" className={Styles.fillStop} onClick={() => stopNoteFill(noteId)}>Stop</button>
        </div>
      )}
      {mode === 'edit' && !heldByEmbed && !fill ? (
        noteType ? (
          <div className={Styles.typedFill}>
            <NoteTypeEditor note={note} value={content} onChange={setContent} />
          </div>
        ) : (
          <>
            <LiveEditor
              ref={editorRef}
              className={Styles.editor}
              placeholder="Note content…"
              value={content}
              onChange={setContent}
              onSubmit={() => void flushSave()}
              notes={notes}
              noteId={note.id}
              allowNavigate
              importHandlers={toolbarProps}
            />
            <p className={Styles.meta}>
              <span>{countWords(content)} words</span>
              <span>Edited {new Date(note.updatedAt).toLocaleString()}</span>
            </p>
          </>
        )
      ) : (
        <div className={Styles.readBody} ref={bodyRef} onScroll={handleBodyScroll}>
          {/* A real box for the width cap: NoteView's own wrapper is display:contents. */}
          <div className={Styles.readColumn}>
            <NoteView note={note} content={fill ? fill.text : content} lazy={false} fullscreen />
            <time className={Styles.time}>{new Date(note.updatedAt).toLocaleString()}</time>
          </div>
        </div>
      )}
    </div>
  )
}
