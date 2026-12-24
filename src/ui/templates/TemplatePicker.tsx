// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useState } from 'react'
import { orderFor } from '../../core/templates/builtins'
import type { NoteTemplate } from '../../core/templates/template'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { useNoteTemplates } from '../../hooks/useNoteTemplates'
import { getWorkspaceScope } from '../../hooks/useWorkspaceScope'
import { useWorkspaces } from '../../hooks/useWorkspaces'
import styles from './Templates.module.css'

export function TemplatePicker({ onChoose, onClose }: { onChoose: (t: NoteTemplate) => void; onClose: () => void }) {
  useEscapeKey(onClose)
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
            <li key={t.id}>
              <button type="button" className={styles.card} onClick={() => onChoose(t)}>
                <span className={styles.icon} aria-hidden>{t.icon}</span>
                <span className={styles.cardText}>
                  <span className={styles.cardName}>{t.name}</span>
                  <span className={styles.cardDesc}>{t.description}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!shown.length && <p className={styles.hint} role="status">No template matches.</p>}
      </div>
      <div className={styles.footer}>
        <button type="button" className={styles.secondary} onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
