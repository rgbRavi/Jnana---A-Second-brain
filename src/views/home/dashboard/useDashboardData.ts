// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Aggregates every data source the dashboard needs into memoized, derived
// metrics, so each widget stays presentational. Frontend-only: reuses existing
// core fns + the v7 backend additions (recent media, reading progress).

import { noteDisplayTitle } from '../../../lib/noteTypes'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNotesContext } from '../../../context/NotesContext'
import { useTranscription } from '../../../context/TranscriptionContext'
import { getAllLinks, getFavouriteNoteIds, listNoteProgress } from '../../../core/notes'
import { recentMedia } from '../../../core/media'
import { listProjects, listProjectKnowledge } from '../../../core/aiWorkspace'
import { getIndexStats, getIndexTimes, hasEmbeddableText, staleNotes } from '../../../core/ai'
import { getLastOpened } from '../../../hooks/useSaveLastOpened'
import { useActiveVaultId } from '../../../hooks/useVaults'
import { useScopedNoteIds } from '../../../hooks/useScopedNoteIds'
import { inScope } from '../../../lib/scopeNotes'
import { logEvent } from '../../../lib/logger'
import { eventBus } from '../../../lib/eventBus'
import { useSuggestedPairs } from '../../../lib/suggestedLinks'
import { useDashboardPrefs } from './useDashboardPrefs'
import { DEFAULT_VAULT_ID, type AiProject, type IndexTime, type Note, type RecentMedia } from '../../../types'

const PALETTE = [
  '#7c6af7', '#3fb950', '#e3b341', '#3ba7f7', '#f778ba', '#a371f7',
  '#56d4bc', '#ff8c42', '#d29922', '#6cb6ff', '#e5484d', '#8bd450',
]
/** Stable color from an id (for projects without an explicit color). */
export function colorFromId(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return PALETTE[h % PALETTE.length]
}

const HUB_DEGREE = 4
const SNAPSHOT_NODE_CAP = 120
const ACTIVITY_DAYS = 182 // ~26 weeks
const DAY = 86_400_000

export interface ContinueItem {
  note: Note
  lastOpenedAt: number
  linkedCount: number
  readingTimeMin: number
  progress: number
}
export interface ProjectSummary {
  project: AiProject
  noteCount: number
  color: string
}
export interface TaskItem {
  id: string
  label: string
  sublabel?: string
  status: 'running' | 'done' | 'error'
}
export interface ActivityDay {
  ts: number
  created: number
  edited: number
  level: number // 0..4 intensity
}
export interface SnapshotNode {
  id: string
  title: string
  val: number
  color: string
}

export interface DashboardData {
  loading: boolean
  notes: Note[]
  totals: {
    notes: number
    connections: number
    projects: number
    indexedPct: number
    /** Notes with text to embed — the denominator behind indexedPct. */
    embeddable: number
    /** Notes that actually have vectors stored. */
    indexedNotes: number
  }
  orphanCount: number
  untaggedCount: number
  staleCount: number
  /** The notes behind staleCount — never indexed, or edited since. */
  staleNotes: Note[]
  suggestedConnections: number
  clusters: { count: number; largest: number }
  continueLearning: ContinueItem[]
  favourites: Note[]
  projects: ProjectSummary[]
  recentImports: RecentMedia[]
  tasks: TaskItem[]
  activity: ActivityDay[]
  streak: number
  graph: { nodes: SnapshotNode[]; links: { source: string; target: string }[] }
  /** Plain names of the loads that failed and fell back to empty ([] when all loaded). */
  failedParts: string[]
  refresh: () => Promise<void>
}

