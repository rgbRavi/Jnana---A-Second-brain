// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Persistent dashboard preferences (localStorage module store + useSyncExternalStore,
// same pattern as useComposerOptions). Phase 1 uses a single layout; the model
// already carries order + multiple layouts so Phase 2 (drag-reorder + saved
// layouts) only adds UI.

import { useSyncExternalStore } from 'react'
import type { SuggestionSource } from '../../../core/graph/suggestedLinks'
import { getAnswerViews, subscribeAnswerViews } from '../../../core/templates/answerViews'
import { getTemplates, subscribeTemplates } from '../../../core/templates/templateStore'
import { listDashboardCards, subscribeContributions, type DashboardCardKey } from '../../../lib/pluginContributions'
import {
  ALL_SECTIONS,
  DEFAULT_LAYOUT_ID,
  DEFAULT_SUGGEST_SOURCE,
  defaultGrid,
  GRID_COLS,
  isPluginItem,
  isViewItem,
  PLUGIN_CARD_H,
  PRESET_LAYOUTS,
  type DashboardItemId,
  type DashboardLayout,
  type DashboardPrefs,
  type GridItem,
  type SectionId,
  type ViewCardKey,
} from './types'

const STORAGE_KEY = 'jnana.dashboard.prefs'

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `layout-${Date.now()}`

/** Ensure every section has a grid entry (drop unknown/dupes; fill missing from
 *  the default grid). Layouts from before the grid model fall back to default.
 *  Plugin and view card entries are kept even while their plugin isn't loaded (or
 *  the view is gone), so a card comes back where the user left it; each card in
 *  `cardKeys` without an entry is placed below everything (the grid's compaction pulls it up under the last
 *  visible card). */
export function normalizeLayout(l: DashboardLayout, cardKeys: readonly (DashboardCardKey | ViewCardKey)[] = []): DashboardLayout {
  const known = new Set<DashboardItemId>(ALL_SECTIONS)
  const isCard = (id: DashboardItemId) => isPluginItem(id) || isViewItem(id)
  const keep = (id: DashboardItemId) => known.has(id) || isCard(id)
  const byId = new Map<SectionId, GridItem>()
  const plugins = new Map<DashboardItemId, GridItem>()
  for (const it of l.grid ?? []) {
    if (!it) continue
    if (known.has(it.i)) {
      if (!byId.has(it.i as SectionId)) byId.set(it.i as SectionId, it)
    } else if (isCard(it.i) && !plugins.has(it.i)) plugins.set(it.i, it)
  }
  if (byId.size < ALL_SECTIONS.length) {
    for (const d of defaultGrid()) if (!byId.has(d.i as SectionId)) byId.set(d.i as SectionId, d)
  }
  const grid = [...ALL_SECTIONS.map((id) => byId.get(id)!), ...plugins.values()]
  for (const key of cardKeys) {
    if (plugins.has(key)) continue
    const y = Math.max(0, ...grid.map((g) => g.y + g.h))
    const item: GridItem = { i: key, x: 0, y, w: GRID_COLS / 2, h: PLUGIN_CARD_H, minW: 3, minH: 3 }
    grid.push(item)
    plugins.set(key, item)
  }
  return {
    ...l,
    grid,
    hidden: (l.hidden ?? []).filter(keep),
    collapsed: (l.collapsed ?? []).filter(keep),
  }
}

function load(): DashboardPrefs {
  let stored: DashboardPrefs | null = null
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) stored = JSON.parse(raw) as DashboardPrefs
  } catch {
    stored = null
  }
  // Built-in presets always exist (user edits to them are preserved); custom
  // layouts follow.
  const layouts: DashboardLayout[] = PRESET_LAYOUTS.map((p) => {
    const existing = stored?.layouts?.find((l) => l.id === p.id)
    return existing ? normalizeLayout({ ...existing, builtin: true }) : { ...p }
  })
  for (const l of stored?.layouts ?? []) {
    if (!PRESET_LAYOUTS.some((p) => p.id === l.id)) layouts.push(normalizeLayout(l))
  }
  const activeLayoutId = layouts.some((l) => l.id === stored?.activeLayoutId)
    ? (stored!.activeLayoutId as string)
    : DEFAULT_LAYOUT_ID
  const suggestSource: SuggestionSource = stored?.suggestSource === 'ai' ? 'ai' : DEFAULT_SUGGEST_SOURCE
  return { layouts, activeLayoutId, suggestSource }
}

let prefs: DashboardPrefs = load()
const listeners = new Set<() => void>()

function commit(next: DashboardPrefs) {
  prefs = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* storage unavailable */
  }
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const getSnapshot = () => prefs

