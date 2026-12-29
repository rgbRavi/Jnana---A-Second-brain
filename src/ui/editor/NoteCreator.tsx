// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { glassFloat } from '../../lib/glass/glass'
import { useState, useRef, useEffect, useCallback } from 'react'
import { ArrowRight, LayoutTemplate, Maximize2, Minimize2, Pencil, Star, X } from 'lucide-react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Note } from '../../types'
import { useViewState } from '../../hooks/useViewState'
import { useComposer } from '../../hooks/useComposer'
import { usePendingMedia } from '../../hooks/usePendingMedia'
import { useFavourites } from '../../hooks/useFavourites'
import { useComposerOptions, getComposerOptions } from '../../hooks/useComposerOptions'
import { useNotesContext } from '../../context/NotesContext'
import { eventBus } from '../../lib/eventBus'
import { getWorkspaceScope } from '../../hooks/useWorkspaceScope'
import { toast } from '../../lib/toast'
import { showConfirmDialog } from '../../lib/dialog'
import { formatChord } from '../../lib/pluginHotkeys'
import { scopedLog } from '../../lib/logger'
import { loadComposerDraft, saveComposerDraft, flushComposerDraft, clearComposerDraft } from '../../lib/composerDraft'
import { registerCloseFlush } from '../../core/closeGuard'
import { addWorkspaceNote } from '../../core/workspaces'
import { openTemplates } from '../templates/templateUiStore'
import { TagEditor } from '../TagEditor'
import { ComposerSuggestions } from '../ai/ComposerSuggestions'
import { AddContentMenu } from './AddContentMenu'
import { AlignToolbar, FormatToolbar } from './FormatToolbar'
import { LiveEditor, type LiveEditorHandle } from './LiveEditor'
import Styles from './NoteCreator.module.css'
import FavStyles from './FavouriteBtn.module.css'

interface Props {
  onCreate: (title: string, content: string, id?: string, tags?: string[]) => Promise<Note>
  onUpdate: (id: string, title: string, content: string, tags?: string[]) => Promise<Note | undefined>
}

type ComposerState = 'collapsed' | 'expanded' | 'fullscreen'

const LAST_STATE_KEY = 'jnana.composer.lastState'

// Latched open intent. The composer is route-gated (mounted only on Home/Notes),
// so a `composer:open` emitted right after navigating to /notes can fire before
// this component mounts. We set the latch alongside the event; a freshly-mounted
// composer reads it so the intent isn't lost. Use openComposer() from anywhere.
let pendingOpen = false

/** Expand the floating composer and focus it (one-click capture entry point). */
export function openComposer(): void {
  pendingOpen = true
  eventBus.emit('composer:open', null)
}

/** Seed the open state from localStorage (only when "remember last state" is on). */
function initialComposerState(): ComposerState {
  if (!getComposerOptions().rememberState) return 'collapsed'
  try {
    return localStorage.getItem(LAST_STATE_KEY) === 'expanded' ? 'expanded' : 'collapsed'
  } catch {
    return 'collapsed'
  }
}

/**
 * The floating note composer: a compact "Click to take a note" pill that expands
 * into a bottom sheet (⅓ height) and can be maximized to fill the content area.
 * Mounted once at the app level (AppLayout) and shown on the Home & Notes views.
 */
