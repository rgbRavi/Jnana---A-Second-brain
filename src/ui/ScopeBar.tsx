// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useGlass } from '../lib/glass/glass'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Folder } from 'lucide-react'
import { useEscapeKey } from '../hooks/useEscapeKey'
import { useWorkspaces } from '../hooks/useWorkspaces'
import { useWorkspaceScope, setWorkspaceScope } from '../hooks/useWorkspaceScope'
import type { Workspace } from '../types'
import styles from './ScopeBar.module.css'

/**
 * Compact "from: All notes ▾" scope picker for the AI composer: range over
 * all notes or a single workspace. Writes the app-wide workspace scope, which
 * the AI view reads via useScopedNoteIds.
 */
export function ScopeBar() {
  const scope = useWorkspaceScope()
  const { workspaces } = useWorkspaces()

  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)

  const current = scope ? workspaces.find((w) => w.id === scope) : null
  const label = !scope ? 'All notes' : current?.name ?? 'Workspace'

  const menu = open && (
    <ScopeMenu
      anchor={btnRef}
      workspaces={workspaces}
      scope={scope}
      onClose={() => setOpen(false)}
    />
  )

  return (
    <span className={styles.compact}>
      <button
        ref={btnRef}
        type="button"
        className={styles.compactBtn}
        title="Which notes grounded answers use"
        aria-label={`Notes source: ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        from: <span className={styles.compactValue}>{label}</span> <ChevronDown size={12} aria-hidden />
      </button>
      {menu}
    </span>
  )
}

/** Portaled menu listing All notes and each workspace; opens upward (the trigger sits above the composer). */
function ScopeMenu({
  anchor,
  workspaces,
  scope,
  onClose,
}: {
  anchor: RefObject<HTMLButtonElement | null>
  workspaces: Workspace[]
  scope: string | null
  onClose: () => void
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null)
  useGlass(menuRef, 'float', !!pos)
  useEscapeKey(onClose)

  useLayoutEffect(() => {
    if (!anchor.current) return
    const r = anchor.current.getBoundingClientRect()
    // The trigger sits above the composer near the viewport bottom, so open upward.
    setPos({ left: r.left, bottom: window.innerHeight - r.top + 4 })
  }, [anchor])

  useEffect(() => {
    window.addEventListener('resize', onClose)
    return () => window.removeEventListener('resize', onClose)
  }, [onClose])

  // Focus the checked item (or first) on open; hand focus back to the trigger on close.
  useEffect(() => {
    if (!pos) return
    const items = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]')
    const target = menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? items?.[0]
    target?.focus()
  }, [pos])
  useEffect(() => {
    const trigger = anchor.current
    return () => trigger?.focus()
  }, [anchor])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])
    if (items.length === 0) return
    e.preventDefault()
    const i = items.indexOf(document.activeElement as HTMLElement)
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length
    items[next].focus()
  }

  if (!pos) return null
  const vaultOn = scope === null
  return createPortal(
    <>
      <div className={styles.backdrop} onMouseDown={onClose} />
      <div
        ref={menuRef}
        className={styles.menu}
        role="menu"
        onKeyDown={onKeyDown}
        style={{ left: pos.left, bottom: pos.bottom }}
      >
        <button
          type="button"
          role="menuitemradio"
          aria-checked={vaultOn}
          className={`${styles.menuItem} ${vaultOn ? styles.menuItemOn : ''}`}
          onClick={() => { setWorkspaceScope(null); onClose() }}
        >
          All notes
        </button>
        {workspaces.length === 0 && <div className={styles.menuEmpty}>No workspaces yet</div>}
        {workspaces.map((w) => {
          const on = scope === w.id
          return (
            <button
              key={w.id}
              type="button"
              role="menuitemradio"
              aria-checked={on}
              className={`${styles.menuItem} ${on ? styles.menuItemOn : ''}`}
              onClick={() => { setWorkspaceScope(w.id); onClose() }}
            >
              {w.icon ? <span aria-hidden>{w.icon}</span> : <Folder size={14} aria-hidden />}
              <span className={styles.menuText}>{w.name}</span>
            </button>
          )
        })}
      </div>
    </>,
    document.body,
  )
}
