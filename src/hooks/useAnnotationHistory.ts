// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useCallback, useMemo, useRef, useState } from 'react'
import type { Annotation } from '../types'
import type { useAnnotations } from './useAnnotations'

type Base = ReturnType<typeof useAnnotations>

type Entry =
  | { t: 'create'; ann: Annotation }
  | { t: 'remove'; ann: Annotation }
  | { t: 'content'; id: string; from: string; to: string }
  | { t: 'position'; id: string; from: string; to: string }

/** Undo/redo over a `useAnnotations` result. Returns a drop-in `base` whose
 *  create/update/updatePosition/remove record their inverse; undo/redo replay
 *  through the raw base (so they aren't recorded themselves). A delete is a
 *  hard delete, so undoing one re-inserts the same row by id. */
export function useAnnotationHistory(raw: Base) {
  const [stacks, setStacks] = useState<{ undo: Entry[]; redo: Entry[] }>({ undo: [], redo: [] })
  const stacksRef = useRef(stacks)
  stacksRef.current = stacks
  // Current rows, kept in step synchronously so back-to-back calls (an eraser
  // drag hitting one stroke twice) see each other before the next render.
  const rowsRef = useRef(raw.annotations)
  rowsRef.current = raw.annotations
  const rawRef = useRef(raw)
  rawRef.current = raw

  const push = (e: Entry) => setStacks((s) => {
    const top = s.undo[s.undo.length - 1]
    // A new box's first commit folds into its creation: one undo removes it.
    if (e.t === 'content' && top?.t === 'create' && top.ann.id === e.id) {
      return { undo: [...s.undo.slice(0, -1), { t: 'create', ann: { ...top.ann, content: e.to } }], redo: [] }
    }
    // A text box created then committed empty leaves no trace. (Text only —
    // ink/highlights have empty content too, and erasing those must be undoable.)
    if (e.t === 'remove' && top?.t === 'create' && top.ann.id === e.ann.id && top.ann.kind === 'pdf_text' && !top.ann.content) {
      return { undo: s.undo.slice(0, -1), redo: [] }
    }
    return { undo: [...s.undo, e], redo: [] }
  })

  const find = (id: string) => rowsRef.current.find((a) => a.id === id)

  const create = useCallback(async (ann: Annotation) => {
    rowsRef.current = [...rowsRef.current, ann]
    push({ t: 'create', ann })
    return rawRef.current.create(ann)
  }, [])

  const update = useCallback(async (id: string, content: string) => {
    const cur = find(id)
    if (cur && cur.content !== content) push({ t: 'content', id, from: cur.content, to: content })
    await rawRef.current.update(id, content)
  }, [])

  const updatePosition = useCallback(async (id: string, position: string) => {
    const cur = find(id)
    if (cur && cur.position !== position) push({ t: 'position', id, from: cur.position, to: position })
    await rawRef.current.updatePosition(id, position)
  }, [])

  const remove = useCallback(async (id: string) => {
    const cur = find(id)
    if (!cur) return
    rowsRef.current = rowsRef.current.filter((a) => a.id !== id)
    push({ t: 'remove', ann: cur })
    await rawRef.current.remove(id)
  }, [])

  const apply = (e: Entry, dir: 'undo' | 'redo'): Promise<unknown> => {
    const r = rawRef.current
    switch (e.t) {
      case 'create': return dir === 'undo' ? r.remove(e.ann.id) : r.create(e.ann)
      case 'remove': return dir === 'undo' ? r.create(e.ann) : r.remove(e.ann.id)
      case 'content': return r.update(e.id, dir === 'undo' ? e.from : e.to)
      case 'position': return r.updatePosition(e.id, dir === 'undo' ? e.from : e.to)
    }
  }

  const step = useCallback(async (dir: 'undo' | 'redo') => {
    const s = stacksRef.current
    const from = dir === 'undo' ? s.undo : s.redo
    const e = from[from.length - 1]
    if (!e) return
    const next = dir === 'undo'
      ? { undo: s.undo.slice(0, -1), redo: [...s.redo, e] }
      : { undo: [...s.undo, e], redo: s.redo.slice(0, -1) }
    stacksRef.current = next
    setStacks(next)
    await apply(e, dir)
  }, [])

  const undo = useCallback(() => step('undo'), [step])
  const redo = useCallback(() => step('redo'), [step])

  const base = useMemo<Base>(
    () => ({ ...raw, create, update, updatePosition, remove }),
    [raw, create, update, updatePosition, remove],
  )

  return { base, undo, redo, canUndo: stacks.undo.length > 0, canRedo: stacks.redo.length > 0 }
}