export function NoteCreator({ onCreate, onUpdate }: Props) {
  // Draft fields persist across view switches so an in-progress note isn't lost.
  // Seeded from the persisted draft on first use this session (survives reload).
  const [title, setTitle] = useViewState('notes.composer.title', () => loadComposerDraft().title)
  const [content, setContent] = useViewState('notes.composer.content', () => loadComposerDraft().content)
  const [tags, setTags] = useViewState<string[]>('notes.composer.tags', () => loadComposerDraft().tags)
  const [saveFavourite, setSaveFavourite] = useViewState('notes.composer.favourite', () => loadComposerDraft().favourite)
  const [state, setState] = useViewState<ComposerState>('notes.composer.state', initialComposerState)
  const [saving, setSaving] = useState(false)
  // Bumped on save to remount the AI suggestion panels, clearing their results.
  const [draftKey, setDraftKey] = useState(0)
  const [options] = useComposerOptions()
  const { addToFavourites } = useFavourites()

  // In the view store (not refs) so they survive a route unmount/remount mid-save.
  const [pendingNoteId, setPendingNoteId] = useViewState('notes.composer.noteId', () => crypto.randomUUID())
  // Set once onCreate succeeds, so a retry after a later failure doesn't create a duplicate.
  const [createdNote, setCreatedNote] = useViewState<Note | null>('notes.composer.createdNote', null)
  const savingRef = useRef(false)
  const editorRef = useRef<LiveEditorHandle>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  // Latest title, read inside the (stable) composer:open handler without re-subscribing.
  const titleValRef = useRef(title)
  titleValRef.current = title
  const { addPendingMedia, flushPendingMedia, resetPendingMedia } = usePendingMedia()
  const { notes } = useNotesContext()

  // Media/embeds insert at the editor's cursor (where the insertion bar is), not
  // appended to the end — so importing next to a table/paragraph lands there.
  // Falls back to appending only if the editor isn't mounted. Used by both the
  // toolbar and the right-click "Import" submenu.
  const { uploading, isRecording, toolbarProps } = useComposer({
    noteId: pendingNoteId,
    appendMarkdown: (md) => {
      const handle = editorRef.current
      if (handle) handle.insertAtCursor(md)
      else setContent((prev) => prev + md)
    },
    focusTextarea: () => editorRef.current?.focus(),
    onRegisterPendingMedia: addPendingMedia,
  })

  const draftNote: Note = {
    id: pendingNoteId,
    title,
    content,
    tags,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }

  const open = state !== 'collapsed'

  // Focus the editor when the composer opens.
  useEffect(() => {
    if (state === 'collapsed') return
    const t = window.setTimeout(() => editorRef.current?.focus(), 60)
    return () => window.clearTimeout(t)
  }, [state])

  // Quick-note capture: expand and drop the cursor straight in. Reopens the
  // in-progress draft rather than resetting it. Focuses the title for a fresh
  // note, or the body when a draft already has a title.
  const runOpen = useCallback(() => {
    setState('expanded')
    window.setTimeout(() => {
      if (titleValRef.current.trim()) editorRef.current?.focus()
      else titleRef.current?.focus()
    }, 70)
  }, [setState])

  useEffect(() => {
    const handler = () => {
      pendingOpen = false
      runOpen()
    }
    eventBus.on('composer:open', handler)
    // Catch an open intent latched before this (route-gated) composer mounted.
    if (pendingOpen) {
      pendingOpen = false
      runOpen()
    }
    return () => eventBus.off('composer:open', handler)
  }, [runOpen])

  // Remember collapsed/expanded across reloads (fullscreen is transient).
  useEffect(() => {
    if (!options.rememberState) return
    if (state === 'collapsed' || state === 'expanded') {
      try {
        localStorage.setItem(LAST_STATE_KEY, state)
      } catch {
        /* storage unavailable */
      }
    }
  }, [state, options.rememberState])

  // Persist the draft (debounced) and flush it on window close.
  useEffect(() => {
    saveComposerDraft({ title, content, tags, favourite: saveFavourite })
  }, [title, content, tags, saveFavourite])
  useEffect(
    () =>
      registerCloseFlush(async () => {
        flushComposerDraft()
      }),
    [],
  )

  const resetDraft = () => {
    setTitle('')
    setContent('')
    setTags([])
    setSaveFavourite(false)
    setPendingNoteId(crypto.randomUUID())
    setCreatedNote(null)
    resetPendingMedia()
    setDraftKey((k) => k + 1)
    clearComposerDraft()
  }

  const handleSave = async () => {
    if (saving || savingRef.current || isRecording) return
    if (!content.trim() && !title.trim()) return
    // Composer still shows the draft here — the letter-to-sidebar effect copies it.
    eventBus.emit('composer:saving', { noteId: pendingNoteId })
    savingRef.current = true
    setSaving(true)
    // Tuck the editor back into its pill straight away; the save finishes behind it.
    setState('collapsed')
    try {
      let saved = createdNote
      if (!saved) {
        saved = await onCreate(title, content, pendingNoteId, tags)
        setCreatedNote(saved)
      }
      await flushPendingMedia(saved.id)
      await onUpdate(saved.id, title, content, tags)
      if (saveFavourite) await addToFavourites(saved.id)
      // When captured from inside a workspace, file the new note there too.
      const wsId = getWorkspaceScope()
      if (wsId) {
        await addWorkspaceNote(wsId, saved.id).catch((err) => {
          scopedLog('workspaces').warn('add captured note to workspace failed', err)
          toast.error("Saved, but couldn't add it to the workspace.")
        })
      }
      resetDraft()
    } catch (err) {
      scopedLog('composer').error('save failed', err)
      toast.error("Couldn't save your note. Your draft is kept.")
      setState((s) => (s === 'collapsed' ? 'expanded' : s))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const handleCancel = () => setState((s) => (s === 'fullscreen' ? 'expanded' : 'collapsed'))

  const hasDraft = !!(title.trim() || content.trim() || tags.length)

  const handleDiscard = async () => {
    if (saving) return
    if (hasDraft) {
      const ok = await showConfirmDialog({
        title: 'Discard this draft?',
        message: 'The title, body and tags will be deleted.',
        confirmLabel: 'Discard',
        danger: true,
      })
      if (!ok) return
    }
    resetDraft()
    setState('collapsed')
  }

  const handleKeyDown = (e: ReactKeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      void handleSave()
    } else if (e.key === 'Escape') {
      handleCancel()
    }
  }

  // Pasting an image attaches it inline, same as the ＋ menu's upload — plain
  // text keeps the browser's native paste.
  const pillAlpha = Math.max(0, Math.min(1, (100 - options.transparency) / 100))
  // Variables, not properties: inline properties would beat the glass rule.
  const pillStyle = {
    // color-mix against --surface directly (not the --surface-rgb companion var) so
    // this can't drift out of sync with whatever Theme Studio currently has applied.
    '--pill-bg': `color-mix(in srgb, var(--surface) ${Math.round(pillAlpha * 100)}%, transparent)`,
    '--pill-blur': options.glass ? 'blur(12px)' : 'none',
  } as CSSProperties

  return (
    <div className={`${Styles.dock} ${Styles[state] ?? ''}`}>
      {/* Collapsed pill */}
      <button ref={glassFloat}
        type="button"
        className={Styles.pill}
        data-anchor="composer.pill"
        style={pillStyle}
        onClick={() => setState('expanded')}
        disabled={saving}
        aria-disabled={saving}
        aria-label="Take a note"
        inert={open}
      >
        <span className={Styles.pillIcon} aria-hidden="true">
          <Pencil size={15} />
        </span>
        {hasDraft ? 'Continue draft…' : 'Click to take a note'}
      </button>

      {/* Expanded / fullscreen panel */}
      <div ref={glassFloat} data-fx-host className={Styles.panel} data-anchor="composer" aria-label="Note composer" onKeyDown={handleKeyDown} inert={!open}>
        <div className={Styles.header}>
          <div className={Styles.headerRight}>
            <button
              type="button"
              className={Styles.headerBtn}
              onClick={() => setState((s) => (s === 'fullscreen' ? 'expanded' : 'fullscreen'))}
              title={state === 'fullscreen' ? 'Restore' : 'Maximize'}
              aria-label={state === 'fullscreen' ? 'Restore' : 'Maximize'}
            >
              {state === 'fullscreen' ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button
              type="button"
              className={Styles.headerBtn}
              onClick={() => setState('collapsed')}
              title="Collapse (keeps your draft)"
              aria-label="Collapse (keeps your draft)"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <input
          ref={titleRef}
          className={Styles.title}
          type="text"
          placeholder="Title (optional)"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={handleKeyDown}
        />

        <div className={Styles.tagSection}>
          <TagEditor tags={tags} onChange={setTags} />
        </div>
        <div className={Styles.suggestRow}>
          <ComposerSuggestions
            key={draftKey}
            note={draftNote}
            allNotes={notes}
            currentTags={tags}
            onAddTag={(tag) => setTags((prev) => (prev.includes(tag) ? prev : [...prev, tag]))}
            onAddLink={(linkTitle) => {
              const wl = `[[${linkTitle}]]`
              setContent((prev) => (prev.includes(wl) ? prev : `${prev.trimEnd()}\n\n${wl}\n`))
            }}
          />
        </div>

        <LiveEditor
          ref={editorRef}
          className={Styles.bodyEditor}
          placeholder="What do you want to remember?"
          value={content}
          onChange={setContent}
          onSubmit={() => void handleSave()}
          onCancel={handleCancel}
          notes={notes}
          noteId={pendingNoteId}
          allowNavigate={false}
          importHandlers={toolbarProps}
        />

        <div className={Styles.footer}>
          <AddContentMenu {...toolbarProps} disabled={saving || uploading} />
          <FormatToolbar editorRef={editorRef} disabled={saving || uploading} />
          <AlignToolbar editorRef={editorRef} disabled={saving || uploading} />
          <button
            type="button"
            className={FavStyles.favouriteBtn}
            onClick={() => openTemplates({ view: 'pick' })}
            title="New from template"
            aria-label="New from template"
          >
            <LayoutTemplate size={16} aria-hidden="true" />
          </button>
          <span className={Styles.hint}>{formatChord('mod+enter')} to save</span>
          <div className={Styles.footerEnd}>
            {hasDraft && (
              <button
                type="button"
                className={Styles.discard}
                onClick={() => void handleDiscard()}
                disabled={saving}
                title="Discard draft"
              >
                Discard draft
              </button>
            )}
            <button
              type="button"
              className={FavStyles.favouriteBtn}
              onClick={() => setSaveFavourite((v) => !v)}
              title={saveFavourite ? 'Remove from favourites on save' : 'Add to favourites on save'}
              aria-label={saveFavourite ? 'Remove from favourites on save' : 'Add to favourites on save'}
            >
              {saveFavourite ? <Star size={16} fill="currentColor" /> : <Star size={16} />}
            </button>
            <span
              className={Styles.saveWrap}
              title={isRecording ? 'Finish recording before save' : undefined}
            >
              <button
                type="button"
                className={Styles.save}
                onClick={handleSave}
                disabled={saving || isRecording || (!content.trim() && !title.trim())}
              >
                {saving ? 'Saving…' : <>That's my note <ArrowRight size={15} /></>}
              </button>
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
