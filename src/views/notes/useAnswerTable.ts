// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The open table view's state, joined with the notes it is given.

import { useCallback, useEffect, useMemo } from 'react'
import { answerColumns, answerRows, DEFAULT_SORT, type AnswerColumn, type AnswerRow, type ViewSpec } from '../../core/templates/answerRows'
import { getAnswerViews, moveKeys } from '../../core/templates/answerViews'
import type { NoteFields } from '../../core/templates/noteFields'
import type { NoteTemplate } from '../../core/templates/template'
import type { AnswerMoves } from '../../core/templates/templateStore'
import { useNoteFieldRows } from '../../hooks/useNoteFieldRows'
import { useNoteTemplates } from '../../hooks/useNoteTemplates'
import { getViewState, setViewState, usePersistentViewState } from '../../hooks/useViewState'
import { eventBus } from '../../lib/eventBus'
import type { Note } from '../../types'
import { NOTES_PREFS_KEY, setNotesViewPrefs } from './useNotesViewPrefs'
import { setNotesSubView } from './working/useWorkingLayout'

const KEY = 'notes.answerTable'
interface Stored { spec: ViewSpec | null; viewId: string | null }
const NONE: Stored = { spec: null, viewId: null }

export interface AnswerTableState {
  template: NoteTemplate | undefined; spec: ViewSpec; viewId: string | null
  columns: AnswerColumn[]; rows: AnswerRow[]; loading: boolean; failed: boolean
  /** Every saved row, to tell "no notes yet" from "none match". */
  savedRows: NoteFields[]
  setSpec: (patch: Partial<ViewSpec>) => void
  openView: (id: string | null) => void
}

const fresh = (templateId: string): ViewSpec => ({ templateId, filters: [], sort: DEFAULT_SORT })

const specOf = ({ templateId, filters, sort, rowsOf }: ViewSpec): ViewSpec => ({ templateId, filters, sort, rowsOf })

// At module load, so a rename made while the table is closed reaches it too.
eventBus.on('note:fields-rewriting', ({ templateId, moves, done }: { templateId: string; moves: AnswerMoves; done: Promise<boolean> }) => {
  void done.then((ok) => {
    const stored = getViewState<Stored>(KEY)
    if (!ok || stored?.spec?.templateId !== templateId) return
    setViewState<Stored>(KEY, { ...stored, spec: moveKeys(stored.spec, moves) })
  })
})

export function useAnswerTable(notes: Note[], enabled: boolean): AnswerTableState {
  const templates = useNoteTemplates()
  const saved = useNoteFieldRows(enabled)
  const [stored, setStored] = usePersistentViewState<Stored>(KEY, NONE)

  const ids = useMemo(() => new Set(notes.map((n) => n.id)), [notes])
  const known = templates.find((t) => t.id === stored.spec?.templateId)
  const used = known ? undefined : templates.find((t) => saved.rows.some((r) => r.templateId === t.id && ids.has(r.noteId)))
  const template = known ?? used ?? templates[0]
  const spec = useMemo(
    () => (known && stored.spec ? stored.spec : fresh(template?.id ?? '')),
    [known, stored.spec, template?.id],
  )
  const viewId = known ? stored.viewId : null

  // Keep the first choice, so typing in the search box can't switch templates.
  useEffect(() => {
    if (enabled && used) setStored({ spec: fresh(used.id), viewId: null })
  }, [enabled, used, setStored])

  const columns = useMemo(() => (template ? answerColumns(template, spec.rowsOf) : []), [template, spec.rowsOf])
  const rows = useMemo(
    () => (enabled && template ? answerRows(saved.rows, notes, spec, template) : []),
    [enabled, template, saved.rows, notes, spec],
  )

  const setSpec = useCallback(
    (patch: Partial<ViewSpec>) => {
      if (patch.templateId && patch.templateId !== spec.templateId) setStored({ spec: fresh(patch.templateId), viewId: null })
      else setStored({ spec: { ...spec, ...patch }, viewId })
    },
    [spec, viewId, setStored],
  )
  const openView = useCallback(
    (id: string | null) => {
      const view = getAnswerViews().find((v) => v.id === id)
      setStored(view ? { spec: specOf(view), viewId: view.id } : { spec, viewId: null })
    },
    [spec, setStored],
  )

  return { template, spec, viewId, columns, rows, loading: saved.loading, failed: saved.failed, savedRows: saved.rows, setSpec, openView }
}

/** Shows the gallery's table with this saved view. The caller navigates. */
export function showAnswerView(id: string): void {
  const view = getAnswerViews().find((v) => v.id === id)
  if (!view) return
  setViewState<Stored>(KEY, { spec: specOf(view), viewId: id })
  setNotesViewPrefs(NOTES_PREFS_KEY, { displayMode: 'table' })
  setNotesSubView('gallery')
}

