// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useGlass } from '../lib/glass/glass'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronRight } from 'lucide-react'
import { subscribeDialog, getDialog, resolveDialog, type ActiveDialog } from '../lib/dialog'
import styles from './DialogHost.module.css'

/** Renders the app-wide modal dialog (choice / prompt / confirm). Mount once near the root. */
export function DialogHost() {
  const dialog = useSyncExternalStore(subscribeDialog, getDialog, getDialog)
  const dialogRef = useRef<HTMLDivElement>(null)
  useGlass(dialogRef, 'float', !!dialog)

  useEffect(() => {
    if (!dialog) return
    // The key press that opened this dialog may still be on its way to the window, and must
    // not close it again. The capture phase was over by then, so `begun` never saw that press.
    let begun: KeyboardEvent | null = null
    const onCapture = (e: KeyboardEvent) => { begun = e }
    const onKey = (e: KeyboardEvent) => {
      if (e !== begun) return
      if (e.key === 'Escape') {
        resolveDialog(null)
        return
      }
      if (e.key !== 'Tab') return
      // Focus trap: keep Tab / Shift+Tab cycling within the dialog. (Focus is
      // returned to the pre-dialog element by lib/dialog's close(), which captures
      // it before autoFocus fires.)
      const root = dialogRef.current
      if (!root) return
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute('disabled') && el.tabIndex !== -1)
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement as HTMLElement | null
      if (e.shiftKey && (active === first || !root.contains(active))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !root.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onCapture, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onCapture, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [dialog])

  if (!dialog) return null

  return (
    <div data-fx-overlay
      className={styles.overlay}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) resolveDialog(null)
      }}
    >
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={dialog.title}
      >
        <div className={styles.header}>
          <h2 className={styles.title}>{dialog.title}</h2>
          {dialog.message && <p className={styles.message}>{dialog.message}</p>}
        </div>

        {dialog.kind === 'choice' && <ChoiceBody dialog={dialog} />}
        {dialog.kind === 'prompt' && <PromptBody key={dialog.id} dialog={dialog} />}
        {dialog.kind === 'confirm' && <ConfirmBody dialog={dialog} />}
      </div>
    </div>
  )
}

function ChoiceBody({ dialog }: { dialog: Extract<ActiveDialog, { kind: 'choice' }> }) {
  return (
    <>
      <div className={styles.options}>
        {dialog.options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`${styles.option} ${opt.primary ? styles.optionPrimary : ''}`}
            onClick={() => resolveDialog(opt.value)}
            autoFocus={opt.primary}
          >
            {opt.icon && (
              <span className={styles.optionIcon} aria-hidden="true">
                {opt.icon}
              </span>
            )}
            <span className={styles.optionText}>
              <span className={styles.optionLabel}>{opt.label}</span>
              {opt.description && <span className={styles.optionDesc}>{opt.description}</span>}
            </span>
            <span className={styles.optionArrow} aria-hidden="true">
              <ChevronRight size={16} />
            </span>
          </button>
        ))}
      </div>
      <div className={styles.footer}>
        <button type="button" className={styles.cancel} onClick={() => resolveDialog(null)}>
          {dialog.cancelLabel ?? 'Cancel'}
        </button>
      </div>
    </>
  )
}

function PromptBody({ dialog }: { dialog: Extract<ActiveDialog, { kind: 'prompt' }> }) {
  const [value, setValue] = useState(dialog.defaultValue ?? '')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const submit = () => {
    const trimmed = value.trim()
    resolveDialog(trimmed ? trimmed : null)
  }

  return (
    <>
      <input
        ref={inputRef}
        className={styles.input}
        type="text"
        value={value}
        placeholder={dialog.placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            submit()
          }
        }}
      />
      <div className={styles.footer}>
        <button type="button" className={styles.cancel} onClick={() => resolveDialog(null)}>
          {dialog.cancelLabel ?? 'Cancel'}
        </button>
        <button type="button" className={styles.confirm} onClick={submit} disabled={!value.trim()}>
          {dialog.confirmLabel ?? 'OK'}
        </button>
      </div>
    </>
  )
}

function ConfirmBody({ dialog }: { dialog: Extract<ActiveDialog, { kind: 'confirm' }> }) {
  return (
    <div className={styles.footer}>
      <button type="button" className={styles.cancel} onClick={() => resolveDialog(null)}>
        {dialog.cancelLabel ?? 'Cancel'}
      </button>
      <button
        type="button"
        className={`${styles.confirm} ${dialog.danger ? styles.confirmDanger : ''}`}
        onClick={() => resolveDialog('confirm')}
        autoFocus
      >
        {dialog.confirmLabel ?? 'Confirm'}
      </button>
    </div>
  )
}
