// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Module store of saved views, kept in localStorage.

import { eventBus } from '../../lib/eventBus'
import { toast } from '../../lib/toast'
import { DEFAULT_SORT, MAX_FILTERS, type ViewFilter, type ViewSpec } from './answerRows'
import type { AnswerMoves } from './templateStore'

const STORAGE_KEY = 'jnana.answerViews.v1'
const MAX_VIEWS = 50
const MAX_NAME = 60

export interface AnswerView extends ViewSpec { id: string; name: string; onHome: boolean }

const isString = (v: unknown) => typeof v === 'string'
const isText = (v: unknown) => v === undefined || isString(v)

function isView(v: unknown): v is AnswerView {
  const x = v as AnswerView | null
  return !!x && typeof x === 'object' && isString(x.id) && isString(x.name) && isString(x.templateId) && typeof x.onHome === 'boolean' &&
    isText(x.rowsOf) && !!x.sort && isString(x.sort.key) && (x.sort.order === 'asc' || x.sort.order === 'desc') &&
    Array.isArray(x.filters) && x.filters.every((f: ViewFilter) => !!f && isString(f.key) && isText(f.text) && isText(f.from) && isText(f.to))
}

let views: AnswerView[] | null = null
const listeners = new Set<() => void>()

function load(): AnswerView[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter(isView) : []
  } catch {
    return []
  }
}

/** Stable between changes, in the order made. */
export const getAnswerViews = (): AnswerView[] => (views ??= load())

export function subscribeAnswerViews(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** Written first: a failed write must not look saved. */
function commit(next: AnswerView[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  views = next
  listeners.forEach((l) => l())
}

export function saveAnswerView(v: Omit<AnswerView, 'id'> & { id?: string }): AnswerView {
  const name = v.name.trim().slice(0, MAX_NAME)
  if (!name) throw new Error('Give the view a name.')
  const all = getAnswerViews()
  const known = all.some((x) => x.id === v.id)
  if (!known && all.length >= MAX_VIEWS) throw new Error(`You can save ${MAX_VIEWS} views at most.`)
  const view: AnswerView = { ...v, id: known ? v.id! : crypto.randomUUID(), name, filters: v.filters.slice(0, MAX_FILTERS) }
  commit(known ? all.map((x) => (x.id === view.id ? view : x)) : [...all, view])
  return view
}

export function deleteAnswerView(id: string): void {
  commit(getAnswerViews().filter((v) => v.id !== id))
}

export function moveKeys<T extends ViewSpec>(v: T, moves: AnswerMoves): T {
  const map = new Map(moves)
  /** The new key, or null when it was removed. A table column's key is `field/column`. */
  const to = (key: string) => {
    const [field, ...column] = key.split('/')
    const next = map.has(field) ? map.get(field)! : field
    return next === null ? null : [next, ...column].join('/')
  }
  const sortKey = to(v.sort.key)
  const rowsOf = v.rowsOf === undefined ? undefined : to(v.rowsOf) ?? undefined
  return {
    ...v,
    filters: v.filters.flatMap((f) => {
      const key = to(f.key)
      return key === null ? [] : [{ ...f, key }]
    }),
    sort: sortKey === null ? DEFAULT_SORT : { ...v.sort, key: sortKey },
    rowsOf,
  }
}

eventBus.on('note:fields-rewriting', ({ templateId, moves, done }: { templateId: string; moves: AnswerMoves; done: Promise<boolean> }) => {
  void done.then((ok) => {
    if (!ok || !getAnswerViews().some((v) => v.templateId === templateId)) return
    try {
      commit(getAnswerViews().map((v) => (v.templateId === templateId ? moveKeys(v, moves) : v)))
    } catch {
      toast.error("Couldn't update the saved views.")
    }
  })
})
