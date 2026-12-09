// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useWorkspaces } from '../hooks/useWorkspaces'
import { setWorkspaceScope, useWorkspaceScope } from '../hooks/useWorkspaceScope'
import { workspaceColor } from '../core/workspaces'
import styles from './WorkspaceSwitcher.module.css'

/** Inline cue shown in scoped views: "In <name> · Show all notes". */
export function ScopeChip() {
  const scope = useWorkspaceScope()
  const { workspaces, error } = useWorkspaces()
  const ws = workspaces.find((w) => w.id === scope)
  // The saved scope is kept through a failed load, so say why the name is missing.
  if (!ws && scope && error) {
    return (
      <div className={styles.chip}>
        <span>Workspace list unavailable</span>
        <button type="button" className={styles.chipBtn} onClick={() => setWorkspaceScope(null)}>Show all notes</button>
      </div>
    )
  }
  if (!ws) return null
  return (
    <div className={styles.chip}>
      <span className={styles.dot} style={{ '--ws-color': workspaceColor(ws) } as React.CSSProperties} aria-hidden="true" />
      <span>In {ws.name}</span>
      <button type="button" className={styles.chipBtn} onClick={() => setWorkspaceScope(null)}>Show all notes</button>
    </div>
  )
}
