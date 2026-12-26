// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { useNotesContext } from '../../context/NotesContext'
import type { Note } from '../../types'
import { NoteItem } from '../../ui/editor/NoteItem'
import { NoteModal } from '../../ui/NoteModal'
import { eventBus } from '../../lib/eventBus'
import { scopedLog } from '../../lib/logger'

const wsLog = scopedLog('workspaces')
import { toast } from '../../lib/toast'
import { getAllLinks } from '../../core/notes'
import { isAutoTag } from '../../core/tags'
import { useViewState } from '../../hooks/useViewState'
import { useFavourites } from '../../hooks/useFavourites'
import { useWorkspaceNotes } from '../../hooks/useWorkspaceNotes'
import { useNotesViewPrefs } from '../notes/useNotesViewPrefs'
import { applyFilters, sortNotes, buildLinkCounts } from '../notes/filterNotes'
import { NotesToolbar } from '../notes/NotesToolbar'
import { NotesFilterBar } from '../notes/NotesFilterBar'
import { AddNotesPicker } from './AddNotesPicker'
import { WorkspaceTagChips } from './WorkspaceTagChips'

import NoteStyles from '../notes/Notes.module.css'

/** Shared prefs key for every workspace's notes tab (kept separate from All-Notes). */
const PREFS_KEY = 'workspace'

interface Props {
  workspaceId: string
  /** Opens the (app-level) composer; new notes auto-add to the active workspace. */
  onNewNote: () => void
}

export function WorkspaceNotes({ workspaceId, onNewNote }: Props) {
  const { update, updateTags } = useNotesContext()
  const { notes, loading, pinnedIds, removeNote, togglePin } = useWorkspaceNotes(workspaceId)

  const prefs = useNotesViewPrefs(PREFS_KEY)
  // Table is offered by the Notes gallery only.
  const displayMode = prefs.displayMode === 'table' ? 'card' : prefs.displayMode
  const [search, setSearch] = useViewState('workspace.search', '')
  const [activeTag, setActiveTag] = useViewState<string | null>('workspace.tag:' + workspaceId, null)
  const [filtersOpen, setFiltersOpen] = useViewState('workspace.filtersOpen', false)
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const expandedNote = notes.find((n) => n.id === expandedNoteId)

  const { fetchFavourites, addToFavourites, removeFromFavourites } = useFavourites()
  const [favSet, setFavSet] = useState<Set<string>>(new Set())
  const [linkCounts, setLinkCounts] = useState<Map<string, number>>(new Map())

  useEffect(() => {
    let active = true
    const refresh = () =>
      fetchFavourites()
        .then((ids) => { if (active) setFavSet(new Set(ids)) })
        .catch((err) => wsLog.warn('favourites load failed', err))
    refresh()
    eventBus.on('note:saved', refresh)
    return () => {
      active = false
      eventBus.off('note:saved', refresh)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    let active = true
    const refresh = () =>
      getAllLinks()
        .then((edges) => { if (active) setLinkCounts(buildLinkCounts(edges)) })
        .catch((err) => wsLog.warn('link counts load failed', err))
    refresh()
    eventBus.on('link:created', refresh)
    eventBus.on('link:removed', refresh)
    eventBus.on('note:deleted', refresh)
    return () => {
      active = false
      eventBus.off('link:created', refresh)
      eventBus.off('link:removed', refresh)
      eventBus.off('note:deleted', refresh)
    }
  }, [])

  const favSetRef = useRef(favSet)
  favSetRef.current = favSet
  const toggleFavourite = useCallback(
    async (id: string) => {
      const has = favSetRef.current.has(id)
      try {
        if (has) await removeFromFavourites(id)
        else await addToFavourites(id)
      } catch (err) {
        toast.error('Could not update favourite: ' + String(err))
        return
      }
      setFavSet((prev) => {
        const next = new Set(prev)
        if (has) next.delete(id)
        else next.add(id)
        return next
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  // Stable (id-based) handler for React.memo(NoteItem) to actually bite.
  const handleExpand = useCallback((note: Note) => {
    eventBus.emit('note:opened', note)
    setExpandedNoteId(note.id)
  }, [])

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const n of notes) for (const t of n.tags) set.add(t)
    return [...set].sort((a, b) => {
      const aAuto = isAutoTag(a)
      const bAuto = isAutoTag(b)
      if (aAuto !== bAuto) return aAuto ? 1 : -1
      return a.localeCompare(b)
    })
  }, [notes])

  const visible = useMemo(() => {
    // Pinned notes float to the top, then the chosen sort applies within each group.
    const tagged = activeTag ? notes.filter((n) => n.tags.includes(activeTag)) : notes
    const filtered = applyFilters(tagged, prefs.filters, search, favSet, linkCounts)
    const sorted = sortNotes(filtered, prefs.sortBy, prefs.sortOrder, linkCounts)
    return [...sorted].sort((a, b) => Number(pinnedIds.has(b.id)) - Number(pinnedIds.has(a.id)))
  }, [notes, activeTag, prefs.filters, prefs.sortBy, prefs.sortOrder, search, favSet, linkCounts, pinnedIds])

  const existingIds = useMemo(() => new Set(notes.map((n) => n.id)), [notes])

  return (
    <div className={NoteStyles.notesContainer}>
      <NotesToolbar
        search={search}
        onSearch={setSearch}
        filtersOpen={filtersOpen}
        onToggleFilters={() => setFiltersOpen((v) => !v)}
        prefsKey={PREFS_KEY}
        newLabel={<><Pencil size={15} /> New note</>}
        onNew={onNewNote}
        extraActions={
          <button className={NoteStyles.addBtn} onClick={() => setPicking(true)}>
            <Plus size={15} /> Add notes
          </button>
        }
      />
      <WorkspaceTagChips key={workspaceId} notes={notes} loading={loading} active={activeTag} onSelect={setActiveTag} />
      {filtersOpen && <NotesFilterBar allTags={allTags} prefsKey={PREFS_KEY} />}

      <div className={NoteStyles.notesScroll}>
        {notes.length === 0 && (
          <p className={NoteStyles.noteEmpty}>
            No notes here yet — create one or add existing notes to this workspace.
          </p>
        )}
        {notes.length > 0 && visible.length === 0 && (
          <p className={NoteStyles.noteEmpty}>No notes match your filters.</p>
        )}

        {/* The empty states above already say there's nothing — don't add "0 notes". */}
        {visible.length > 0 && (
          <p className={NoteStyles.listCount}>
            {visible.length === notes.length
              ? `${notes.length} note${notes.length === 1 ? '' : 's'}`
              : `${visible.length} of ${notes.length} notes`}
          </p>
        )}
        <div className={`${NoteStyles.list} ${NoteStyles[displayMode]}`}>
          {visible.map((note) => (
            <NoteItem
              key={note.id}
              note={note}
              variant={displayMode}
              isFavourite={favSet.has(note.id)}
              onToggleFavourite={toggleFavourite}
              pinned={pinnedIds.has(note.id)}
              onTogglePin={togglePin}
              onUpdate={update}
              onRemove={removeNote}
              removeTitle="Remove from workspace"
              onExpand={handleExpand}
            />
          ))}
        </div>
      </div>

      {expandedNote && (
        <NoteModal
          note={expandedNote}
          isOpen={!!expandedNoteId}
          onClose={() => setExpandedNoteId(null)}
          onUpdate={update}
          onUpdateTags={updateTags}
        />
      )}

      {picking && (
        <AddNotesPicker
          workspaceId={workspaceId}
          existingIds={existingIds}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}
