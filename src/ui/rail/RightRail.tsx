// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The app-global right toolbar rail — a second sidebar on the far right of the
// flex appShell (so opening it shrinks `main`: composer + list, no width math).
// It's an extensible dock: panels come from the rightRailPanels registry (the
// Table tools are the first built-in; plugins/core can add more). A thin icon
// strip shows one icon per *available* panel; clicking one opens its body to the
// strip's left. When no panel is available the rail renders nothing (zero width →
// composer full). Mirrors the FileExplorer second-sidebar + persisted-store pattern.

import { glassFloat } from '../../lib/glass/glass'
import { useCallback, useEffect, useState, useSyncExternalStore, type ComponentType } from 'react'
import { Bot, ChevronsRight, Link2, PanelRightClose, Plug, SlidersHorizontal, Sparkles, Table } from 'lucide-react'
import {
  getRailPanelsVersion,
  listRailPanels,
  registerRailPanel,
  subscribeRailPanels,
  type RailPanel,
} from '../../lib/rightRailPanels'
import {
  getContributionsVersion,
  listBlockPanels,
  subscribeContributions,
} from '../../lib/pluginContributions'
import { blockPanelComponent } from '../plugins/BlockPanel'
import { useActiveTable } from '../../lib/activeTable'
import { useActiveFocus } from '../../lib/activeFocus'
import { TableToolPanel } from './TableToolPanel'
import { FocusedScopePanel } from './FocusedScopePanel'
import { NoteToolsPanel } from './NoteToolsPanel'
import { LinksPanel } from './LinksPanel'
import { AgentsPanel } from './AgentsPanel'
import { eventBus } from '../../lib/eventBus'
import { useActiveNote } from '../../lib/activeNote'
import { dismissToast, toast } from '../../lib/toast'
import styles from './RightRail.module.css'

// ── Which panel is open (persisted module store; '' = collapsed to icon strip) ──
const OPEN_KEY = 'jnana.rightrail.open.v1'
let openId = (() => {
  try {
    return localStorage.getItem(OPEN_KEY) ?? ''
  } catch {
    return ''
  }
})()
const openListeners = new Set<() => void>()
function setOpenPanel(id: string): void {
  openId = id
  try {
    localStorage.setItem(OPEN_KEY, id)
  } catch {
    /* storage unavailable */
  }
  openListeners.forEach((l) => l())
}
function useOpenPanel(): string {
  return useSyncExternalStore(
    (l) => {
      openListeners.add(l)
      return () => openListeners.delete(l)
    },
    () => openId,
    () => openId,
  )
}

/** Force a rail panel open by id (e.g. the composer opening the Focused scope panel). */
export function openRailPanel(id: string): void {
  setOpenPanel(id)
  // Opening a panel by name has to win over a hidden rail, or the caller's
  // request silently does nothing.
  setRailHidden(false)
}

// ── Whether the rail exists at all (persisted) ──
//
// Collapsing the body leaves the icon strip, which is right for the built-in
// panels: they come and go with what you're doing (a focused table, an open
// note), so the strip is only there when something is on it. A plugin panel has
// no such condition — it is available always — so without this the strip became
// permanent chrome the moment a plugin registered one, with no way out.
const HIDDEN_KEY = 'jnana.rightrail.hidden.v1'
let railHidden = (() => {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1'
  } catch {
    return false
  }
})()
const hiddenListeners = new Set<() => void>()

/** Hide or restore the whole rail. Exported so the command palette can undo it —
 *  a control that hides itself must leave a way back. */
export function setRailHidden(hidden: boolean): void {
  if (hidden === railHidden) return
  railHidden = hidden
  try {
    localStorage.setItem(HIDDEN_KEY, hidden ? '1' : '0')
  } catch {
    /* storage unavailable */
  }
  hiddenListeners.forEach((l) => l())
}

export function toggleRailHidden(): void {
  setRailHidden(!railHidden)
}

export function isRailHidden(): boolean {
  return railHidden
}

export function getOpenRailPanel(): string {
  return openId
}