// Which plugin cards exist, and their titles, as a string: compared by value, so a
// card that only updates its blocks (a ticking clock) doesn't re-render the
// dashboard or GraphView — PluginCardBody subscribes for content on its own.
const cardSignature = () =>
  [
    ...listDashboardCards().map((c) => `${c.key}\u0000${c.title}`),
    // Templates load after boot, and a view without its template has no card.
    ...homeViews().map((v) => `view:${v.id}\u0000${v.name}\u0000${getTemplates().some((t) => t.id === v.templateId)}`),
  ].join('\n')

const homeViews = () => getAnswerViews().filter((v) => v.onHome)

function subscribeCards(l: () => void): () => void {
  const stops = [subscribeContributions(l), subscribeAnswerViews(l), subscribeTemplates(l)]
  return () => stops.forEach((stop) => stop())
}

function activeLayout(p: DashboardPrefs): DashboardLayout {
  return p.layouts.find((l) => l.id === p.activeLayoutId) ?? p.layouts[0]
}

function mutateActive(fn: (l: DashboardLayout) => DashboardLayout) {
  const active = activeLayout(prefs)
  const nextLayout = fn(active)
  commit({ ...prefs, layouts: prefs.layouts.map((l) => (l.id === active.id ? nextLayout : l)) })
}

const toggleInList = (list: DashboardItemId[], id: DashboardItemId) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id]

// ── Layout management (multiple saved layouts) ──
function switchLayout(id: string) {
  if (prefs.layouts.some((l) => l.id === id)) commit({ ...prefs, activeLayoutId: id })
}
function createLayout(name: string): string {
  const id = newId()
  const copy: DashboardLayout = { ...activeLayout(prefs), id, name: name.trim() || 'New layout', builtin: false }
  commit({ ...prefs, layouts: [...prefs.layouts, copy], activeLayoutId: id })
  return id
}
function renameLayout(id: string, name: string) {
  const trimmed = name.trim()
  if (!trimmed) return
  commit({ ...prefs, layouts: prefs.layouts.map((l) => (l.id === id ? { ...l, name: trimmed } : l)) })
}
function deleteLayout(id: string) {
  const target = prefs.layouts.find((l) => l.id === id)
  if (!target || target.builtin) return
  const layouts = prefs.layouts.filter((l) => l.id !== id)
  const activeLayoutId = prefs.activeLayoutId === id ? DEFAULT_LAYOUT_ID : prefs.activeLayoutId
  commit({ ...prefs, layouts, activeLayoutId })
}

function setSuggestSource(source: SuggestionSource) {
  if (source !== prefs.suggestSource) commit({ ...prefs, suggestSource: source })
}

export interface LayoutMeta {
  id: string
  name: string
  builtin?: boolean
}

export interface DashboardPrefsApi {
  active: DashboardLayout
  layouts: LayoutMeta[]
  activeId: string
  isHidden: (id: DashboardItemId) => boolean
  isCollapsed: (id: DashboardItemId) => boolean
  toggleHidden: (id: DashboardItemId) => void
  toggleCollapsed: (id: DashboardItemId) => void
  /** Persist a new grid arrangement (drag-move / resize). */
  setGrid: (grid: GridItem[]) => void
  resetLayout: () => void
  switchLayout: (id: string) => void
  /** Save the current layout as a new named layout; returns its id. */
  createLayout: (name: string) => string
  renameLayout: (id: string, name: string) => void
  deleteLayout: (id: string) => void
  /** Where the "Suggested links" tile and the graph overlay get their pairs. */
  suggestSource: SuggestionSource
  setSuggestSource: (source: SuggestionSource) => void
}

export function useDashboardPrefs(): DashboardPrefsApi {
  const p = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  // Re-render when a plugin card registers, goes away or is renamed (plugins load after boot).
  useSyncExternalStore(subscribeCards, cardSignature, cardSignature)
  const active = normalizeLayout(
    activeLayout(p),
    [...listDashboardCards().map((c) => c.key), ...homeViews().map((v): ViewCardKey => `view:${v.id}`)],
  )
  return {
    active,
    layouts: p.layouts.map((l) => ({ id: l.id, name: l.name, builtin: l.builtin })),
    activeId: active.id,
    isHidden: (id) => active.hidden.includes(id),
    isCollapsed: (id) => active.collapsed.includes(id),
    toggleHidden: (id) => mutateActive((l) => ({ ...l, hidden: toggleInList(l.hidden, id) })),
    toggleCollapsed: (id) => mutateActive((l) => ({ ...l, collapsed: toggleInList(l.collapsed, id) })),
    setGrid: (grid) => mutateActive((l) => ({ ...l, grid })),
    resetLayout: () => mutateActive((l) => ({ ...l, grid: defaultGrid(), hidden: [], collapsed: [] })),
    suggestSource: p.suggestSource,
    setSuggestSource,
    switchLayout,
    createLayout,
    renameLayout,
    deleteLayout,
  }
}
