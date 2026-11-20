// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useMemo, useState } from 'react'
import type { Note } from '../../types'
import { workspaceTagCounts } from '../../lib/workspaceTags'
import styles from './Workspaces.module.css'

const VISIBLE = 12

interface Props {
  notes: Note[]
  /** Notes still loading: don't treat the stored tag as stale yet. */
  loading?: boolean
  active: string | null
  onSelect: (tag: string | null) => void
}

/** Row of user-tag chips that narrows a workspace's Notes tab. Absent when nothing is tagged. */
export function WorkspaceTagChips({ notes, loading = false, active, onSelect }: Props) {
  const counts = useMemo(() => workspaceTagCounts(notes), [notes])
  const [expanded, setExpanded] = useState(false)

  // The selected tag's last note left: fall back to All instead of a stuck empty list.
  const stale = !loading && active !== null && !counts.some((c) => c.tag === active)
  useEffect(() => {
    if (stale) onSelect(null)
  }, [stale, onSelect])

  if (counts.length === 0) return null
  const shown = expanded ? counts : counts.slice(0, VISIBLE)
  const hidden = counts.length - shown.length

  return (
    <div className={styles.tagChips} role="group" aria-label="Filter by tag">
      <button
        type="button"
        aria-pressed={active === null}
        className={`${styles.tagChip} ${active === null ? styles.tagChipActive : ''}`}
        onClick={() => onSelect(null)}
      >
        All
      </button>
      {shown.map(({ tag, count }) => (
        <button
          key={tag}
          type="button"
          aria-pressed={active === tag}
          className={`${styles.tagChip} ${active === tag ? styles.tagChipActive : ''}`}
          onClick={() => onSelect(tag)}
        >
          #{tag} <span className={styles.tagChipCount}>{count}</span>
        </button>
      ))}
      {hidden > 0 && (
        <button type="button" aria-expanded={false} className={styles.tagChip} onClick={() => setExpanded(true)}>
          +{hidden} more
        </button>
      )}
    </div>
  )
}
