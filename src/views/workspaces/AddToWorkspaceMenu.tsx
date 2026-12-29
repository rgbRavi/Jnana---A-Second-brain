// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { glassFloat } from '../../lib/glass/glass'
import { useEffect, useState } from 'react'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { useWorkspaces } from '../../hooks/useWorkspaces'
import {
  addWorkspaceNote,
  removeWorkspaceNote,
  listNoteWorkspaceIds,
  workspaceColor,
} from '../../core/workspaces'
import { toast } from '../../lib/toast'
import { scopedLog } from '../../lib/logger'

const wsLog = scopedLog('workspaces')
import styles from './Workspaces.module.css'
import panel from './WorkspacePanels.module.css'

interface Props {
  /** One or more notes to file — a multi-selection files together. */
  noteIds: string[]
  onClose: () => void
}

/**
 * Toggle notes' membership across workspaces (from the All-Notes view). With
 * several notes, a workspace reads as a member only when *every* selected note
 * is in it, and toggling applies to the whole selection.
 */
export function AddToWorkspaceMenu({ noteIds, onClose }: Props) {
  useEscapeKey(onClose)
  const { workspaces } = useWorkspaces()
  const [memberIds, setMemberIds] = useState<Set<string>>(new Set())
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const key = noteIds.join(',')

  useEffect(() => {
    let active = true
    Promise.all(noteIds.map((id) => listNoteWorkspaceIds(id)))
      .then((lists) => {
        if (!active) return
        setLoaded(true)
        if (lists.length === 0) return
        // Intersection: ticked means all of them are already in it.
        const [first, ...rest] = lists
        const shared = new Set(first)
        for (const ids of rest) {
          const other = new Set(ids)
          for (const id of [...shared]) if (!other.has(id)) shared.delete(id)
        }
        setMemberIds(shared)
      })
      .catch((err) => {
        if (!active) return
        wsLog.warn('membership load failed', err)
        setFailed(true)
        setLoaded(true)
      })
    return () => { active = false }
    // Keyed by the id list rather than the array identity.
  }, [key, reloadKey])

  const toggle = async (wsId: string) => {
    const has = memberIds.has(wsId)
    try {
      // Sequential: these are small writes, and a burst of parallel invokes just
      // queues on the same DB lock anyway.
      for (const noteId of noteIds) {
        if (has) await removeWorkspaceNote(wsId, noteId)
        else await addWorkspaceNote(wsId, noteId)
      }
    } catch (err) {
      toast.error('Could not update workspace: ' + String(err))
      return
    }
    setMemberIds((prev) => {
      const next = new Set(prev)
      if (has) next.delete(wsId)
      else next.add(wsId)
      return next
    })
  }

  return (
    <div data-fx-overlay className={styles.overlay} onClick={onClose}>
      <div ref={glassFloat}
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-to-ws-title"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 380 }}
      >
        <h2 id="add-to-ws-title" className={styles.modalTitle}>
          {noteIds.length > 1 ? `Add ${noteIds.length} notes to workspace` : 'Add to workspace'}
        </h2>
        {!loaded && <p className={panel.status}>Loading…</p>}
        {failed && (
          <p className={panel.status}>
            Couldn’t load current membership.{' '}
            <button
              className={panel.retry}
              onClick={() => { setFailed(false); setLoaded(false); setReloadKey((k) => k + 1) }}
            >
              Retry
            </button>
          </p>
        )}
        {workspaces.length === 0 && <p className={styles.empty}>No workspaces yet.</p>}
        <div className={styles.pickerList}>
          {workspaces.map((w) => (
            <label key={w.id} className={styles.pickRow}>
              <input type="checkbox" checked={memberIds.has(w.id)} onChange={() => toggle(w.id)} />
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: workspaceColor(w), flexShrink: 0 }} />
              <span className={styles.pickTitle}>
                {w.icon || '📁'} {w.name}
              </span>
            </label>
          ))}
        </div>
        <div className={styles.modalActions}>
          <button className={styles.primaryBtn} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}
