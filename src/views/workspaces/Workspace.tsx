// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ArrowLeft, Download, Pencil, Trash2, X } from 'lucide-react'
import { useParams, useNavigate } from 'react-router-dom'
import { useNotesContext } from '../../context/NotesContext'
import { useWorkspaces } from '../../hooks/useWorkspaces'
import { useWorkspaceNotes } from '../../hooks/useWorkspaceNotes'
import { useWorkspaceTab, setWorkspaceTab, type WorkspaceTab } from './useWorkspaceTab'
import { openWorkspace, closeWorkspace } from '../../hooks/useActiveWorkspace'
import { getWorkspaceScope, setWorkspaceScope } from '../../hooks/useWorkspaceScope'
import { getActiveVaultId, setActiveVaultId } from '../../hooks/useVaults'
import { deleteWorkspace, isArchived, workspaceColor } from '../../core/workspaces'
import { exportNotes, toastExported } from '../../core/export'
import { openComposer } from '../../ui/editor/NoteCreator'
import { GraphView } from '../../ui/graph/GraphView'
import { showConfirmDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'
import { scopedLog } from '../../lib/logger'

const wsLog = scopedLog('workspaces')
import { WorkspaceNotes } from './WorkspaceNotes'
import { WorkspaceDashboard } from './WorkspaceDashboard'
import { WorkspaceInsights } from './WorkspaceInsights'
import { WorkspaceEditDialog } from './WorkspaceEditDialog'
import { archiveWithUndo, restoreWorkspace } from './archiveFlow'
import { WorkspaceCanvasList } from './canvas/WorkspaceCanvasList'
import styles from './Workspaces.module.css'

const TABS: { id: WorkspaceTab; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'notes', label: 'Notes' },
  { id: 'graph', label: 'Graph' },
  { id: 'canvas', label: 'Canvas' },
  { id: 'insights', label: 'Insights' },
]