/** Id of the open rail panel ('' = collapsed). */
export const useOpenRailPanel = useOpenPanel

/** False while the whole rail is hidden. */
export function useRailVisible(): boolean {
  return !useRailHidden()
}

function useRailHidden(): boolean {
  return useSyncExternalStore(
    (l) => {
      hiddenListeners.add(l)
      return () => hiddenListeners.delete(l)
    },
    () => railHidden,
    () => railHidden,
  )
}

// ── Panel width (persisted; drag the left edge to resize) ──
const WIDTH_KEY = 'jnana.rightrail.width.v1'
const MIN_W = 240
const MAX_W = 620
const STRIP_PX = 44 // the icon strip's width (2.75rem), fixed at the far right
let railWidth = (() => {
  try {
    const v = Number(localStorage.getItem(WIDTH_KEY))
    return v >= MIN_W && v <= MAX_W ? v : 300
  } catch {
    return 300
  }
})()
const widthListeners = new Set<() => void>()
function setRailWidth(w: number): void {
  const clamped = Math.max(MIN_W, Math.min(MAX_W, Math.round(w)))
  if (clamped === railWidth) return
  railWidth = clamped
  try {
    localStorage.setItem(WIDTH_KEY, String(clamped))
  } catch {
    /* storage unavailable */
  }
  widthListeners.forEach((l) => l())
}
function useRailWidth(): number {
  return useSyncExternalStore(
    (l) => {
      widthListeners.add(l)
      return () => widthListeners.delete(l)
    },
    () => railWidth,
    () => railWidth,
  )
}

function useRailPanels(): RailPanel[] {
  useSyncExternalStore(subscribeRailPanels, getRailPanelsVersion, getRailPanelsVersion)
  // Block panels aren't in the rail registry: they're plugin *data*, re-declared
  // whenever the plugin updates them, so they're adapted here rather than
  // registered and unregistered on every change.
  useSyncExternalStore(subscribeContributions, getContributionsVersion, getContributionsVersion)
  const blockPanels: RailPanel[] = listBlockPanels().map((p) => ({
    id: p.id,
    title: p.title,
    icon: Plug,
    order: 200,
    Component: blockPanelComponent(p.id),
  }))
  return [...listRailPanels(), ...blockPanels].sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
}

// One invisible probe per registered panel calls that panel's availability hook
// exactly once (stable hook count) and lifts the boolean up — so the rail can
// decide whether to render at all without calling hooks in a dynamic loop.
function RailProbe({ panel, onChange }: { panel: RailPanel; onChange: (id: string, avail: boolean) => void }) {
  const avail = panel.useAvailable?.() ?? true
  useEffect(() => {
    onChange(panel.id, avail)
  }, [avail, panel.id, onChange])
  useEffect(() => () => onChange(panel.id, false), [panel.id, onChange])
  return null
}

