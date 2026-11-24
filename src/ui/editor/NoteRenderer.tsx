// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useCallback, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react'
import { PuzzleIcon } from 'lucide-react'
import type { Note } from '../../types'
import { getNoteType, subscribeNoteTypes, getNoteTypesVersion } from '../../lib/noteTypes'
import { pluginRegistry } from '../../lib/pluginRegistry'
import { setNoteKind, saveNote } from '../../core/notes'
import { resolveNoteByTitle } from '../../core/markdown/wikilinks'
import { useNotesContext } from '../../context/NotesContext'
import { getActiveVaultId } from '../../lib/activeVault'
import { eventBus } from '../../lib/eventBus'
import { showConfirmDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'
import { ContextMenu, type MenuItem } from '../ContextMenu'
import { ImageLightbox } from '../media/ImageLightbox'
import { noteMenuItems } from '../noteMenuItems'
import PluginErrorBoundary from '../PluginErrorBoundary'
import { MarkdownLite } from './MarkdownLite'
import MdStyles from './MarkdownLite.module.css'
import Styles from './NoteRenderer.module.css'

/** Re-render when the note-type registry changes (plugin enabled/disabled/loaded),
 *  so an open note swaps between its custom view and the markdown fallback live. */
function useNoteTypesVersion(): number {
  return useSyncExternalStore(subscribeNoteTypes, getNoteTypesVersion)
}

/**
 * Shown when a note has a `kind` but no plugin is registered for it — disabled,
 * uninstalled, or failed to load. Without this the note would render its raw
 * serialization (a wall of JSON) with nothing to explain why, so the placeholder
 * names the missing type and keeps the raw content one disclosure away, so the
 * data is never hidden from its owner.
 */
const NEWLINE = String.fromCharCode(10)

function MissingNoteType({ note, content }: { note: Note; content: string }) {
  /** Last resort when the plugin is gone for good: drop the `kind` so the note
   *  becomes ordinary markdown. JSON content is fenced so it stays readable (and
   *  copyable) instead of being mangled by the markdown renderer. */
  const convert = async () => {
    const ok = await showConfirmDialog({
      title: 'Convert to a markdown note?',
      message:
        `This note needs the plugin that provides "${note.kind}". Converting keeps its content but ` +
        `drops the special type, so the note works without the plugin — reinstalling it later won't ` +
        `restore the custom view.`,
      confirmLabel: 'Convert',
      danger: true,
    })
    if (!ok) return
    try {
      let next = content
      try {
        JSON.parse(content)
        next = ['```json', content, '```'].join(NEWLINE)
      } catch {
        /* not JSON — leave it as it is */
      }
      if (next !== content) await saveNote({ ...note, content: next, updatedAt: Date.now() })
      await setNoteKind(note.id, null)
      toast.success('Converted to a markdown note.')
    } catch (err) {
      toast.error('Could not convert: ' + String(err))
    }
  }

  return (
    <div className={Styles.missing}>
      <div className={Styles.missingHead}>
        <PuzzleIcon size={15} /> This note needs a plugin
      </div>
      <p className={Styles.missingHint}>
        It is a <span className={Styles.kind}>{note.kind}</span> note, and no loaded plugin provides
        that type. Enable or reinstall it in Settings → Plugins to see the note again.
      </p>
      <details className={Styles.raw}>
        <summary>Show raw content</summary>
        <pre>{content}</pre>
      </details>
      <button className={Styles.convert} onClick={() => void convert()}>
        Convert to a markdown note
      </button>
    </div>
  )
}

/** Re-encode a non-PNG image so the clipboard (which takes image/png) accepts it. */
async function toPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('could not encode PNG'))), 'image/png'),
  )
}

async function copyImage(src: string): Promise<void> {
  const res = await fetch(src)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const blob = await res.blob()
  const png = blob.type === 'image/png' ? blob : await toPng(blob)
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch (err) {
    toast.error('Could not copy: ' + String(err))
  }
}

interface MenuState {
  x: number
  y: number
  items: MenuItem[]
}

/**
 * Read-mode body of a markdown note with a right-click / context-key menu.
 * Wikilinks (resolved → the shared note menu, unresolved → Create note) and
 * images (lightbox, copy) get their own entries; Copy is always offered and
 * enabled only when there is a text selection. There is no edit callback on
 * NoteView, so no Edit entry. Keyboard: no keydown twin — the wrapper is not
 * focusable (a tabIndex would add a tab stop to every note), and Shift+F10 /
 * the Menu key already fire a `contextmenu` on the focused element.
 */