function Workspace() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  // Resolve against ALL vaults so a workspace opened from another vault (an open
  // sidebar shortcut, a direct URL) still loads.
  const { allWorkspaces, loading, error, refresh } = useWorkspaces()
  const { create, update, remove } = useNotesContext()
  const { notes: wsNotes } = useWorkspaceNotes(id)
  const tab = useWorkspaceTab(id)
  const setTab = (t: WorkspaceTab) => setWorkspaceTab(id, t)
  const [editing, setEditing] = useState(false)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

  // WAI-ARIA tabs: arrows / Home / End move focus and select (automatic activation).
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const last = TABS.length - 1
    const next =
      e.key === 'ArrowRight' ? (i === last ? 0 : i + 1)
      : e.key === 'ArrowLeft' ? (i === 0 ? last : i - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : -1
    if (next < 0) return
    e.preventDefault()
    setTab(TABS[next].id)
    tabRefs.current[next]?.focus()
  }

  const workspace = allWorkspaces.find((w) => w.id === id)

  // Opening a workspace switches the app to its vault, so the page's vault-scoped
  // content (its notes, graph, dashboard) matches — same as opening a cross-vault
  // note. Covers the sidebar, command palette, and direct URLs.
  // Entering a workspace also makes it the app-wide scope (left set on exit;
  // only Close clears it). Vault switch first, so the scope never outruns it.
  useEffect(() => {
    if (!workspace) return
    if (workspace.vaultId !== getActiveVaultId()) setActiveVaultId(workspace.vaultId)
    if (!isArchived(workspace)) setWorkspaceScope(id) // an archived page never becomes the scope
  }, [id, workspace?.vaultId, workspace?.archivedAt])

  // Add to the sidebar's "Open workspaces" list once we know it's a real one.
  useEffect(() => {
    if (workspace && !isArchived(workspace)) openWorkspace(id)
  }, [workspace, id])

  const scopeIds = useMemo(() => new Set(wsNotes.map((n) => n.id)), [wsNotes])

  const handleExport = async () => {
    try {
      toastExported(await exportNotes(wsNotes))
    } catch (err) {
      toast.error('Export failed: ' + String(err))
    }
  }

  const handleDelete = async () => {
    if (!workspace) return
    const ok = await showConfirmDialog({
      title: `Delete "${workspace.name}"?`,
      message: 'This removes the workspace and its collections. Your notes stay in All Notes.',
      confirmLabel: 'Delete workspace',
      danger: true,
    })
    if (!ok) return
    try {
      await deleteWorkspace(id)
    } catch (e) {
      wsLog.error('delete workspace failed', e)
      toast.error(`Couldn't delete “${workspace.name}”.`)
      return
    }
    closeWorkspace(id)
    navigate('/workspaces')
  }

  const handleArchive = async () => {
    if (workspace && (await archiveWithUndo(workspace))) navigate('/workspaces')
  }

  // Close = dismiss from the sidebar's "Open workspaces" list AND return to the
  // all-workspaces view (the "← Workspaces" link only returns; it stays open).
  const handleClose = () => {
    if (getWorkspaceScope() === id) setWorkspaceScope(null)
    closeWorkspace(id)
    navigate('/workspaces')
  }

  if (!workspace) {
    return (
      <div className={styles.page}>
        <button className={styles.backLink} onClick={() => navigate('/workspaces')}>
          <ArrowLeft size={15} /> Workspaces
        </button>
        {!loading && error ? (
          <p className={styles.errorLine} role="alert">
            Couldn't load workspaces.{' '}
            <button className={styles.linkBtn} onClick={() => void refresh()}>
              Retry
            </button>
          </p>
        ) : (
          <p className={styles.empty}>
            {loading
              ? 'Loading workspace…'
              : 'This workspace no longer exists — it may have been deleted. Your notes are still in All Notes.'}
          </p>
        )}
      </div>
    )
  }

  const accent = workspaceColor(workspace)

  return (
    // Drop a note here from the file explorer to add it (FolderTree drag).
    <div className={styles.page} data-workspace-drop={id} data-drop-label={workspace.name}>
      <div className={styles.header}>
        <button
          className={`${styles.iconBtn} ${styles.headerBack}`}
          onClick={() => navigate('/workspaces')}
          title="Back to workspaces"
          aria-label="Back to workspaces"
        >
          <ArrowLeft size={16} />
        </button>
        <span className={styles.headerIcon}>{workspace.icon || '📁'}</span>
        <div className={styles.headerMain}>
          <h1 className={styles.headerTitle}>
            <span className={styles.colorDot} style={{ '--ws-color': accent } as React.CSSProperties} />
            {workspace.name}
          </h1>
          {workspace.description && <p className={styles.headerDesc}>{workspace.description}</p>}
          {isArchived(workspace) && (
            <p className={styles.archivedLine}>
              Archived ·{' '}
              <button className={styles.linkBtn} onClick={() => restoreWorkspace(workspace)} title="Restore workspace" aria-label="Restore workspace">
                Restore
              </button>
            </p>
          )}
        </div>
        <div className={styles.headerActions}>
          <button className={styles.iconBtn} onClick={handleExport} title="Export workspace notes" aria-label="Export workspace notes">
            <Download size={16} />
          </button>
          <button className={styles.iconBtn} onClick={() => setEditing(true)} title="Edit workspace" aria-label="Edit workspace">
            <Pencil size={16} />
          </button>
          {!isArchived(workspace) && (
            <button className={styles.iconBtn} onClick={handleArchive} title="Archive workspace" aria-label="Archive workspace">
              <Archive size={16} />
            </button>
          )}
          <button
            className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
            onClick={handleDelete}
            title="Delete workspace"
            aria-label="Delete workspace"
          >
            <Trash2 size={16} />
          </button>
          <span className={styles.actionDivider} aria-hidden />
          <button
            className={styles.iconBtn}
            onClick={handleClose}
            title="Close workspace (remove from sidebar) and return"
            aria-label="Close workspace"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className={styles.tabs} role="tablist" aria-label="Workspace sections">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { tabRefs.current[i] = el }}
            id={`ws-tab-${t.id}`}
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="ws-tabpanel"
            tabIndex={tab === t.id ? 0 : -1}
            className={`${styles.tab} ${tab === t.id ? styles.tabActive : ''}`}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className={styles.tabBody} id="ws-tabpanel" role="tabpanel" aria-labelledby={`ws-tab-${tab}`}>
        {tab === 'dashboard' && <WorkspaceDashboard workspaceId={id} onGotoNotes={() => setTab('notes')} />}
        {tab === 'notes' && <WorkspaceNotes workspaceId={id} onNewNote={() => { setWorkspaceScope(id); openComposer() }} />}
        {tab === 'graph' && (
          <GraphView onCreate={create} onUpdate={update} onRemove={remove} scopeIds={scopeIds} instanceKey={`ws:${id}`} />
        )}
        {tab === 'canvas' && <WorkspaceCanvasList workspaceId={id} />}
        {tab === 'insights' && <WorkspaceInsights workspaceId={id} />}
      </div>

      {editing && <WorkspaceEditDialog existing={workspace} onClose={() => setEditing(false)} />}
    </div>
  )
}

export default Workspace
