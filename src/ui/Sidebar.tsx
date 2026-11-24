// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useEscapeKey } from "../hooks/useEscapeKey"
import { NavLink, useNavigate, useLocation } from "react-router-dom"
import { useTranscription } from "../context/TranscriptionContext"
import { useSidebarPrefs, toggleSidebarCollapsed, setSidebarPrefs } from "../hooks/useSidebarPrefs"
import { useHoverReveal } from "../hooks/useHoverReveal"
import { useWorkspaces } from "../hooks/useWorkspaces"
import { usePluginActions } from "../hooks/usePluginActions"
import { runPluginAction } from "../lib/pluginActions"
import { useActiveWorkspace, closeWorkspace } from "../hooks/useActiveWorkspace"
import { openComposer } from "./editor/NoteCreator"
import { ContextMenu } from "./ContextMenu"
import { openCommandPalette, PALETTE_SHORTCUT } from "./CommandPalette"
import { useWorkingLayout, useNotesSubView, setNotesSubView } from "../views/notes/working/useWorkingLayout"
import { allOpenNoteIds } from "../views/notes/working/layout"
import { workspaceColor } from "../core/workspaces"
import { Home, PenLine, PanelsTopLeft, Library, Search, Network, Sparkles, Settings, FolderTree, ChevronDown, Folder, PanelLeftClose, PanelLeftDashed, PanelLeftOpen, X, ChevronUp, Check, AlertTriangle, Hourglass, Trash2 } from "lucide-react"
import SidebarStyles from "./Sidebar.module.css"
import { WorkspaceSwitcher } from "./WorkspaceSwitcher"

const ICONS = {
  home: <Home size={18} strokeWidth={1.8} />,
  quickNote: <PenLine size={18} strokeWidth={1.8} />,
  notes: <Library size={18} strokeWidth={1.8} />,
  search: <Search size={18} strokeWidth={1.8} />,
  graph: <Network size={18} strokeWidth={1.8} />,
  ai: <Sparkles size={18} strokeWidth={1.8} />,
  settings: <Settings size={18} strokeWidth={1.8} />,
  workspaces: <FolderTree size={18} strokeWidth={1.8} />,
  trash: <Trash2 size={18} strokeWidth={1.8} />,
  chevron: <ChevronDown size={14} strokeWidth={2} />,
}

const itemClass =
  (isActive: boolean) => `${SidebarStyles.sidebarNavItem}${isActive ? " " + SidebarStyles.active : ""}`

