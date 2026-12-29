// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { glassControl, glassFloat } from '../../../lib/glass/glass'
import { useEffect, useRef, useState } from 'react'
import { useEscapeKey } from '../../../hooks/useEscapeKey'
import { Check, ChevronDown, Pencil, Plus, X } from 'lucide-react'
import styles from './Dashboard.module.css'
import { useDashboardPrefs } from './useDashboardPrefs'
import { showConfirmDialog, showPromptDialog } from '../../../lib/dialog'

/** Header dropdown to switch / save / rename / delete dashboard layouts. */
export function LayoutSwitcher() {
  const prefs = useDashboardPrefs()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('mousedown', onDown)
    }
  }, [open])
  useEscapeKey(() => setOpen(false))

  const active = prefs.layouts.find((l) => l.id === prefs.activeId)

  const saveAs = async () => {
    setOpen(false)
    const name = await showPromptDialog({
      title: 'Save layout',
      message: 'Save the current arrangement as a new layout.',
      placeholder: 'e.g. Study mode',
      confirmLabel: 'Save',
    })
    if (name) prefs.createLayout(name)
  }

  const rename = async (id: string, current: string) => {
    const name = await showPromptDialog({ title: 'Rename layout', defaultValue: current, confirmLabel: 'Rename' })
    if (name) prefs.renameLayout(id, name)
  }

  const remove = async (id: string, name: string) => {
    const ok = await showConfirmDialog({
      title: 'Delete layout',
      message: `Delete the “${name}” layout? This can't be undone.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (ok) prefs.deleteLayout(id)
  }

  return (
    <div className={styles.layoutSwitch} ref={wrapRef}>
      <button
        type="button"
        ref={glassControl}
        className={styles.layoutBtn}
        title="Layouts"
        aria-label={`Layouts: ${active?.name ?? 'Layout'}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className={styles.layoutBtnLabel}>{active?.name ?? 'Layout'}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {open && (
        <div ref={glassFloat} className={styles.layoutMenu} role="group" aria-label="Layouts">
          {prefs.layouts.map((l) => (
            <div key={l.id} className={`${styles.layoutItem} ${l.id === prefs.activeId ? styles.layoutItemActive : ''}`}>
              <button
                type="button"
                className={styles.layoutItemMain}
                aria-current={l.id === prefs.activeId ? 'true' : undefined}
                onClick={() => {
                  prefs.switchLayout(l.id)
                  setOpen(false)
                }}
              >
                <span className={styles.layoutCheck} aria-hidden="true">
                  {l.id === prefs.activeId ? <Check size={14} /> : ''}
                </span>
                {l.name}
                {l.builtin && <span className={styles.layoutTag}><span className={styles.gridLive}>, </span>preset</span>}
              </button>
              {!l.builtin && (
                <span className={styles.layoutItemActions}>
                  <button type="button" className={styles.layoutMini} title="Rename" aria-label="Rename" onClick={() => rename(l.id, l.name)}>
                    <Pencil size={13} />
                  </button>
                  <button type="button" className={styles.layoutMini} title="Delete" aria-label="Delete" onClick={() => remove(l.id, l.name)}>
                    <X size={13} />
                  </button>
                </span>
              )}
            </div>
          ))}
          <button type="button" className={styles.layoutSaveAs} onClick={saveAs}>
            <Plus size={14} /> Save current as…
          </button>
        </div>
      )}
    </div>
  )
}
