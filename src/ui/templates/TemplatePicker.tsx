// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { glassCard } from '../../lib/glass/glass'
import { useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { orderFor } from '../../core/templates/builtins'
import type { NoteTemplate } from '../../core/templates/template'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { useNoteTemplates } from '../../hooks/useNoteTemplates'
import { getWorkspaceScope } from '../../hooks/useWorkspaceScope'
import { useWorkspaces } from '../../hooks/useWorkspaces'
import { pluginRegistry } from '../../lib/pluginRegistry'
import { isChanged } from '../../core/templates/templateStore'
import { ContextMenu } from '../ContextMenu'
import { duplicateTemplate, exportTemplate, importTemplate, removeTemplate } from './templateActions'
import { openTemplates } from './templateUiStore'
import styles from './Templates.module.css'

const pluginName = (source: string) => {
  const id = source.slice('plugin:'.length)
  return pluginRegistry.get(id)?.name ?? id
}

export function TemplatePicker({ onChoose, onClose }: { onChoose: (t: NoteTemplate) => void; onClose: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number; t: NoteTemplate } | null>(null)
  // An open menu owns Esc.
  useEscapeKey(() => { if (!menu) onClose() })
  const fileRef = useRef<HTMLInputElement>(null)
  const templates = useNoteTemplates()
  const { allWorkspaces } = useWorkspaces()
  const [query, setQuery] = useState('')

  const scope = getWorkspaceScope()
  const q = query.trim().toLowerCase()
  const shown = orderFor(templates, allWorkspaces.find((w) => w.id === scope)?.template)
    .filter((t) => `${t.name} ${t.description}`.toLowerCase().includes(q))

  return (
    <div className={styles.view}>
      <div className={styles.header}>
        <h2 className={styles.title} id="templates-title">New from template</h2>
      </div>
      <div className={styles.body}>
        <input
          className={styles.input}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && shown[0]) {
              e.preventDefault()
              onChoose(shown[0])
            }
          }}
          placeholder="Search templates…"
          aria-label="Search templates"
          autoFocus
        />
        <ul className={styles.list} aria-label="Templates">
          {shown.map((t) => (
            <li key={t.id} className={styles.cardRow}>
              <button ref={glassCard}
                type="button"
                className={styles.card}
                onClick={() => onChoose(t)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu({ x: e.clientX, y: e.clientY, t })
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
                  e.preventDefault()
                  const r = e.currentTarget.getBoundingClientRect()
                  setMenu({ x: r.left, y: r.bottom + 4, t })
                }}
              >
                <span className={styles.icon} aria-hidden>{t.icon}</span>
                <span className={styles.cardText}>
                  <span className={styles.cardName}>{t.name}</span>
                  <span className={styles.cardDesc}>{t.description}</span>
                  {t.source.startsWith('plugin:') && <span className={styles.cardDesc}>From {pluginName(t.source)}</span>}
                </span>
              </button>
              <button
                type="button"
                className={styles.iconButton}
                title={`More for ${t.name}`}
                aria-label={`More for ${t.name}`}
                aria-haspopup="menu"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  setMenu({ x: r.left, y: r.bottom + 4, t })
                }}
              >
                <MoreHorizontal size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {!shown.length && <p className={styles.hint} role="status">No template matches.</p>}
      </div>
      <div className={styles.footer}>
        <div className={styles.footerLeft}>
          <button type="button" className={styles.secondary} onClick={() => openTemplates({ view: 'edit' })}>New</button>
          <button type="button" className={styles.secondary} onClick={() => fileRef.current?.click()}>Import</button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            aria-label="Template file"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void importTemplate(file)
            }}
          />
        </div>
        <button type="button" className={styles.secondary} onClick={onClose}>Close</button>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            ...(menu.t.source.startsWith('plugin:') ? [] : [{ label: 'Edit', onClick: () => openTemplates({ view: 'edit', template: menu.t }) }]),
            { label: 'Duplicate', onClick: () => void duplicateTemplate(menu.t) },
            { label: 'Export', onClick: () => void exportTemplate(menu.t) },
            ...(isChanged(menu.t.id)
              ? [{ label: 'Reset to default', danger: true, separator: true, onClick: () => void removeTemplate(menu.t) }]
              : menu.t.source === 'user'
                ? [{ label: 'Delete', danger: true, separator: true, onClick: () => void removeTemplate(menu.t) }]
                : []),
          ]}
        />
      )}
    </div>
  )
}
