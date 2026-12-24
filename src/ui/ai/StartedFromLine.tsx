// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { AgentSource } from '../../types'
import { useNotesContext } from '../../context/NotesContext'
import { useFolders } from '../../hooks/useFolders'
import { noteDisplayTitle } from '../../lib/noteTypes'
import styles from './Ai.module.css'

export type StartedFrom = { kind: AgentSource; ref: string | null }

/** "Started from …" above a chat that an agent was started into from a note, folder or the dashboard. */
export function StartedFromLine({ from }: { from: StartedFrom | null }) {
  const { notes } = useNotesContext()
  const { folders } = useFolders()
  if (!from || from.kind === 'chat') return null
  if (from.kind === 'trigger') return <div className={styles.startedFrom}>Started automatically</div>
  let what = 'the dashboard'
  if (from.kind === 'note') {
    const n = notes.find((x) => x.id === from.ref)
    what = n ? noteDisplayTitle(n) : 'a deleted note'
  } else if (from.kind === 'folder') {
    what = folders.find((f) => f.id === from.ref)?.name ?? 'a deleted folder'
  }
  return <div className={styles.startedFrom}>Started from {what}</div>
}
