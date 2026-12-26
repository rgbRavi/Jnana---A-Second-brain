// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The formatting toolbar and the live editor, for text typed in the templates dialog.

import { forwardRef, useImperativeHandle, useRef } from 'react'
import { flushSync } from 'react-dom'
import type { Note } from '../../types'
import { FormatToolbar } from '../editor/FormatToolbar'
import { LiveEditor, type LiveEditorHandle } from '../editor/LiveEditor'
import styles from './Templates.module.css'

// Neither place can import files, and a template can't hold a template.
export const BODY_HIDDEN = ['template', 'image', 'video', 'audio', 'document'] as const
/** A table has a field type of its own. */
export const LONG_TEXT_HIDDEN = [...BODY_HIDDEN, 'table'] as const

/** Makes a table cell that is being typed in hand over its text now. */
export function commitTyping(): void {
  const focused = document.activeElement as HTMLElement | null
  flushSync(() => focused?.blur())
  if (focused?.isConnected) focused.focus()
}

interface Props {
  value: string
  onChange: (v: string) => void
  ariaLabel: string
  notes: Note[]
  hiddenCommands: readonly string[]
  onCancel?: () => void
  autoFocus?: boolean
  tall?: boolean
}

/** Never put this inside a <label>: a click there presses the first button. */
export const RichText = forwardRef<LiveEditorHandle, Props>(function RichText({ tall, ...props }, ref) {
  const editorRef = useRef<LiveEditorHandle>(null)
  useImperativeHandle(ref, () => editorRef.current!)
  return (
    <div className={styles.rich}>
      <FormatToolbar editorRef={editorRef} menusBelow />
      <LiveEditor ref={editorRef} className={tall ? styles.richTall : styles.richText} {...props} />
    </div>
  )
})
