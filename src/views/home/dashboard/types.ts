// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Dashboard configuration model. The Home page renders widgets from this config
// via the hand-rolled DashboardGrid: each widget has a grid position+size (x,y,w,h) the user
// can drag to move and drag any edge/corner to resize; the grid auto-compacts.

import type { SuggestionSource } from '../../../core/graph/suggestedLinks'
import type { DashboardCardKey } from '../../../lib/pluginContributions'

export type SectionId =
  | 'quickActions'
  | 'dailySummary'
  | 'continueLearning'
  | 'favourites'
  | 'insights'
  | 'graphSnapshot'
  | 'projects'
  | 'recentImports'
  | 'backgroundTasks'
  | 'activityHeatmap'

/** A saved view of template answers shown on Home. */
export type ViewCardKey = `view:${string}`
/** A grid item: a built-in section, a plugin card (`plugin:<pluginId>:<cardId>`) or a view. */
export type DashboardItemId = SectionId | DashboardCardKey | ViewCardKey
export const isViewItem = (id: unknown): id is ViewCardKey => typeof id === 'string' && id.startsWith('view:')
export const isPluginItem = (id: unknown): id is DashboardCardKey => typeof id === 'string' && id.startsWith('plugin:')
/** Starting height (rows) of a plugin card the dashboard hasn't placed before. */
export const PLUGIN_CARD_H = 8

/** Canonical section set + default order. New widgets are appended here. */
export const ALL_SECTIONS: SectionId[] = [
  'quickActions',
  'dailySummary',
  'continueLearning',
  'favourites',
  'insights',
  'graphSnapshot',
  'projects',
  'recentImports',
  'activityHeatmap',
  'backgroundTasks',
]

export const GRID_COLS = 12
export const ROW_HEIGHT = 20
export const GRID_MARGIN: [number, number] = [14, 10]
/** Height (rows) a collapsed card occupies — just its header. */
export const COLLAPSED_H = 2

/** One widget's grid placement (units, not pixels — matches RGL LayoutItem). */
export interface GridItem {
  i: DashboardItemId
  x: number
  y: number
  w: number
  h: number
  minW?: number
  minH?: number
}

export interface DashboardLayout {
  id: string
  name: string
  /** Grid placement for every section (hidden ones keep a position for when shown). */
  grid: GridItem[]
  hidden: DashboardItemId[]
  collapsed: DashboardItemId[]
  builtin?: boolean
}

export interface DashboardPrefs {
  layouts: DashboardLayout[]
  activeLayoutId: string
  /** Where "Suggested links" comes from — see core/graph/suggestedLinks. */
  suggestSource: SuggestionSource
}

export const DEFAULT_LAYOUT_ID = 'default'
export const DEFAULT_SUGGEST_SOURCE: SuggestionSource = 'tags'

/** Sensible default heights (grid rows) per widget. */
const DEFAULT_H: Record<SectionId, number> = {
  quickActions: 9,
  dailySummary: 4,
  continueLearning: 8,
  favourites: 8,
  insights: 7,
  graphSnapshot: 12,
  projects: 7,
  recentImports: 9,
  activityHeatmap: 8,
  backgroundTasks: 4,
}
const MIN_H: Partial<Record<SectionId, number>> = {
  quickActions: 6,
  favourites: 6,
  insights: 6,
  activityHeatmap: 6,
  recentImports: 6,
  graphSnapshot: 9,
}

/** Lay all sections out in two half-width columns, packed shortest-column-first. */
export function defaultGrid(sections: SectionId[] = ALL_SECTIONS): GridItem[] {
  const colH = [0, 0]
  const half = GRID_COLS / 2
  return sections.map((id) => {
    const h = DEFAULT_H[id] ?? 5
    const col = colH[0] <= colH[1] ? 0 : 1
    const item: GridItem = { i: id, x: col * half, y: colH[col], w: half, h, minW: 3, minH: MIN_H[id] ?? 3 }
    colH[col] += h
    return item
  })
}

const DEFAULT_SHOWN: SectionId[] = ['continueLearning', 'favourites', 'insights', 'recentImports', 'backgroundTasks']

/** Calm default: Continue reading full-width on top, the rest packed in two columns below. */
export function makeDefaultLayout(): DashboardLayout {
  const [first, ...rest] = DEFAULT_SHOWN
  const top: GridItem = { i: first, x: 0, y: 0, w: GRID_COLS, h: DEFAULT_H[first], minW: 3, minH: 3 }
  const packed = defaultGrid(rest).map((g) => ({ ...g, y: g.y + top.h }))
  const hiddenIds = ALL_SECTIONS.filter((id) => !DEFAULT_SHOWN.includes(id))
  // Hidden sections keep a position (below the visible ones) for when they're shown.
  const hiddenGrid = defaultGrid(hiddenIds).map((g) => ({ ...g, y: g.y + 100 }))
  return { id: DEFAULT_LAYOUT_ID, name: 'Default', grid: [top, ...packed, ...hiddenGrid], hidden: hiddenIds, collapsed: [], builtin: true }
}

/** A built-in preset layout that shows only `show` (the rest hidden). */
function preset(id: string, name: string, show: SectionId[]): DashboardLayout {
  const shown = new Set(show)
  return {
    id,
    name,
    builtin: true,
    grid: defaultGrid(),
    hidden: ALL_SECTIONS.filter((s) => !shown.has(s)),
    collapsed: [],
  }
}

/** Built-in layouts for the switcher — different workflows surface different widgets. */
export const PRESET_LAYOUTS: DashboardLayout[] = [
  makeDefaultLayout(),
  preset('student', 'Student', ['quickActions', 'dailySummary', 'continueLearning', 'favourites', 'insights', 'activityHeatmap']),
  preset('research', 'Research', ['quickActions', 'graphSnapshot', 'insights', 'projects', 'recentImports', 'continueLearning']),
  preset('writing', 'Writing', ['quickActions', 'continueLearning', 'favourites', 'dailySummary', 'recentImports']),
  preset('minimal', 'Minimal', ['quickActions', 'dailySummary', 'continueLearning']),
]
