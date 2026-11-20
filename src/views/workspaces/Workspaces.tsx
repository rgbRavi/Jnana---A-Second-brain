// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Archive, ArchiveRestore, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useWorkspaces } from '../../hooks/useWorkspaces'
import { deleteWorkspace, listWorkspaceCounts, workspaceColor } from '../../core/workspaces'
import { useViewState } from '../../hooks/useViewState'
import { eventBus } from '../../lib/eventBus'
import { showConfirmDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'
import type { Workspace } from '../../types'
import { WorkspaceEditDialog } from './WorkspaceEditDialog'
import { setWorkspaceTab } from './useWorkspaceTab'
import { archiveWithUndo, restoreWorkspace } from './archiveFlow'
import styles from './Workspaces.module.css'

function Workspaces() {
  const navigate = useNavigate()
  const { workspaces, archivedWorkspaces, loading, error, refresh } = useWorkspaces()
  const [counts, setCounts] = useState<Map<string, number>>(new Map())
  const [loadError, setLoadError] = useState(false)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Workspace | null>(null)
  const [query, setQuery] = useState('')
  const [archivedOpen, setArchivedOpen] = useViewState('workspaces.archivedOpen', false)

  const load = useCallback(
    () =>
      listWorkspaceCounts()
        .then((rows) => {
          setCounts(new Map(rows.map((r) => [r.workspaceId, r.count])))
          setLoadError(false)
        })
        .catch(() => setLoadError(true)),
    [],
  )

  useEffect(() => {
    void load()
    const reload = () => void load()
    eventBus.on('workspace:changed', reload)
    eventBus.on('note:deleted', reload)
    return () => {
      eventBus.off('workspace:changed', reload)
      eventBus.off('note:deleted', reload)
    }
  }, [load])

  const handleDelete = async (ws: Workspace) => {
    const ok = await showConfirmDialog({
      title: `Delete "${ws.name}"?`,
      message: 'This removes the workspace and its collections. Your notes stay in All Notes.',
      confirmLabel: 'Delete workspace',
      danger: true,
    })
    if (!ok) return
    try {
      await deleteWorkspace(ws.id)
    } catch {
      toast.error(`Couldn't delete "${ws.name}".`)
    }
  }

  // The filter only applies while its input is visible, so a hidden query can't strand the list.
  const q = workspaces.length > 6 ? query.trim().toLowerCase() : ''
  const matches = useCallback(
    (w: Workspace) => !q || w.name.toLowerCase().includes(q) || w.description.toLowerCase().includes(q),
    [q],
  )
  const shown = useMemo(() => workspaces.filter(matches), [workspaces, matches])
  const shownArchived = useMemo(() => archivedWorkspaces.filter(matches), [archivedWorkspaces, matches])

  const renderRow = (ws: Workspace, archived: boolean) => {
    const n = counts.get(ws.id) ?? 0
    return (
      <li key={ws.id} className={`${styles.wsRow} ${archived ? styles.wsRowArchived : ''}`}>
        <button className={styles.rowMain} onClick={() => navigate(`/workspaces/${ws.id}`)}>
          <span className={styles.colorDot} style={{ '--ws-color': workspaceColor(ws) } as React.CSSProperties} />
          <span className={styles.cardIcon}>{ws.icon || '📁'}</span>
          <span className={styles.rowName} title={ws.name}>
            {ws.name}
          </span>
          <span className={styles.rowDesc}>{ws.description}</span>
          <span className={styles.cardCount}>
            {n} note{n !== 1 ? 's' : ''}
          </span>
          <span className={styles.rowDate}>{new Date(ws.updatedAt).toLocaleDateString()}</span>
        </button>
        <div className={styles.rowActions}>
          <button className={styles.iconBtn} onClick={() => setEditing(ws)} title="Edit workspace" aria-label={`Edit ${ws.name}`}>
            <Pencil size={15} />
          </button>
          {archived ? (
            <button className={styles.iconBtn} onClick={() => restoreWorkspace(ws)} title="Restore workspace" aria-label={`Restore ${ws.name}`}>
              <ArchiveRestore size={15} />
            </button>
          ) : (
            <button className={styles.iconBtn} onClick={() => void archiveWithUndo(ws)} title="Archive workspace" aria-label={`Archive ${ws.name}`}>
              <Archive size={15} />
            </button>
          )}
          <button
            className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
            onClick={() => handleDelete(ws)}
            title="Delete workspace"
            aria-label={`Delete ${ws.name}`}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </li>
    )
  }

  return (
    <div className={styles.manager}>
      <div className={styles.managerHead}>
        <h1 className={styles.managerTitle}>Workspaces</h1>
        <button className={styles.createBtn} onClick={() => setCreating(true)}>
          <Plus size={16} /> New workspace
        </button>
      </div>

      {loadError && (
        <p className={styles.errorLine} role="alert">
          Couldn't load workspaces.{' '}
          <button className={styles.linkBtn} onClick={() => void load()}>
            Retry
          </button>
        </p>
      )}

      {error && (
        <p className={styles.errorLine} role="alert">
          Couldn't load workspaces.{' '}
          <button className={styles.linkBtn} onClick={() => void refresh()}>
            Retry
          </button>
        </p>
      )}

      {loading && <p className={styles.loadingLine}>Loading workspaces…</p>}

      {!loading && !error && workspaces.length === 0 && (
        <p className={styles.empty}>
          {archivedWorkspaces.length > 0
            ? 'No active workspaces. Restore one from Archived below, or create a new one.'
            : 'No workspaces yet. Create one to group related notes — start from a template like University Course or Research Project. Your notes stay in All Notes.'}
        </p>
      )}

      {workspaces.length > 6 && (
        <input
          className={`${styles.input} ${styles.listSearch}`}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter workspaces"
          aria-label="Filter workspaces"
        />
      )}

      {workspaces.length > 0 && shown.length === 0 && (
        <p className={styles.loadingLine}>No workspaces match "{query.trim()}".</p>
      )}

      <ul className={styles.list}>
        {shown.map((ws) => renderRow(ws, false))}
      </ul>

      {archivedWorkspaces.length > 0 && (
        <section className={styles.archivedSection}>
          <button
            className={styles.archivedToggle}
            onClick={() => setArchivedOpen(!archivedOpen)}
            aria-expanded={archivedOpen}
          >
            <ChevronRight size={14} className={archivedOpen ? styles.chevronOpen : undefined} />
            Archived ({archivedWorkspaces.length})
          </button>
          {archivedOpen && <ul className={styles.list}>{shownArchived.map((ws) => renderRow(ws, true))}</ul>}
        </section>
      )}

      {creating && (
        <WorkspaceEditDialog
          onClose={() => setCreating(false)}
          onSaved={async (ws) => {
            // A brand-new workspace is empty, so land on Notes (where you add them), not an empty Dashboard.
            setWorkspaceTab(ws.id, 'notes')
            // Wait for the shared list to contain it, or the page flashes "may have been deleted".
            await refresh()
            navigate(`/workspaces/${ws.id}`)
          }}
        />
      )}
      {editing && <WorkspaceEditDialog existing={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

export default Workspaces
