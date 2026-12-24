// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useId, useState } from 'react'
import { isPlaceholderTitle } from '../../core/markdown/wikilinks'
import { getActiveVaultId } from '../../hooks/useVaults'
import { noteDisplayTitle } from '../../lib/noteTypes'
import { DEFAULT_VAULT_ID, type Note } from '../../types'
import styles from './Templates.module.css'

/** A searchable chooser of the active vault's notes. */
export function NotePicker({ notes, onPick, ariaLabel }: { notes: Note[]; onPick: (n: Note) => void; ariaLabel: string }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
  const vault = getActiveVaultId()
  const q = query.trim().toLowerCase()
  const matches = open
    ? notes
        .filter((n) => (n.vaultId ?? DEFAULT_VAULT_ID) === vault && !isPlaceholderTitle(n.title))
        .filter((n) => noteDisplayTitle(n).toLowerCase().includes(q))
        .slice(0, 8)
    : []

  const pick = (n: Note) => {
    onPick(n)
    setQuery('')
    setOpen(false)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((i) => (matches.length ? (i + step + matches.length) % matches.length : 0))
    } else if (e.key === 'Enter') {
      // Never submit the form from here.
      e.preventDefault()
      if (matches[active]) pick(matches[active])
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      setOpen(false)
    }
  }

  return (
    <div className={styles.picker}>
      <input
        className={styles.input}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={matches.length > 0}
        aria-controls={listId}
        aria-activedescendant={matches[active] ? `${listId}-${active}` : undefined}
        value={query}
        placeholder="Search notes…"
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0) }}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {matches.length > 0 && (
        <div className={styles.options} role="listbox" id={listId} aria-label={ariaLabel}>
          {matches.map((n, i) => (
            <div
              key={n.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`${styles.option} ${i === active ? styles.optionActive : ''}`}
              // preventDefault keeps the input's blur from closing the list first
              onMouseDown={(e) => { e.preventDefault(); pick(n) }}
            >
              {noteDisplayTitle(n)}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