export function RightRail() {
  const panels = useRailPanels()
  const openPanelId = useOpenPanel()
  const width = useRailWidth()
  const hidden = useRailHidden()
  const [avail, setAvail] = useState<Record<string, boolean>>({})

  // Pointer-drag the left edge to resize (the rail is pinned to the right, so
  // width = distance from the pointer to the icon strip's left edge).
  const onGripDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const onMove = (ev: PointerEvent) => setRailWidth(window.innerWidth - STRIP_PX - ev.clientX)
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.cursor = ''
    }
    document.body.style.cursor = 'col-resize'
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }, [])
  const reportAvail = useCallback(
    (id: string, a: boolean) => setAvail((prev) => (prev[id] === a ? prev : { ...prev, [id]: a })),
    [],
  )

  const probes = panels.map((p) => <RailProbe key={p.id} panel={p} onChange={reportAvail} />)
  const available = panels.filter((p) => avail[p.id])
  // Probes keep running while hidden: they're what tells the rail whether there
  // would be anything to show when it comes back.
  if (hidden || available.length === 0) return <>{probes}</>

  const open = available.find((p) => p.id === openPanelId) ?? null
  // Point at the way back that exists here: Tags & tools lives only on an open
  // note; everywhere else the Agents button in the AI message box (or the palette) reopens it.
  const backVia = avail['note-tools']
    ? { label: 'Tags & tools', message: 'bring it back from the Tags & tools button.', title: 'the Tags & tools button', panel: 'note-tools' }
    : { label: 'Agents', message: 'the Agents button in the AI message box brings it back.', title: 'the Agents button in the AI message box', panel: 'agent-runs' }
  const Body: ComponentType | null = open ? open.Component : null

  return (
    <>
      {probes}
      <div className={styles.rail} data-rail="" data-anchor="rail">
        {open && Body && (
          <div ref={glassFloat} className={styles.body} style={{ width }}>
            <div className={styles.resizeGrip} onPointerDown={onGripDown} title="Drag to resize" role="separator" aria-orientation="vertical" />
            <div className={styles.bodyHeader}>
              <span className={styles.bodyTitle}>{open.title}</span>
              <button className={styles.bodyClose} title="Collapse panel" aria-label="Collapse panel" onClick={() => setOpenPanel('')}>
                <PanelRightClose size={16} />
              </button>
            </div>
            <div className={styles.bodyScroll}>
              <Body />
            </div>
          </div>
        )}
        <div ref={glassFloat} className={styles.strip}>
          <button
            className={styles.iconBtn}
            title={`Hide the right rail (${backVia.title} brings it back)`}
            aria-label="Hide the right rail"
            onClick={() => {
              setRailHidden(true)
              // Hiding removes the only control that was on screen, so say where
              // it went — and make the button's name a link that does the same.
              const id = toast(`Right rail hidden — ${backVia.message}`, {
                action: {
                  label: backVia.label,
                  onClick: () => {
                    openRailPanel(backVia.panel)
                    dismissToast(id)
                  },
                },
              })
            }}
          >
            <ChevronsRight size={16} />
          </button>
          <span className={styles.stripDivider} aria-hidden="true" />
          {available.map((p) => (
            <button
              key={p.id}
              className={p.id === openPanelId ? `${styles.iconBtn} ${styles.iconBtnActive}` : styles.iconBtn}
              title={p.title}
              aria-label={p.title}
              aria-pressed={p.id === openPanelId}
              onClick={() => setOpenPanel(openPanelId === p.id ? '' : p.id)}
            >
              {p.id === 'note-links' ? (
                // Motion target for "your new link is in Links" (link thread). A
                // flex box, so the anchor has a real box and can be transformed.
                <span data-anchor="rail.links" style={{ display: 'flex' }}>
                  <p.icon size={18} />
                </span>
              ) : (
                <p.icon size={18} />
              )}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

/** Register the built-in rail panels. Called once at boot from main.tsx (next to
 *  registerBuiltinPlugins). Kept here so the lib registry stays UI-free. */
let railOpenWired = false
export function registerBuiltinRailPanels(): void {
  if (!railOpenWired) {
    railOpenWired = true
    eventBus.on('rail:open', ({ id }: { id: string }) => openRailPanel(id))
  }
  registerRailPanel({ id: 'agent-runs', title: 'Agents', icon: Bot, order: 40, Component: AgentsPanel })
  registerRailPanel({
    id: 'table-tools',
    title: 'Table tools',
    icon: Table,
    order: 10,
    useAvailable: () => useActiveTable().present,
    Component: TableToolPanel,
  })
  registerRailPanel({
    id: 'note-tools',
    title: 'Note tools',
    icon: SlidersHorizontal,
    order: 20,
    useAvailable: () => useActiveNote() !== null,
    Component: NoteToolsPanel,
  })
  registerRailPanel({
    id: 'note-links',
    title: 'Links',
    icon: Link2,
    order: 25,
    useAvailable: () => useActiveNote() !== null,
    Component: LinksPanel,
  })
  registerRailPanel({
    id: 'focused-scope',
    title: 'Focused scope',
    icon: Sparkles,
    order: 5,
    useAvailable: () => useActiveFocus(),
    Component: FocusedScopePanel,
  })
}
