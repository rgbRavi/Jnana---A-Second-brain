// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useRef, useState } from 'react'
import { countSections, defaultAnswers, MAX_SECTIONS } from '../../core/templates/render'
import { isBlank } from '../../core/templates/tableAnswer'
import type { Answers, FieldValue, NoteTemplate, TemplateField } from '../../core/templates/template'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { showConfirmDialog } from '../../lib/dialog'
import { plural } from '../../lib/plural'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { FieldInput } from './FieldInput'
import styles from './Templates.module.css'

interface Props {
  template: NoteTemplate
  /** The fields to ask. */
  fields: TemplateField[]
  notes: Note[]
  onSubmit: (answers: Answers) => Promise<void>
  onBack: () => void
  submitLabel: string
}

export function TemplateForm({ template, fields, notes, onSubmit, onBack, submitLabel }: Props) {
  const [initial] = useState(() => defaultAnswers(fields, new Date()))
  const [answers, setAnswers] = useState(initial)
  const [missing, setMissing] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  // A ref, not state: a second click arrives before the re-render.
  const busyRef = useRef(false)
  const formRef = useRef<HTMLFormElement>(null)
  // Inserted text is never filled.
  const sections = submitLabel === 'Create' ? Math.min(countSections(template.body), MAX_SECTIONS) : 0

  const back = async () => {
    if (busyRef.current) return
    if (JSON.stringify(answers) !== JSON.stringify(initial)) {
      const ok = await showConfirmDialog({ title: 'Discard your answers?', confirmLabel: 'Discard', danger: true })
      if (!ok) return
    }
    onBack()
  }
  useEscapeKey(() => void back())

  const set = (key: string, value: FieldValue | undefined) => {
    setMissing((m) => m.filter((k) => k !== key))
    setAnswers((a) => {
      const next = { ...a }
      if (value === undefined) delete next[key]
      else next[key] = value
      return next
    })
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busyRef.current) return
    const empty = fields.filter((f) => f.required && isBlank(answers[f.key])).map((f) => f.key)
    setMissing(empty)
    if (empty.length) {
      formRef.current?.querySelector<HTMLElement>(`[data-field="${empty[0]}"] :is(input, button)`)?.focus()
      return
    }
    busyRef.current = true
    setBusy(true)
    try {
      await onSubmit(answers)
    } catch {
      toast.error("Couldn't make the note. Your answers are still here.")
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <form ref={formRef} className={styles.view} onSubmit={(e) => void submit(e)} noValidate>
      <div className={styles.header}>
        <h2 className={styles.title} id="templates-title">{template.icon} {template.name}</h2>
      </div>
      <div className={styles.body}>
        {fields.map((f, i) => (
          <div key={f.key} data-field={f.key}>
            <FieldInput field={f} value={answers[f.key]} onChange={(v) => set(f.key, v)} notes={notes} autoFocus={i === 0} />
            {missing.includes(f.key) && <p className={styles.error} role="alert">{f.label} is required.</p>}
          </div>
        ))}
        {sections > 0 && <p className={styles.hint}>If AI is on, it writes {plural(sections, 'section')} from these answers and any file you attach.</p>}
      </div>
      <div className={styles.footer}>
        <button type="button" className={styles.secondary} onClick={() => void back()}>Back</button>
        <button type="submit" className={styles.primary} disabled={busy}>{submitLabel}</button>
      </div>
    </form>
  )
}