export function Sidebar() {
  const { jobs } = useTranscription()
  const prefs = useSidebarPrefs()
  const autoHide = prefs.autoHide
  const sidebarActions = usePluginActions("sidebar")
  // Open workspaces are scoped to the active vault, like every other workspace
  // list: switching vaults hides the other vault's open workspaces (their ids
  // stay in the open list, so they come back when you switch back).
  // `workspaces` already excludes archived ones.
  const { workspaces } = useWorkspaces()
  const { openWorkspaceIds } = useActiveWorkspace()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const subView = useNotesSubView()
  const layout = useWorkingLayout()
  const openCount = allOpenNoteIds(layout).length
  const [trayOpen, setTrayOpen] = useState(false)
  const { notesExpanded, wsExpanded } = prefs
  const [wsMenu, setWsMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const trayRef = useRef<HTMLDivElement>(null)
  const [trayPos, setTrayPos] = useState({ left: 0, bottom: 0, minWidth: 240 })
  const reveal = useHoverReveal(!!wsMenu || trayOpen)
  // Auto-hide rests as the icon-only rail and expands on hover; it overrides the collapse pref.
  const collapsed = autoHide ? !reveal.show : prefs.collapsed
  const runningCount = jobs.filter((j) => j.status === "running").length
  const errorCount = jobs.filter((j) => j.status === "error").length
  const doneCount = jobs.filter((j) => j.status === "done").length
  const transcribeLabel = runningCount > 0 ? `Transcribing (${runningCount})` : errorCount > 0 ? `${errorCount} failed` : doneCount > 0 ? `${doneCount} done` : "Transcriptions"

  useEscapeKey(() => setTrayOpen(false))
  useEffect(() => { if (jobs.length === 0) setTrayOpen(false) }, [jobs.length])
  // Tray is portalled to <body> (the 60px rail is too narrow): anchor to the toggle, open beside the rail when collapsed.
  useLayoutEffect(() => {
    if (!trayOpen) return
    const r = toggleRef.current?.getBoundingClientRect()
    if (!r) return
    const minWidth = collapsed ? 260 : r.width
    const left = collapsed ? r.right + 8 : r.left
    setTrayPos({ left: Math.max(8, Math.min(left, window.innerWidth - minWidth - 8)), bottom: Math.max(8, window.innerHeight - (collapsed ? r.bottom : r.top + 4)), minWidth })
  }, [trayOpen, collapsed, jobs.length])
  useEffect(() => {
    if (!trayOpen) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!trayRef.current?.contains(t) && !toggleRef.current?.contains(t)) setTrayOpen(false)
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [trayOpen])
  const openWorkspaces = workspaces.filter((w) => openWorkspaceIds.includes(w.id))
  const hasSubWorkspaces = openWorkspaces.length > 0

  // One-click capture: land on Notes and open the (app-level) composer expanded.
  const handleQuickNote = () => {
    navigate("/notes")
    openComposer()
  }

  // Dismiss an open workspace from the sidebar — and if it's the one being
  // viewed, leave its page for the all-workspaces view.
  const handleCloseWorkspace = (id: string) => {
    closeWorkspace(id)
    if (pathname === `/workspaces/${id}`) navigate("/workspaces")
  }

  const sidebar = (
    <aside data-anchor="sidebar" className={`${SidebarStyles.sidebar}${collapsed ? " " + SidebarStyles.collapsed : ""}`}>
      <div className={SidebarStyles.sidebarLogo}>
        <div className={SidebarStyles.logoRow}>
          <span className={SidebarStyles.logoBrand}>
            <span className={SidebarStyles.logoMark} aria-hidden="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9.5 4.5A2.5 2.5 0 0 0 7 7a2.5 2.5 0 0 0-1.5 2.3c0 .6.2 1.1.6 1.5A2.5 2.5 0 0 0 6 13c0 1 .6 1.9 1.5 2.3A2 2 0 0 0 9.5 18 2 2 0 0 0 12 16V6a2 2 0 0 0-2.5-1.5Z" />
                <path d="M14.5 4.5A2.5 2.5 0 0 1 17 7a2.5 2.5 0 0 1 1.5 2.3c0 .6-.2 1.1-.6 1.5A2.5 2.5 0 0 1 18 13c0 1-.6 1.9-1.5 2.3A2 2 0 0 1 14.5 18 2 2 0 0 1 12 16" />
              </svg>
            </span>
            <span className={SidebarStyles.wordmark}>
              <span className={SidebarStyles.wordmarkTitle}>Jnana</span>
              <span className={SidebarStyles.tagline}>Second Brain</span>
            </span>
          </span>
          <span className={SidebarStyles.headerBtns}>
            <button
              type="button"
              className={SidebarStyles.collapseToggle}
              onClick={() => setSidebarPrefs({ autoHide: !autoHide })}
              title={autoHide ? "Auto-hide is on — click to keep the sidebar open" : "Auto-hide sidebar (icons only until you hover it)"}
              aria-label="Auto-hide sidebar"
              aria-pressed={autoHide}
            >
              <PanelLeftDashed size={14} />
            </button>
            {!autoHide && (
              <button
                type="button"
                className={SidebarStyles.collapseToggle}
                onClick={toggleSidebarCollapsed}
                title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              >
                {collapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
              </button>
            )}
          </span>
        </div>
      </div>

      <nav className={SidebarStyles.sidebarNav} aria-label="Main">
        <WorkspaceSwitcher collapsed={collapsed} />
        <NavLink to="/" end className={({ isActive }) => itemClass(isActive)} title={collapsed ? "Home" : undefined}>
          <span className={SidebarStyles.navIcon}>{ICONS.home}</span>
          <span className={SidebarStyles.label}>Home</span>
        </NavLink>

        <button
          type="button"
          className={`${SidebarStyles.sidebarNavItem} ${SidebarStyles.quickNoteItem}`}
          onClick={handleQuickNote}
          title={collapsed ? "Quick Note" : undefined}
        >
          <span className={SidebarStyles.navIcon}>{ICONS.quickNote}</span>
          <span className={SidebarStyles.label}>Quick Note</span>
        </button>

        <div className={SidebarStyles.wsNavRow}>
          <NavLink
            to="/notes"
            data-anchor="sidebar.notes"
            className={() => itemClass(pathname === "/notes" && subView === "gallery")}
            onClick={() => setNotesSubView("gallery")}
            title={collapsed ? "Notes" : undefined}
          >
            <span className={SidebarStyles.navIcon}>{ICONS.notes}</span>
            <span className={SidebarStyles.label}>Notes</span>
          </NavLink>
          {openCount > 0 && !collapsed && (
            <button
              type="button"
              className={`${SidebarStyles.wsDisclosure} ${notesExpanded ? "" : SidebarStyles.wsDisclosureCollapsed}`}
              onClick={() => setSidebarPrefs({ notesExpanded: !notesExpanded })}
              aria-label={notesExpanded ? "Collapse notes" : "Expand notes"}
              aria-expanded={notesExpanded}
            >
              {ICONS.chevron}
            </button>
          )}
        </div>

        {(openCount === 0 || notesExpanded || collapsed) && (
          <div className={SidebarStyles.wsSub}>
            <NavLink
              to="/notes"
              className={() => `${itemClass(pathname === "/notes" && subView === "working")} ${SidebarStyles.subItem}`}
              onClick={(e) => {
                e.stopPropagation()
                setNotesSubView("working")
              }}
              title={collapsed ? `Working Notes${openCount > 0 ? ` (${openCount} open)` : ""}` : undefined}
            >
              <span className={`${SidebarStyles.navIcon} ${SidebarStyles.navIconBadged}`} aria-hidden="true">
                <PanelsTopLeft size={16} />
                {collapsed && openCount > 0 && <span className={SidebarStyles.railBadge}>{openCount}</span>}
              </span>
              <span className={`${SidebarStyles.label} ${SidebarStyles.workingLabel}`}>
                Working Notes
                {openCount > 0 && (
                  <span className={SidebarStyles.workingBadge}>
                    {openCount}
                  </span>
                )}
              </span>
            </NavLink>
          </div>
        )}

        {/* Workspaces entry carries the single disclosure toggle for its whole
            sub-tree (open workspaces), shown only when there's something to show. */}
        <div className={SidebarStyles.wsNavRow}>
          <NavLink to="/workspaces" className={({ isActive }) => itemClass(isActive)} title={collapsed ? "Workspaces" : undefined}>
            <span className={SidebarStyles.navIcon}>{ICONS.workspaces}</span>
            <span className={SidebarStyles.label}>Workspaces</span>
          </NavLink>
          {hasSubWorkspaces && !collapsed && (
            <button
              type="button"
              className={`${SidebarStyles.wsDisclosure} ${wsExpanded ? "" : SidebarStyles.wsDisclosureCollapsed}`}
              onClick={() => setSidebarPrefs({ wsExpanded: !wsExpanded })}
              aria-label={wsExpanded ? "Collapse workspaces" : "Expand workspaces"}
              aria-expanded={wsExpanded}
            >
              {ICONS.chevron}
            </button>
          )}
        </div>

        {hasSubWorkspaces && (wsExpanded || collapsed) && (
          <div className={SidebarStyles.wsSub}>
            {/* Open workspaces — each has a hover × (and a right-click Close) to
                dismiss it from the sidebar (closeWorkspace). */}
            {openWorkspaces.length > 0 && (
              <>
                {openWorkspaces.map((w) => (
                  <div key={w.id} className={SidebarStyles.openWsRow}>
                    <NavLink
                      to={`/workspaces/${w.id}`}
                      className={({ isActive }) => `${itemClass(isActive)} ${SidebarStyles.subItem} ${SidebarStyles.openWsLink}`}
                      title={collapsed ? w.name : undefined}
                      // Right-click → Close: the only way to dismiss it when the
                      // sidebar is collapsed (no room for the hover ×).
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setWsMenu({ x: e.clientX, y: e.clientY, id: w.id })
                      }}
                    >
                      <span className={SidebarStyles.navIcon} style={{ color: workspaceColor(w) }} aria-hidden="true">{w.icon || <Folder size={16} />}</span>
                      <span className={SidebarStyles.label}>{w.name}</span>
                    </NavLink>
                    <button
                      type="button"
                      className={SidebarStyles.openWsClose}
                      onClick={() => handleCloseWorkspace(w.id)}
                      title={`Close ${w.name}`}
                      aria-label={`Close ${w.name}`}
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        {/* Search is the command palette — no page of its own. */}
        <button
          type="button"
          className={itemClass(false)}
          onClick={openCommandPalette}
          title={`Search (${PALETTE_SHORTCUT})`}
        >
          <span className={SidebarStyles.navIcon}>{ICONS.search}</span>
          <span className={SidebarStyles.label}>Search</span>
        </button>
        <NavLink to="/graph" className={({ isActive }) => itemClass(isActive)} title={collapsed ? "Graph" : undefined}>
          <span className={SidebarStyles.navIcon}>{ICONS.graph}</span>
          <span className={SidebarStyles.label}>Graph</span>
        </NavLink>
        <NavLink to="/ai" className={({ isActive }) => itemClass(isActive)} title={collapsed ? "AI" : undefined}>
          <span className={SidebarStyles.navIcon}>{ICONS.ai}</span>
          <span className={SidebarStyles.label}>AI</span>
        </NavLink>
        {sidebarActions.length > 0 && (
          // Actions run rather than navigate: set them apart from the routes above.
          <div className={SidebarStyles.pluginGroup} role="group" aria-label="Plugins">
            <span className={`${SidebarStyles.label} ${SidebarStyles.groupLabel}`} aria-hidden="true">Plugins</span>
            {sidebarActions.map((a) => (
              <button
                key={`${a.pluginId}:${a.id}`}
                type="button"
                className={itemClass(false)}
                onClick={() => runPluginAction(a, {})}
                title={collapsed ? a.label : `${a.label} — ${a.pluginName}`}
              >
                <span className={SidebarStyles.navIcon} aria-hidden="true">{a.icon}</span>
                <span className={`${SidebarStyles.label} ${SidebarStyles.pluginLabel}`}>{a.label}</span>
              </button>
            ))}
          </div>
        )}
      </nav>

      <div className={SidebarStyles.sidebarBottom}>
        {jobs.length > 0 && (
          <div className={SidebarStyles.transcribeFooter}>
            {trayOpen && createPortal(
              <div ref={trayRef} className={SidebarStyles.transcribeTray} style={trayPos}>
                <div className={SidebarStyles.transcribeTrayHead}>Transcriptions</div>
                {jobs.map((j) => (
                  <div key={j.id} className={SidebarStyles.transcribeItem}>
                    <span className={SidebarStyles.transcribeStatus}>
                      {j.status === "running" ? <Hourglass size={14} /> : j.status === "done" ? <Check size={14} /> : <AlertTriangle size={14} />}
                    </span>
                    <div className={SidebarStyles.transcribeMeta}>
                      <span className={SidebarStyles.transcribeNote}>{j.noteTitle || "Untitled"}</span>
                      <span className={SidebarStyles.transcribeFile}>{j.filename}</span>
                      {j.status === "error" && <span className={SidebarStyles.transcribeErr}>{j.error}</span>}
                    </div>
                  </div>
                ))}
              </div>,
              document.body,
            )}
            <button
              ref={toggleRef}
              type="button"
              className={SidebarStyles.transcribeToggle}
              onClick={() => setTrayOpen((o) => !o)}
              aria-expanded={trayOpen}
              title={collapsed ? transcribeLabel : "Transcription jobs"}
              aria-label={collapsed ? transcribeLabel : undefined}
            >
              {runningCount > 0 ? <span className={SidebarStyles.transcribeDot} />
                : errorCount > 0 ? <AlertTriangle size={14} className={SidebarStyles.transcribeWarn} aria-hidden="true" />
                : <Check size={14} className={SidebarStyles.transcribeOk} aria-hidden="true" />}
              <span className={SidebarStyles.label}>{transcribeLabel}</span>
              {!collapsed && <span className={SidebarStyles.transcribeChevron}>{trayOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</span>}
            </button>
          </div>
        )}

        <NavLink to="/trash" data-anchor="trash" className={({ isActive }) => itemClass(isActive)} title={collapsed ? "Trash" : undefined}>
          <span className={SidebarStyles.navIcon}>{ICONS.trash}</span>
          <span className={SidebarStyles.label}>Trash</span>
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => itemClass(isActive)} title={collapsed ? "Settings" : undefined}>
          <span className={SidebarStyles.navIcon}>{ICONS.settings}</span>
          <span className={SidebarStyles.label}>Settings</span>
        </NavLink>
      </div>

      {wsMenu && (
        <ContextMenu
          x={wsMenu.x}
          y={wsMenu.y}
          items={[{ label: 'Close workspace', onClick: () => handleCloseWorkspace(wsMenu.id) }]}
          onClose={() => setWsMenu(null)}
        />
      )}
    </aside>
  )

  if (!autoHide) return sidebar
  // Auto-hide: the slot keeps the icon rail's width in the layout; the sidebar inside it
  // widens over the page on hover instead of pushing the page aside.
  return (
    <div className={`${SidebarStyles.autoSlot} ${reveal.show ? SidebarStyles.autoSlotOpen : ""}`} {...reveal.bind}>
      {sidebar}
    </div>
  )
}
