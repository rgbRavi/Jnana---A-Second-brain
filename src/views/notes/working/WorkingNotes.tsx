// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNotesContext } from '../../../context/NotesContext'
import { openTemplates } from '../../../ui/templates/templateUiStore'
import { useActiveVaultId } from '../../../hooks/useVaults'
import { DEFAULT_VAULT_ID } from '../../../types'
import type { PaneNode } from './layout'
import { findGroup, allGroups, firstGroup } from './layout'
import {
  useWorkingLayout,
  reconcileWorking,
  closeWorkingTab,
  splitWorkingGroup,
  getWorkingLayout,
  openNoteInWorking,
  setNotesSubView,
  setWorkingActiveGroup,
  setWorkingActiveTab,
} from './useWorkingLayout'
import { popClosedTab } from './closedTabs'
import { formatChord } from '../../../lib/pluginHotkeys'
import { useTabDrag } from './tabDrag'
import { EditorGroup } from './EditorGroup'
import { SplitContainer } from './SplitContainer'
import Styles from './WorkingNotes.module.css'

/** Floating label that follows the pointer during a tab drag. `pointer-events:
 *  none` (in CSS) so it doesn't block `elementFromPoint` hit-testing. */
function TabDragGhost() {
  const drag = useTabDrag()
  if (!drag || drag.external) return null
  return createPortal(
    <div className={Styles.ghost} style={{ left: drag.x + 12, top: drag.y + 12 }}>
      {drag.title || 'Untitled'}
    </div>,
    document.body,
  )
}

function renderNode(
  node: PaneNode,
  activeGroup: string | null,
  multiPane: boolean,
  back?: { groupId: string; onBack: () => void; label: string },
): ReactNode {
  if (node.kind === 'group') {
    return (
      <EditorGroup
        key={node.id}
        group={node}
        isActive={node.id === activeGroup}
        multiPane={multiPane}
        onBack={back && back.groupId === node.id ? back.onBack : undefined}
        backLabel={back?.label}
      />
    )
  }
  return (
    <SplitContainer
      key={node.id}
      split={node}
      renderNode={(child) => renderNode(child, activeGroup, multiPane, back)}
    />
  )
}

/**
 * The tabbed, splittable editor surface — the "desk". Renders the layout tree
 * recursively; reconciles it against the live note set on mount and whenever a
 * note is deleted so tabs pointing at gone notes disappear.
 */
export function WorkingNotes({ onBack, backLabel }: { onBack?: () => void; backLabel?: string } = {}) {
  const { notes, loading, create } = useNotesContext()
  const activeVaultId = useActiveVaultId()
  const layout = useWorkingLayout()

  // Same path as the tab strip's "+": create a plain note, open it on the desk.
  const newNote = async () => {
    try {
      const created = await create('', '')
      openNoteInWorking(created.id)
    } catch {
      /* NotesContext surfaces its own errors */
    }
  }

  // Reconcile once notes have loaded, on delete, and on vault switch — the desk
  // is per-vault, so its tabs are kept in sync with just the active vault's notes.
  useEffect(() => {
    if (loading) return
    reconcileWorking(
      new Set(notes.filter((n) => (n.vaultId ?? DEFAULT_VAULT_ID) === activeVaultId).map((n) => n.id)),
    )
  }, [loading, notes, activeVaultId])

  // Keyboard (window-level, read through getWorkingLayout so it never goes stale):
  //   Ctrl/⌘-W close tab · Ctrl/⌘-\ split right · Ctrl/⌘-Shift-\ split down
  //   Ctrl/⌘-Tab / Ctrl/⌘-PgDn next tab · Ctrl/⌘-Shift-Tab / Ctrl/⌘-PgUp previous
  //   Ctrl/⌘-Shift-T reopen closed tab · Alt-1…9 focus pane N
  const notesRef = useRef(notes)
  notesRef.current = notes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
        const pane = allGroups(getWorkingLayout().root)[Number(e.code.slice(5)) - 1]
        if (!pane) return
        e.preventDefault()
        setWorkingActiveGroup(pane.id)
        document.querySelector<HTMLElement>(`[data-tab="${CSS.escape(pane.activeTab ?? '')}"]`)?.focus()
        return
      }
      if (!(e.ctrlKey || e.metaKey)) return
      if (e.shiftKey && (e.key === 'T' || e.key === 't')) {
        e.preventDefault()
        const entry = popClosedTab((id) => notesRef.current.some((n) => n.id === id))
        if (entry) openNoteInWorking(entry.noteId, entry.vaultId)
        return
      }
      const l = getWorkingLayout()
      if (!l.activeGroup) return
      const g = findGroup(l.root, l.activeGroup)
      if (!g) return
      if (e.key === 'Tab' || e.key === 'PageDown' || e.key === 'PageUp') {
        e.preventDefault()
        const n = g.tabs.length
        if (n < 2) return
        const i = Math.max(0, g.tabs.indexOf(g.activeTab ?? ''))
        const step = e.key === 'PageUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1
        setWorkingActiveTab(g.id, g.tabs[(i + step + n) % n])
      } else if (e.key === 'w' || e.key === 'W') {
        if (g.activeTab) {
          e.preventDefault()
          closeWorkingTab(g.activeTab, g.id)
        }
      } else if (e.key === '\\' || e.key === '|') {
        // Shift turns '\' into '|' on US layouts, so accept both.
        e.preventDefault()
        splitWorkingGroup(g.id, e.shiftKey ? 'col' : 'row')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!layout.root) {
    return (
      <div className={Styles.empty} data-working-drop>
        <div className={Styles.emptyInner}>
          <p className={Styles.emptyTitle}>No open notes</p>
          <p className={Styles.emptySub}>
            Open a note from the <strong>Notes</strong> gallery, search, or a wikilink to start editing
            here. Tabs and splits are restored when you reopen the app. {formatChord('mod+shift+e')}{' '}
            switches between the gallery and this desk.
          </p>
          <div className={Styles.emptyActions}>
            <button type="button" className={Styles.emptyPrimary} onClick={() => void newNote()}>
              New note
            </button>
            <button type="button" className={Styles.emptySecondary} onClick={() => openTemplates({ view: 'pick' })}>
              New from template
            </button>
            <button type="button" className={Styles.emptySecondary} onClick={() => setNotesSubView('gallery')}>
              Browse notes
            </button>
          </div>
        </div>
      </div>
    )
  }

  const multiPane = allGroups(layout.root).length > 1
  // Show the back control once, on the leftmost pane's strip.
  const firstId = firstGroup(layout.root)?.id
  const back = onBack && firstId ? { groupId: firstId, onBack, label: backLabel ?? 'Back' } : undefined
  return (
    <div className={Styles.surface}>
      {renderNode(layout.root, layout.activeGroup, multiPane, back)}
      <TabDragGhost />
    </div>
  )
}
