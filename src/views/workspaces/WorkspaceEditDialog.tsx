// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useState } from 'react'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import {
  newWorkspace,
  saveWorkspace,
  newCollection,
  saveCollection,
} from '../../core/workspaces'
import { getActiveVaultId } from '../../hooks/useVaults'
import { toast } from '../../lib/toast'
import type { Workspace } from '../../types'
import styles from './Workspaces.module.css'

const PALETTE: { hex: string; name: string }[] = [
  { hex: '#7c6af7', name: 'Violet' },
  { hex: '#3fb950', name: 'Green' },
  { hex: '#e3b341', name: 'Amber' },
  { hex: '#3ba7f7', name: 'Blue' },
  { hex: '#f778ba', name: 'Pink' },
  { hex: '#a371f7', name: 'Purple' },
  { hex: '#56d4bc', name: 'Teal' },
  { hex: '#ff8c42', name: 'Orange' },
]

const QUICK_ICONS = ['📁', '📚', '🎓', '🔬', '📝', '💡', '🧪', '🗂️']

/** Keep only the first user-perceived character, so the icon is one emoji even
 *  when several are typed or pasted (a ZWJ family emoji is one grapheme). */
function firstGrapheme(text: string): string {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const first = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)[Symbol.iterator]().next()
    return first.done ? '' : first.value.segment
  }
  return Array.from(text)[0] ?? ''
}

const FOCUSABLE = 'button:not([disabled]), input, textarea, [tabindex]:not([tabindex="-1"])'

interface Template {
  key: string
  label: string
  icon: string
  description: string
  collections: string[]
}

const TEMPLATES: Template[] = [
  { key: 'blank', label: 'Blank', icon: '📁', description: '', collections: [] },
  { key: 'research', label: 'Research Project', icon: '🔬', description: 'Papers, notes and findings.', collections: ['Sources', 'Ideas', 'Drafts'] },
  { key: 'course', label: 'University Course', icon: '🎓', description: 'Lectures, readings and assignments.', collections: ['Lectures', 'Readings', 'Assignments'] },
  { key: 'writing', label: 'Writing Project', icon: '✍️', description: 'Outlines, scenes and revisions.', collections: ['Outline', 'Scenes', 'Revisions'] },
  { key: 'kb', label: 'Knowledge Base', icon: '📚', description: 'Reference notes and concepts.', collections: ['Concepts', 'References'] },
  { key: 'personal', label: 'Personal', icon: '🏠', description: 'Personal notes and journal.', collections: [] },
]

interface Props {
  existing?: Workspace
  onClose: () => void
  onSaved?: (ws: Workspace) => void
}

/** Create/edit a workspace. Templates (create-only) prefill icon/description and
 *  seed starter collections. */
export function WorkspaceEditDialog({ existing, onClose, onSaved }: Props) {
  useEscapeKey(onClose)
  const editing = !!existing
  const [name, setName] = useState(existing?.name ?? '')
  const [icon, setIcon] = useState(existing?.icon || '📁')
  const [color, setColor] = useState<string | undefined>(existing?.color)
  const [description, setDescription] = useState(existing?.description ?? '')
  const [template, setTemplate] = useState<Template>(TEMPLATES[0])
  const [saving, setSaving] = useState(false)

  // Return focus to whatever opened the dialog (header Edit, list row, New button).
  // Captured during render — the name input's autoFocus runs before effects. The
  // body check skips StrictMode's simulated unmount (focus is still in the dialog).
  const [opener] = useState(() => document.activeElement as HTMLElement | null)
  useEffect(
    () => () => {
      setTimeout(() => {
        if (!document.activeElement || document.activeElement === document.body) opener?.focus?.()
      })
    },
    [opener],
  )

  // Focus trap: Tab / Shift+Tab cycle inside the dialog.
  const trapTab = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE))
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const applyTemplate = (t: Template) => {
    setTemplate(t)
    setIcon(t.icon)
    if (!description.trim() || description === template.description) setDescription(t.description)
  }

  const handleSave = async () => {
    if (!name.trim() || saving) return
    setSaving(true)
    try {
      const base = existing ?? newWorkspace(getActiveVaultId())
      const ws: Workspace = {
        ...base,
        name: name.trim(),
        icon: icon || '📁',
        color,
        description: description.trim(),
        updatedAt: Date.now(),
      }
      await saveWorkspace(ws)
      if (!editing && template.collections.length) {
        for (const c of template.collections) {
          await saveCollection(newCollection(ws.id, c))
        }
      }
      onSaved?.(ws)
      onClose()
    } catch (err) {
      toast.error('Could not save workspace: ' + String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ws-edit-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={trapTab}
      >
        <h2 className={styles.modalTitle} id="ws-edit-title">{editing ? 'Edit workspace' : 'New workspace'}</h2>

        {!editing && (
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Template</span>
            <div className={styles.templateGrid}>
              {TEMPLATES.map((t) => (
                <button
                  key={t.key}
                  className={styles.templateBtn}
                  style={t.key === template.key ? { borderColor: 'var(--accent)' } : undefined}
                  aria-pressed={t.key === template.key}
                  onClick={() => applyTemplate(t)}
                >
                  {t.icon} {t.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className={styles.row}>
          <div className={styles.field} style={{ flex: '0 0 auto' }}>
            <span className={styles.fieldLabel}>Icon</span>
            <input
              className={`${styles.input} ${styles.iconInput}`}
              value={icon}
              onChange={(e) => setIcon(firstGrapheme(e.target.value))}
              aria-label="Icon (one emoji)"
            />
          </div>
          <div className={styles.field} style={{ flex: 1 }}>
            <span className={styles.fieldLabel}>Name</span>
            <input
              className={styles.input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. AI Research"
              aria-label="Name"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSave()
              }}
            />
          </div>
        </div>

        <div className={styles.quickIcons} role="group" aria-label="Quick icons">
          {QUICK_ICONS.map((q) => (
            <button
              key={q}
              type="button"
              className={`${styles.quickIcon} ${icon === q ? styles.quickIconOn : ''}`}
              onClick={() => setIcon(q)}
              aria-pressed={icon === q}
              aria-label={`Use ${q} as icon`}
            >
              {q}
            </button>
          ))}
        </div>

        <div className={styles.field}>
          <span className={styles.fieldLabel}>Color</span>
          <div className={styles.colorRow}>
            <button
              className={`${styles.swatch} ${!color ? styles.swatchOn : ''}`}
              style={{ background: 'var(--surface-3)' }}
              onClick={() => setColor(undefined)}
              title="Auto"
              aria-label="Auto color"
              aria-pressed={!color}
            />
            {PALETTE.map((c) => (
              <button
                key={c.hex}
                className={`${styles.swatch} ${color === c.hex ? styles.swatchOn : ''}`}
                style={{ background: c.hex }}
                onClick={() => setColor(c.hex)}
                title={c.name}
                aria-label={c.name}
                aria-pressed={color === c.hex}
              />
            ))}
          </div>
        </div>

        <div className={styles.field}>
          <span className={styles.fieldLabel}>Description</span>
          <textarea
            className={styles.textarea}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What's this workspace for?"
            aria-label="Description"
          />
        </div>

        <div className={styles.modalActions}>
          <button className={styles.cancelBtn} onClick={onClose}>
            Cancel
          </button>
          <button className={styles.primaryBtn} onClick={handleSave} disabled={!name.trim() || saving}>
            {saving ? 'Saving…' : editing ? 'Save' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  )
}