function ReadBody({ note, content, lazy, fullscreen }: { note: Note; content: string; lazy?: boolean; fullscreen?: boolean }) {
  const { notes } = useNotesContext()
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [lightbox, setLightbox] = useState<{ url: string; alt: string } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  const onContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    const el = e.target instanceof Element ? e.target : null
    // Native menu for text fields; and skip our own menu/lightbox, which are
    // portaled to <body> but still bubble through the React tree to here.
    if (!el || el.closest('input, textarea, [contenteditable]')) return
    if (!e.currentTarget.contains(el)) return
    e.preventDefault()

    const items: MenuItem[] = []
    const wikilink = el.closest<HTMLElement>(`.${MdStyles.wikilinkBtn}`)
    const img = el.closest('img')
    if (wikilink) {
      const title = (wikilink.textContent ?? '').trim()
      if (title) {
        const found = resolveNoteByTitle(title, notes, note.vaultId ?? getActiveVaultId())
        if (found) items.push(...noteMenuItems(found, { reveal: true }))
        else items.push({ label: 'Create note', onClick: () => eventBus.emit('wikilink:create', { title }) })
      }
    } else if (img) {
      const src = img.currentSrc || img.src
      const alt = img.alt
      items.push({ label: 'Open in lightbox', onClick: () => setLightbox({ url: src, alt }) })
      items.push({
        label: 'Copy image',
        onClick: () => {
          copyImage(src).catch((err: unknown) => toast.error('Could not copy the image: ' + String(err)))
        },
      })
    }

    const selected = window.getSelection()?.toString() ?? ''
    items.push({
      label: 'Copy',
      disabled: selected.length === 0,
      separator: items.length > 0,
      onClick: () => void copyText(selected),
    })
    setMenu({ x: e.clientX, y: e.clientY, items })
  }

  return (
    // display: contents keeps the wrapper out of the layout, so the markdown
    // body lays out exactly as it did when rendered bare.
    <div style={{ display: 'contents' }} onContextMenu={onContextMenu}>
      <MarkdownLite content={content} noteId={note.id} lazy={lazy} fullscreen={fullscreen} />
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={closeMenu} />}
      {lightbox && <ImageLightbox url={lightbox.url} alt={lightbox.alt} onClose={() => setLightbox(null)} />}
    </div>
  )
}

/**
 * The single read-mode choke-point for a note. If a plugin has registered a type
 * for `note.kind`, its `View` renders; otherwise this is exactly `<MarkdownLite>`
 * — so the fallback path is byte-identical for plain markdown notes. Every place
 * that used to render `<MarkdownLite content={note.content} …>` should go through
 * here so a custom-typed note never shows its raw JSON content.
 *
 * `content` overrides `note.content` when a caller has a live draft (e.g. the
 * editor's reading preview); it defaults to the saved content.
 */
export function NoteView({
  note,
  content,
  lazy,
  fullscreen,
}: {
  note: Note
  content?: string
  lazy?: boolean
  fullscreen?: boolean
}) {
  const version = useNoteTypesVersion()
  const def = getNoteType(note)
  if (def) {
    const View = def.View
    // Keyed on the registry version so reloading the plugin clears a stuck crash.
    return (
      <PluginErrorBoundary key={version} name={def.label} pluginId={pluginRegistry.pluginIdForNoteType(def.id)}>
        <View note={content != null ? { ...note, content } : note} />
      </PluginErrorBoundary>
    )
  }
  if (note.kind) {
    return <MissingNoteType note={note} content={content ?? note.content} />
  }
  return (
    <ReadBody
      note={note}
      content={content ?? note.content}
      lazy={lazy}
      fullscreen={fullscreen}
    />
  )
}

/**
 * The edit-mode choke-point for a *typed* note only. Renders the note type's
 * `Editor`. Callers first check `getNoteType(note)` and keep their existing
 * `<LiveEditor>` (plus toolbars, imperative ref, etc.) for plain notes — the CM6
 * editor path is untouched for the common case.
 */
export function NoteTypeEditor({
  note,
  value,
  onChange,
}: {
  note: Note
  value: string
  onChange: (next: string) => void
}) {
  const version = useNoteTypesVersion()
  const def = getNoteType(note)
  if (!def) return null
  const Editor = def.Editor
  return (
    <PluginErrorBoundary
      key={version}
      name={`${def.label} editor`}
      pluginId={pluginRegistry.pluginIdForNoteType(def.id)}
    >
      <Editor note={note} value={value} onChange={onChange} />
    </PluginErrorBoundary>
  )
}
