// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { glassFloat } from '../../lib/glass/glass'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Link2, Quote } from 'lucide-react'
import type { FormatKind } from '../../core/markdown/format'
import { COLOR_PALETTE } from '../../core/markdown/colors'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import type { LiveEditorHandle } from './LiveEditor'
import styles from './FormatToolbar.module.css'

interface Props {
  editorRef: RefObject<LiveEditorHandle | null>
  disabled?: boolean
  /** The colour menus open downwards. */
  menusBelow?: boolean
}

type ButtonDef = { kind: FormatKind; label: ReactNode; title: string; style?: CSSProperties }

const BUTTONS: ButtonDef[] = [
  { kind: 'bold', label: 'B', title: 'Bold', style: { fontWeight: 700 } },
  { kind: 'italic', label: 'I', title: 'Italic', style: { fontStyle: 'italic' } },
  { kind: 'strike', label: 'S', title: 'Strikethrough', style: { textDecoration: 'line-through' } },
  { kind: 'code', label: '</>', title: 'Inline code' },
  { kind: 'h1', label: 'H1', title: 'Heading 1' },
  { kind: 'h2', label: 'H2', title: 'Heading 2' },
  { kind: 'ul', label: '•', title: 'Bullet list' },
  { kind: 'ol', label: '1.', title: 'Numbered list' },
  { kind: 'quote', label: <Quote size={15} />, title: 'Quote' },
  { kind: 'codeblock', label: '{ }', title: 'Code block' },
  { kind: 'link', label: <Link2 size={15} />, title: 'Link' },
]

export const ALIGN_BUTTONS: ButtonDef[] = [
  { kind: 'alignLeft', label: <AlignLeft size={15} />, title: 'Align left' },
  { kind: 'alignCenter', label: <AlignCenter size={15} />, title: 'Align centre' },
  { kind: 'alignRight', label: <AlignRight size={15} />, title: 'Align right' },
  { kind: 'alignJustify', label: <AlignJustify size={15} />, title: 'Justify' },
]

/** A row of markdown formatting buttons that wrap/prefix the live editor's
 *  current selection (see core/markdown/format.ts) — shared by NoteCreator,
 *  NoteItem's edit mode, and NoteModal's edit mode. */
export function FormatToolbar({ editorRef, disabled, menusBelow }: Props) {
  return (
    <div className={styles.toolbar}>
      <FormatButtons buttons={BUTTONS} editorRef={editorRef} disabled={disabled} />
      <SwatchDropdown
        title="Text colour"
        glyph={<span className={styles.colorGlyph} aria-hidden="true">A</span>}
        onPick={(color) => editorRef.current?.applyColorAtSelection(color)}
        disabled={disabled}
        below={menusBelow}
      />
      <SwatchDropdown
        title="Highlight"
        glyph={<span className={styles.highlightGlyph} aria-hidden="true">A</span>}
        onPick={(color) => editorRef.current?.applyHighlightAtSelection(color)}
        disabled={disabled}
        below={menusBelow}
      />
    </div>
  )
}

/** Paragraph alignment (left / centre / right / justify) for the selected
 *  lines — its own row so the Note tools rail can give it an Alignment section. */
export function AlignToolbar({ editorRef, disabled }: Props) {
  return (
    <div className={styles.toolbar}>
      <FormatButtons buttons={ALIGN_BUTTONS} editorRef={editorRef} disabled={disabled} />
    </div>
  )
}

function FormatButtons({ buttons, editorRef, disabled }: Props & { buttons: ButtonDef[] }) {
  return buttons.map((b) => (
    <button
      key={b.kind}
      type="button"
      className={styles.btn}
      style={b.style}
      title={b.title}
      aria-label={b.title}
      disabled={disabled}
      onClick={() => editorRef.current?.applyFormatAtSelection(b.kind)}
    >
      {b.label}
    </button>
  ))
}

interface SwatchDropdownProps {
  title: string
  glyph: ReactNode
  onPick: (color: string) => void
  disabled?: boolean
  below?: boolean
}

/** A colour-swatch dropdown — the curated palette plus a native custom-colour
 *  picker. `onPick` receives a palette name or a raw `#hex` (both understood by
 *  colors.ts). Closes on pick, Escape, or an outside press. Shared by the text-
 *  colour and highlight buttons. */
function SwatchDropdown({ title, glyph, onPick, disabled, below }: SwatchDropdownProps) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  const pick = (color: string) => {
    onPick(color)
    setOpen(false)
  }

  return (
    <div className={below ? `${styles.colorWrap} ${styles.colorWrapBelow}` : styles.colorWrap} ref={wrapRef}>
      <button
        type="button"
        className={styles.btn}
        title={title}
        aria-label={title}
        disabled={disabled}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {glyph}
      </button>
      {open && <Palette onPick={pick} onClose={() => setOpen(false)} below={below} />}
    </div>
  )
}

// Mounted only while open: an `onTop` Escape hook that stayed mounted would swallow every Esc.
function Palette({ onPick, onClose, below }: { onPick: (color: string) => void; onClose: () => void; below?: boolean }) {
  useEscapeKey(onClose, { onTop: true })
  return (
    <div ref={glassFloat} className={below ? `${styles.palette} ${styles.paletteBelow}` : styles.palette} role="menu">
      {COLOR_PALETTE.map((c) => (
        <button
          key={c.name}
          type="button"
          className={styles.swatch}
          style={{ background: c.hex }}
          title={c.label}
          aria-label={c.label}
          onClick={() => onPick(c.name)}
        />
      ))}
      {/* Custom colour — a directly-styled native picker (no opacity-0
          overlay, which didn't reliably forward clicks in the webview). The
          token accepts a raw #hex (see colors.ts). `change` fires once, on
          commit, so it applies + closes exactly once. */}
      <input
        type="color"
        className={styles.customSwatch}
        title="Custom colour…"
        aria-label="Custom colour"
        onChange={(e) => onPick(e.currentTarget.value)}
      />
    </div>
  )
}