function startOfDay(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function useDashboardData(): DashboardData {
  const { notes: allNotes, loading: notesLoading } = useNotesContext()
  const { jobs } = useTranscription()

  // The dashboard is scoped to the active vault (Obsidian-style): all note-derived
  // metrics (counts, orphans, clusters, activity, snapshot graph, favourites) are
  // computed over just this vault's notes, and links are filtered to in-vault ends.
  const activeVaultId = useActiveVaultId()
  const { noteIds, loading: scopeLoading } = useScopedNoteIds()
  const notes = useMemo(
    () => inScope(allNotes.filter((n) => (n.vaultId ?? DEFAULT_VAULT_ID) === activeVaultId), noteIds),
    [allNotes, activeVaultId, noteIds],
  )

  const [rawLinks, setRawLinks] = useState<[string, string][]>([])
  const [allProjects, setProjects] = useState<AiProject[]>([])
  const [projectCounts, setProjectCounts] = useState<Record<string, number>>({})
  const [indexedCount, setIndexedCount] = useState(0)
  // Raw index times; "Need indexing" and the indexed % derive from these over the
  // (possibly workspace-scoped) notes, so they follow the scope without a refresh.
  const [indexTimes, setIndexTimes] = useState<IndexTime[]>([])
  const [progress, setProgress] = useState<Record<string, number>>({})
  const [imports, setImports] = useState<RecentMedia[]>([])
  const [favIds, setFavIds] = useState<string[]>([])
  const [loaded, setLoaded] = useState(false)
  const [failedParts, setFailedParts] = useState<string[]>([])

  const refresh = useCallback(async () => {
    try {
      const failed: string[] = []
      const soft = <T,>(part: string, fallback: T) => () => {
        failed.push(part)
        return fallback
      }
      const [allLinks, projs, stats, times, prog, media, favs] = await Promise.all([
        getAllLinks(),
        listProjects(),
        getIndexStats(activeVaultId).catch(soft('AI index status', { chunkCount: 0, indexedNoteCount: 0 })),
        getIndexTimes().catch(soft('AI index status', [])),
        listNoteProgress().catch(soft('reading progress', [])),
        recentMedia(12, activeVaultId).catch(soft('recent imports', [])),
        getFavouriteNoteIds().catch(soft('favourites', [])),
      ])
      const parts = [...new Set(failed)]
      setFailedParts(parts)
      if (parts.length) logEvent('warn', 'dashboard', 'Some dashboard data failed to load', { data: { parts } })
      setRawLinks(allLinks)
      setProjects(projs)
      setIndexedCount(stats.indexedNoteCount)
      setIndexTimes(times)
      setProgress(Object.fromEntries(prog.map((p) => [p.noteId, p.progress])))
      setImports(media)
      setFavIds(favs)
      // Per-project note counts (projects are few; N small calls).
      const counts: Record<string, number> = {}
      await Promise.all(
        projs.map(async (p) => {
          try {
            const k = await listProjectKnowledge(p.id)
            counts[p.id] = k.filter((i) => i.kind === 'note').length
          } catch {
            counts[p.id] = 0
          }
        }),
      )
      setProjectCounts(counts)
    } catch (e) {
      setFailedParts(['links and projects'])
      logEvent('warn', 'dashboard', 'Dashboard data refresh failed', { error: e })
    } finally {
      setLoaded(true)
    }
  }, [activeVaultId])

  useEffect(() => {
    void refresh()
    let t: number | undefined
    const debounced = () => {
      window.clearTimeout(t)
      t = window.setTimeout(() => void refresh(), 400)
    }
    const events = ['note:saved', 'note:deleted', 'link:created', 'link:removed']
    events.forEach((e) => eventBus.on(e, debounced))
    return () => {
      window.clearTimeout(t)
      events.forEach((e) => eventBus.off(e, debounced))
    }
  }, [refresh])

  // Links are global; keep only those with both ends in this vault. Hoisted out
  // of the metrics memo because the suggestion engine needs them too.
  const links = useMemo(() => {
    const vaultNoteIds = new Set(notes.map((n) => n.id))
    return rawLinks.filter(([a, b]) => vaultNoteIds.has(a) && vaultNoteIds.has(b))
  }, [notes, rawLinks])

  // Pairs of notes that look related but aren't linked — shared with the graph
  // overlay through lib/suggestedLinks, so both show the same set.
  const { suggestSource } = useDashboardPrefs()
  const suggested = useSuggestedPairs(notes, links, suggestSource)

  // ── Derived metrics (memoized over notes + fetched state) ──
  const data = useMemo<Omit<DashboardData, 'refresh' | 'suggestedConnections' | 'failedParts'>>(() => {
    // Projects are per-vault too (v15) — scope them alongside notes.
    const projects = allProjects.filter((p) => (p.vaultId ?? DEFAULT_VAULT_ID) === activeVaultId)

    const degree = new Map<string, number>()
    for (const [from, to] of links) {
      degree.set(from, (degree.get(from) ?? 0) + 1)
      degree.set(to, (degree.get(to) ?? 0) + 1)
    }

    const embeddable = notes.filter(hasEmbeddableText).length
    // The index count is vault-wide; while scoped, count only the workspace's indexed notes.
    const indexedIds = new Set(indexTimes.map((t) => t.noteId))
    const indexedHere = noteIds ? notes.filter((n) => indexedIds.has(n.id)).length : indexedCount
    // The list, not just its length: the "Need indexing" tile indexes exactly these.
    const stale = indexedCount > 0 ? staleNotes(notes, indexTimes) : []

    const orphanCount = notes.filter((n) => !degree.get(n.id)).length
    // Untagged = no tags at all, so this matches the Notes view's `untagged`
    // status filter the tile navigates to (auto-tags count as tags there).
    const untaggedCount = notes.filter((n) => n.tags.length === 0).length

    // Connected components (union-find) → cluster count + largest.
    const parent = new Map<string, string>()
    const find = (x: string): string => {
      let r = x
      while (parent.get(r) !== r && parent.get(r) !== undefined) r = parent.get(r)!
      return r
    }
    for (const n of notes) parent.set(n.id, n.id)
    for (const [from, to] of links) {
      if (!parent.has(from) || !parent.has(to)) continue
      const a = find(from)
      const b = find(to)
      if (a !== b) parent.set(a, b)
    }
    const sizes = new Map<string, number>()
    for (const n of notes) {
      const r = find(n.id)
      sizes.set(r, (sizes.get(r) ?? 0) + 1)
    }
    let clusterCount = 0
    let largest = 0
    for (const s of sizes.values()) {
      if (s >= 2) clusterCount++
      if (s > largest) largest = s
    }

    // Continue learning (from last-opened, with timestamps).
    const byId = new Map(notes.map((n) => [n.id, n]))
    const continueLearning: ContinueItem[] = getLastOpened()
      .map(({ id, at }) => {
        const note = byId.get(id)
        if (!note) return null
        const words = note.content.trim() ? note.content.trim().split(/\s+/).length : 0
        return {
          note,
          lastOpenedAt: at,
          linkedCount: degree.get(id) ?? 0,
          readingTimeMin: Math.max(1, Math.round(words / 200)),
          progress: progress[id] ?? 0,
        }
      })
      .filter((x): x is ContinueItem => x !== null)

    const favourites = favIds.map((id) => byId.get(id)).filter((n): n is Note => !!n)

    // Projects with note counts + color.
    const projectSummaries: ProjectSummary[] = projects.map((p) => ({
      project: p,
      noteCount: projectCounts[p.id] ?? 0,
      color: p.color || colorFromId(p.id),
    }))

    // Activity heatmap buckets (created + last-edited per day).
    const today = startOfDay(Date.now())
    const start = today - (ACTIVITY_DAYS - 1) * DAY
    const created = new Map<number, number>()
    const edited = new Map<number, number>()
    for (const n of notes) {
      const c = startOfDay(n.createdAt)
      if (c >= start) created.set(c, (created.get(c) ?? 0) + 1)
      const u = startOfDay(n.updatedAt)
      if (u >= start && u !== c) edited.set(u, (edited.get(u) ?? 0) + 1)
    }
    const activity: ActivityDay[] = []
    for (let ts = start; ts <= today; ts += DAY) {
      const c = created.get(ts) ?? 0
      const e = edited.get(ts) ?? 0
      const total = c + e
      const level = total === 0 ? 0 : total === 1 ? 1 : total <= 3 ? 2 : total <= 6 ? 3 : 4
      activity.push({ ts, created: c, edited: e, level })
    }
    // Streak: consecutive days ending today with any activity.
    let streak = 0
    for (let i = activity.length - 1; i >= 0; i--) {
      if (activity[i].created + activity[i].edited > 0) streak++
      else break
    }

    // Graph snapshot: cap to the highest-degree nodes + their internal edges.
    const ranked = [...notes].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0))
    const picked = ranked.slice(0, SNAPSHOT_NODE_CAP)
    const pickedIds = new Set(picked.map((n) => n.id))
    const snapNodes: SnapshotNode[] = picked.map((n) => {
      const d = degree.get(n.id) ?? 0
      const color = d === 0 ? '#e3b341' : d >= HUB_DEGREE ? '#7c6af7' : '#55535f'
      return { id: n.id, title: noteDisplayTitle(n), val: 1 + Math.min(d, 8), color }
    })
    const snapLinks = links
      .filter(([f, t]) => pickedIds.has(f) && pickedIds.has(t))
      .map(([source, target]) => ({ source, target }))

    const tasks: TaskItem[] = jobs.map((j) => ({
      id: j.id,
      label: j.status === 'running' ? 'Transcribing' : j.status === 'done' ? 'Transcribed' : 'Transcription failed',
      sublabel: j.noteTitle || j.filename,
      status: j.status,
    }))

    return {
      loading: notesLoading || scopeLoading || !loaded,
      notes,
      totals: {
        notes: notes.length,
        connections: links.length,
        projects: projects.length,
        // Denominator is notes that CAN be embedded: an empty or media-only
        // note never gets a vector, so counting it would cap the bar below 100%
        // even with nothing left to index. Clamped because a PDF-only note can
        // be indexed off its attachment text while failing this test.
        indexedPct: embeddable > 0 ? Math.min(100, Math.round((indexedHere / embeddable) * 100)) : 100,
        embeddable,
        indexedNotes: Math.min(indexedHere, embeddable),
      },
      orphanCount,
      untaggedCount,
      staleCount: stale.length,
      staleNotes: stale,
      clusters: { count: clusterCount, largest },
      continueLearning,
      favourites,
      projects: projectSummaries,
      recentImports: imports,
      tasks,
      activity,
      streak,
      graph: { nodes: snapNodes, links: snapLinks },
    }
  }, [notes, links, allProjects, activeVaultId, projectCounts, indexedCount, indexTimes, noteIds, progress, imports, favIds, jobs, notesLoading, scopeLoading, loaded])

  return { ...data, failedParts, suggestedConnections: suggested.pairs.length, refresh }
}
