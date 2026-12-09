// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronsUpDown } from 'lucide-react'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { useWorkspaces } from '../hooks/useWorkspaces'
import { setWorkspaceScope, useWorkspaceScope } from '../hooks/useWorkspaceScope'
import { workspaceColor } from '../core/workspaces'
import styles from './WorkspaceSwitcher.module.css'

/** Sidebar control for the app-wide workspace scope. Choosing only sets the scope — it never navigates. */
export function WorkspaceSwitcher({ collapsed }: { collapsed: boolean }) {
  const navigate = useNavigate()
  const { workspaces } = useWorkspaces()
  const scope = useWorkspaceScope()
  const current = workspaces.find((w) => w.id === scope)
  const btnRef = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)

  const label = current ? `Focus: ${current.name}` : 'Showing: All notes'
  const open = () => {
    const r = btnRef.current?.getBoundingClientRect()
    setAt({ x: r?.left ?? 0, y: r?.bottom ?? 0 })
  }
  const items: MenuItem[] = [
    { label: 'All notes', checked: !current, radio: true, onClick: () => setWorkspaceScope(null) },
    ...workspaces.map((w) => ({
      label: `${w.icon || '📁'} ${w.name}`,
      checked: w.id === current?.id,
      radio: true,
      onClick: () => setWorkspaceScope(w.id),
    })),
    { label: 'Manage workspaces…', separator: true, onClick: () => navigate('/workspaces') },
  ]

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`${styles.trigger}${collapsed ? ' ' + styles.triggerCollapsed : ''}`}
        aria-haspopup="menu"
        aria-expanded={!!at}
        title={collapsed ? label : undefined}
        aria-label={label}
        onClick={open}
      >
        <span
          className={`${styles.dot}${current ? '' : ' ' + styles.dotHollow}`}
          style={current ? ({ '--ws-color': workspaceColor(current) } as React.CSSProperties) : undefined}
          aria-hidden="true"
        />
        {!collapsed && (
          <>
            <span className={styles.name}>{label}</span>
            <ChevronsUpDown size={14} aria-hidden="true" />
          </>
        )}
      </button>
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={() => setAt(null)} />}
    </>
  )
}
