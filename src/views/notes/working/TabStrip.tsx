// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Plus, LayoutTemplate, PanelRight, PanelBottom, MoreHorizontal, X } from 'lucide-react'
import { useNotesContext } from '../../../context/NotesContext'
import { ContextMenu } from '../../../ui/ContextMenu'
import { openTemplates } from '../../../ui/templates/templateUiStore'
import { noteMenuItems } from '../../../ui/noteMenuItems'
import { useWheelHorizontal } from '../../home/dashboard/useWheelHorizontal'
import { getNoteType, noteDisplayTitle } from '../../../lib/noteTypes'
import { useDraftTitles } from '../../../lib/draftTitles'
import { formatChord } from '../../../lib/pluginHotkeys'
import type { GroupNode } from './layout'
import {
  setWorkingActiveTab,
  closeWorkingTab,
  splitWorkingGroup,
  closeWorkingGroup,
  moveWorkingTab,
  openNoteInWorking,
  splitWorkingBeside,
  closeOtherWorkingTabs,
} from './useWorkingLayout'
import { setTabDrag, getTabDrag, hitTestDrop } from './tabDrag'
import Styles from './WorkingNotes.module.css'

const DRAG_THRESHOLD = 5

export function TabStrip({
  group,
  multiPane,
  onBack,
  backLabel,
}: {
  group: GroupNode
  multiPane: boolean
  /** Return to the view this desk was opened from; only the first strip gets it. */
  onBack?: () => void
  backLabel?: string
}) {
  const { notes, create } = useNotesContext()
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; noteId: string } | null>(null)

  const [actionsMenu, setActionsMenu] = useState<{ x: number; y: number } | null>(null)

  // Labels read the pane's live draft title, so they don't lag the autosave.
  const drafts = useDraftTitles()
  const noteFor = (id: string) => notes.find((n) => n.id === id)
  const iconFor = (id: string) => {
    const note = noteFor(id)
    return note ? getNoteType(note)?.icon : undefined
  }
  const titleFor = (id: string) => {
    const note = noteFor(id)
    if (!note) return 'Untitled'
    const draft = drafts[id]
    return noteDisplayTitle(draft === undefined ? note : { ...note, title: draft })
  }

  // The strip scrolls sideways: wheel to pan, and the active tab stays in view.
  const tabsRef = useRef<HTMLDivElement>(null)
  useWheelHorizontal(tabsRef)
  const activeTab = group.activeTab
  useEffect(() => {
    if (!activeTab) return
    tabsRef.current
      ?.querySelector<HTMLElement>(`[data-tab="${CSS?.escape?.(activeTab) ?? activeTab}"]`)
      ?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [activeTab])

  // A plain note; a blank one can become a canvas from its ⋮ menu (EditorPane).
  const newNote = async () => {
    try {
      const created = await create('', '')
      openNoteInWorking(created.id)
    } catch {
      /* NotesContext surfaces its own errors */
    }
  }

  // Pointer-based drag (HTML5 DnD is swallowed by the Tauri webview). Below the
  // movement threshold it's a click (activate the tab); past it, a drag that
  // drops the tab into the pane under the pointer.
  const onTabPointerDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return
    const startX = e.clientX
    const startY = e.clientY
    let dragging = false

    const onMove = (ev: PointerEvent) => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return
        dragging = true
        document.body.style.userSelect = 'none'
      }
      let target = hitTestDrop(ev.clientX, ev.clientY)
      // A pane's only tab can't split against its own pane (a no-op) — don't
      // preview one; dropping there just leaves the tab where it is.
      if (target?.side && target.groupId === group.id && group.tabs.length === 1) {
        target = { groupId: target.groupId, index: target.index }
      }
      setTabDrag({ noteId: id, fromGroup: group.id, title: titleFor(id), x: ev.clientX, y: ev.clientY, target })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.userSelect = ''
      const st = getTabDrag()
      if (dragging) {
        if (st?.target?.side) splitWorkingBeside(id, st.target.side, st.target.groupId)
        else if (st?.target) moveWorkingTab(id, st.target.groupId, st.target.index)
      } else {
        setWorkingActiveTab(group.id, id) // it was a click, not a drag
      }
      setTabDrag(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return (
    <div className={Styles.tabStrip} data-tab-strip>
      {onBack && (
        <button
          className={Styles.stripBack}
          onClick={onBack}
          title={backLabel || 'Back'}
          aria-label={backLabel || 'Back'}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {backLabel && <span className={Styles.stripBackLabel}>{backLabel}</span>}
        </button>
      )}
      <div className={Styles.tabs} role="tablist" ref={tabsRef}>
        {group.tabs.map((id) => {
          const TypeIcon = iconFor(id)
          return (
          <div
            key={id}
            data-tab={id}
            role="tab"
            tabIndex={(group.tabs.includes(group.activeTab ?? '') ? group.activeTab : group.tabs[0]) === id ? 0 : -1}
            aria-selected={group.activeTab === id}
            aria-description="Delete to close"
            className={`${Styles.tab} ${group.activeTab === id ? Styles.tabActive : ''}`}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              // Roving tabindex: arrows move focus and activate; Home/End jump.
              const i = group.tabs.indexOf(id)
              const n = group.tabs.length
              const target =
                e.key === 'ArrowRight' ? (i + 1) % n
                : e.key === 'ArrowLeft' ? (i - 1 + n) % n
                : e.key === 'Home' ? 0
                : e.key === 'End' ? n - 1
                : -1
              if (target >= 0) {
                e.preventDefault()
                const next = group.tabs[target]
                setWorkingActiveTab(group.id, next)
                ;(e.currentTarget.parentElement?.children[target] as HTMLElement | undefined)?.focus()
                return
              }
              if (e.key === 'Delete') {
                e.preventDefault()
                // Hand focus to a neighbour first so it isn't lost when this tab unmounts.
                const sib = e.currentTarget.parentElement?.children[i < n - 1 ? i + 1 : i - 1] as HTMLElement | undefined
                sib?.focus()
                closeWorkingTab(id, group.id)
                return
              }
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                setWorkingActiveTab(group.id, id)
              } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                e.preventDefault()
                const r = e.currentTarget.getBoundingClientRect()
                setTabMenu({ x: r.left, y: r.bottom + 4, noteId: id })
              }
            }}
            onPointerDown={(e) => onTabPointerDown(e, id)}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                closeWorkingTab(id, group.id)
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              setTabMenu({ x: e.clientX, y: e.clientY, noteId: id })
            }}
            title={titleFor(id)}
          >
            {TypeIcon && <TypeIcon size={14} aria-hidden="true" className={Styles.tabIcon} />}
            <span className={Styles.tabLabel}>{titleFor(id)}</span>
            <button
              className={Styles.tabClose}
              tabIndex={-1}
              aria-hidden="true"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                closeWorkingTab(id, group.id)
              }}
              title={`Close tab (${formatChord('mod+w')})`}
            >
              <X size={14} />
            </button>
          </div>
          )
        })}
      </div>
      <div className={Styles.tabActions}>
        <button
          className={`${Styles.tabActionBtn} ${Styles.tabMoreBtn}`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setActionsMenu({ x: r.right - 160, y: r.bottom + 4 })
          }}
          aria-label="Pane actions"
          aria-haspopup="menu"
          title="Pane actions"
        >
          <MoreHorizontal size={16} aria-hidden="true" />
        </button>
        <div className={Styles.tabActionsFull}>
        <button
          className={Styles.tabActionBtn}
          onClick={() => void newNote()}
          aria-label="New note"
          title="New note"
        >
          <Plus size={16} aria-hidden="true" />
        </button>
        <button
          className={Styles.tabActionBtn}
          onClick={() => openTemplates({ view: 'pick' })}
          aria-label="New from template"
          title="New from template"
        >
          <LayoutTemplate size={16} aria-hidden="true" />
        </button>
        <button
          className={Styles.tabActionBtn}
          onClick={() => splitWorkingGroup(group.id, 'row')}
          aria-label="Split right"
          title={`Split right (${formatChord('mod+\\')})`}
        >
          <PanelRight size={16} aria-hidden="true" />
        </button>
        <button
          className={Styles.tabActionBtn}
          onClick={() => splitWorkingGroup(group.id, 'col')}
          aria-label="Split down"
          title={`Split down (${formatChord('mod+shift+\\')})`}
        >
          <PanelBottom size={16} aria-hidden="true" />
        </button>
        {multiPane && (
          <button
            className={Styles.tabActionBtn}
            onClick={() => closeWorkingGroup(group.id)}
            aria-label="Close pane"
            title="Close pane"
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
        </div>
      </div>

      {actionsMenu && (
        <ContextMenu
          x={actionsMenu.x}
          y={actionsMenu.y}
          items={[
            { label: 'New note', onClick: () => void newNote() },
            { label: 'New from template', onClick: () => openTemplates({ view: 'pick' }) },
            { label: 'Split right', onClick: () => splitWorkingGroup(group.id, 'row') },
            { label: 'Split down', onClick: () => splitWorkingGroup(group.id, 'col') },
            ...(multiPane ? [{ label: 'Close pane', onClick: () => closeWorkingGroup(group.id) }] : []),
          ]}
          onClose={() => setActionsMenu(null)}
        />
      )}

      {/* Splits are relative to the pane last worked in (the active group).
          Opened by right-click, or Shift+F10 / the Menu key on a focused tab. */}
      {tabMenu && (
        <ContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          items={noteMenuItems(
            { id: tabMenu.noteId },
            {
              open: false,
              splits: false,
              lead: [
                ...([
                  ['Split up', 'above'],
                  ['Split down', 'below'],
                  ['Split left', 'left'],
                  ['Split right', 'right'],
                ] as const).map(([label, side]) => ({
                  label,
                  disabled: group.tabs.length < 2,
                  onClick: () => splitWorkingBeside(tabMenu.noteId, side),
                })),
                { label: 'Close', separator: true, onClick: () => closeWorkingTab(tabMenu.noteId, group.id) },
                {
                  label: 'Close others',
                  disabled: group.tabs.length < 2,
                  onClick: () => closeOtherWorkingTabs(group.id, tabMenu.noteId),
                },
              ],
            },
          )}
          onClose={() => setTabMenu(null)}
        />
      )}
    </div>
  )
}
