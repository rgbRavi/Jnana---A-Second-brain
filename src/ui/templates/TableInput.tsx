// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The grid for a table answer. Not the note's grid: a field's columns are fixed.

import { useRef } from 'react'
import { flushSync } from 'react-dom'
import { X } from 'lucide-react'
import { pasteCells } from '../../core/templates/tableAnswer'
import { LIMITS, type TableAnswer } from '../../core/templates/template'
import { toast } from '../../lib/toast'
import styles from './Templates.module.css'

interface Props {
  label: string
  columns: string[]
  value: TableAnswer | undefined
  onChange: (v: TableAnswer | undefined) => void
  autoFocus?: boolean
}

export function TableInput({ label, columns, value, onChange, autoFocus }: Props) {
  const rows = value?.rows ?? []
  // Saved cells stay under the names they were typed under.
  const shown = rows.length ? value!.columns : columns
  const tableRef = useRef<HTMLTableElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const emit = (next: string[][]) => onChange(next.length ? { columns: shown, rows: next } : undefined)

  const addRow = () => {
    flushSync(() => emit([...rows, shown.map(() => '')]))
    tableRef.current?.querySelector<HTMLElement>('tbody tr:last-child textarea')?.focus()
  }
  const removeRow = (r: number) => {
    flushSync(() => emit(rows.filter((_, i) => i !== r)))
    addRef.current?.focus() // the focused button is gone
  }
  const paste = (e: React.ClipboardEvent, r: number, c: number) => {
    const next = pasteCells(rows, shown.length, r, c, e.clipboardData.getData('text/plain'))
    if (!next) return
    e.preventDefault()
    emit(next.rows)
    if (next.cut) toast.info("Some of the pasted cells didn't fit.")
  }

  return (
    <>
      <div className={styles.tableScroll}>
        <table ref={tableRef} className={styles.table} aria-label={label}>
          <thead>
            <tr>
              {shown.map((column, c) => <th key={c}>{column}</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {shown.map((column, c) => (
                  <td key={c}>
                    <textarea
                      className={styles.input}
                      rows={1}
                      maxLength={LIMITS.cell}
                      aria-label={`${column}, row ${r + 1}`}
                      value={row[c] ?? ''}
                      autoFocus={autoFocus && r === 0 && c === 0}
                      onChange={(e) => emit(rows.map((x, i) => (i === r ? shown.map((_, j) => (j === c ? e.target.value : x[j] ?? '')) : x)))}
                      onPaste={(e) => paste(e, r, c)}
                    />
                  </td>
                ))}
                <td>
                  <button type="button" className={styles.iconButton} title={`Remove row ${r + 1}`} aria-label={`Remove row ${r + 1}`} onClick={() => removeRow(r)}>
                    <X size={14} aria-hidden />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button ref={addRef} type="button" className={styles.secondary} disabled={rows.length >= LIMITS.rows} autoFocus={autoFocus && !rows.length} onClick={addRow}>Add row</button>
    </>
  )
}
