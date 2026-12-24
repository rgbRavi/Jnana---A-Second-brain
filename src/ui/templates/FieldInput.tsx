// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The control for one answer, with its label.

import { useId } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { X } from 'lucide-react'
import { importMedia } from '../../core/media'
import { basenameOf, classifyFile, MEDIA_EXTENSIONS } from '../../core/media/classify'
import { LIMITS, type FieldValue, type TemplateField } from '../../core/templates/template'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { SettingSelect } from '../settings/SettingControls'
import { NotePicker } from './NotePicker'
import styles from './Templates.module.css'

interface Props {
  field: TemplateField
  value: FieldValue | undefined
  onChange: (v: FieldValue | undefined) => void
  notes: Note[]
  autoFocus?: boolean
}

export function FieldInput({ field, value, onChange, notes, autoFocus }: Props) {
  const id = useId()
  const labelId = `${id}-label`
  const { type, label } = field
  const scalar = typeof value === 'object' ? '' : (value ?? '')

  // shortcut: a file picked and then not used stays in assets; sweep unreferenced assets if that adds up.
  const pickFile = async () => {
    try {
      const path = await open({ multiple: false, filters: [{ name: 'PDF, image, audio or video', extensions: Object.values(MEDIA_EXTENSIONS).flat() }] })
      if (typeof path !== 'string') return
      const name = basenameOf(path)
      const kind = classifyFile(name)
      if (!kind || kind === 'document') return void toast.error('Pick a PDF, image, audio or video file.')
      onChange({ file: await importMedia(path, ''), name })
    } catch (e) {
      toast.error(`Couldn't add the file: ${e}`)
    }
  }

  const chosen = (text: string) => (
    <span className={styles.chosen}>
      <span className={styles.chosenName}>{text}</span>
      <button type="button" className={styles.iconButton} title={`Clear ${label}`} aria-label={`Clear ${label}`} onClick={() => onChange(undefined)}>
        <X size={14} aria-hidden />
      </button>
    </span>
  )

  const control = () => {
    if (type === 'choice') {
      return (
        <SettingSelect
          id={id}
          labelledBy={labelId}
          value={String(scalar)}
          onChange={(v) => onChange(v || undefined)}
          options={[{ value: '', label: '—' }, ...(field.options ?? []).map((o) => ({ value: o, label: o }))]}
        />
      )
    }
    if (type === 'note') {
      return value && typeof value === 'object' && 'noteId' in value
        ? chosen(value.title)
        : <NotePicker notes={notes} ariaLabel={label} onPick={(n) => onChange({ noteId: n.id, title: n.title })} />
    }
    if (type === 'file') {
      return value && typeof value === 'object' && 'file' in value
        ? chosen(value.name)
        : <button type="button" id={id} className={styles.secondary} aria-labelledby={`${labelId} ${id}`} autoFocus={autoFocus} onClick={() => void pickFile()}>Choose file…</button>
    }
    return (
      <input
        id={id}
        className={styles.input}
        type={type}
        value={scalar}
        placeholder="—"
        maxLength={type === 'text' ? LIMITS.answer : undefined}
        aria-required={field.required}
        autoFocus={autoFocus}
        onChange={(e) => {
          const v = e.target.value
          if (type !== 'number') return onChange(v || undefined)
          onChange(v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v))
        }}
      />
    )
  }

  return (
    <div className={styles.field}>
      <label className={styles.label} id={labelId} htmlFor={id}>
        {label}
        {field.required && <span className={styles.required} aria-hidden> *</span>}
      </label>
      {control()}
    </div>
  )
}
