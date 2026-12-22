// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The virtual folder tree for one vault — the body of the file explorer. Groups
// the active vault's in-memory notes (from NotesContext) by their `folderId`, so
// no per-folder IPC is needed and drag-into-folder is instantly reactive.
// Folder/note names are edited INLINE (no dialogs) — double-click or the
// right-click menu swaps the label for an input. Everything draggable is POINTER
// events (the Tauri webview swallows native HTML5 DnD — same as Canvas / TabStrip),
// hit-testing rows via elementFromPoint + `data-folder-drop`. A folder's drop
// target is its whole BLOCK (header row + everything listed inside it), so
// dropping onto one of its notes files the note into that folder.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useNotesContext } from '../../context/NotesContext'
import {
  useFolders,
  useFolderExpansion,
  toggleFolderExpanded,
  setFolderExpanded,
  buildFolderTree,
  descendantFolderIds,
  type FolderNode,
} from '../../hooks/useFolders'
import { createFolder, saveFolder, deleteFolder, moveFolder, setNoteFolder } from '../../core/folders'
import { eventBus } from '../../lib/eventBus'
import { toast } from '../../lib/toast'
import { showChoiceDialog } from '../../lib/dialog'
import { log } from '../../lib/logger'
import { ContextMenu, type MenuItem } from '../ContextMenu'
import { startAgentFrom } from '../agents/startAgentFrom'
import { noteMenuItems } from '../noteMenuItems'
import { DEFAULT_VAULT_ID, type Folder, type Note } from '../../types'
import { CANVAS_NOTE_KIND } from '../../plugins/canvas'
import { EMPTY_CANVAS_CONTENT } from '../../plugins/canvas/canvasNote'
import { Folder as FolderIcon, FolderClock, FolderOpen, FileText, ChevronRight, Plus } from 'lucide-react'
import { hitTestDrop, getTabDrag, setTabDrag, type TabDropTarget } from '../../views/notes/working/tabDrag'
import { openNoteInWorking, openNoteInWorkingAt, splitWorkingBeside } from '../../views/notes/working/useWorkingLayout'
import { useLinkRename } from '../../hooks/useLinkRename'
import { addWorkspaceNote, listNoteWorkspaceIds } from '../../core/workspaces'
import { isReviewFolder, reviewDaysLeft } from '../../core/agentRuns'
import { isRunActive } from '../../core/ai/agent/runManager'
import { useAgentRuns } from '../../hooks/useAgentRuns'
import { ReviewNotes, approveFolder, discardFolder, APPROVE_WAIT } from '../agents/ReviewNotes'
import styles from './FolderTree.module.css'

interface DragState {
  kind: 'note' | 'folder'
  id: string
  label: string
  x: number
  y: number
  /** The `data-folder-drop` value under the pointer ('root' | folder id). */
  over: string | null
  /** A note over a Desk pane (tab index resolved) … */
  pane?: TabDropTarget | null
  /** … or over the empty Desk. */
  desk?: boolean
  /** … or over a workspace page. */
  ws?: WorkspaceDrop | null
}

// ─── Workspace drop targets ─────────────────────────────
// A workspace page marks itself `data-workspace-drop={id}` and carries a
// `data-drop-label` for the confirmation toast. The hovered target gets a
// `data-drop-active` attribute (styled by the workspace CSS) during a drag.

interface WorkspaceDrop {
  workspaceId: string
  label: string
}

function workspaceDropOf(el: HTMLElement): WorkspaceDrop | null {
  const { workspaceDrop, dropLabel = '' } = el.dataset
  return workspaceDrop ? { workspaceId: workspaceDrop, label: dropLabel } : null
}

let markedDrop: HTMLElement | null = null
function markWorkspaceDrop(el: HTMLElement | null): void {
  if (el === markedDrop) return
  markedDrop?.removeAttribute('data-drop-active')
  el?.setAttribute('data-drop-active', '')
  markedDrop = el
}

/** Add a note to a workspace. The insert is idempotent Rust-side; the toast says which. */
async function dropIntoWorkspace(noteId: string, drop: WorkspaceDrop): Promise<void> {
  try {
    const already = (await listNoteWorkspaceIds(noteId)).includes(drop.workspaceId)
    if (!already) await addWorkspaceNote(drop.workspaceId, noteId)
    toast.success(already ? `Already in “${drop.label}”.` : `Added to “${drop.label}”.`)
  } catch (e) {
    log.error('Failed to add note to workspace', e)
    toast.error('Could not add the note to the workspace.')
  }
}

/** Per-level indent (px) — wide enough for the folder thread's branch ticks. */
const INDENT = 16

interface MenuState {
  x: number
  y: number
  items: MenuItem[]
}

/** Which row is being inline-renamed. */
interface EditState {
  kind: 'folder' | 'note'
  id: string
}

// ─── Reveal request (module store) ──────────────────────
// Set by FileExplorer on `explorer:reveal`; held until a mounted tree consumes
// it, since the tree may not exist yet when the explorer was collapsed.
let pendingReveal: string | null = null
const revealListeners = new Set<() => void>()

/** `id` is a note's or a folder's. */
export function requestReveal(id: string | null): void {
  pendingReveal = id
  revealListeners.forEach((l) => l())
}

function usePendingReveal(): string | null {
  return useSyncExternalStore(
    (l) => {
      revealListeners.add(l)
      return () => revealListeners.delete(l)
    },
    () => pendingReveal,
    () => pendingReveal,
  )
}

export function FolderTree({ vaultId }: { vaultId: string }) {
  const { notes, create, update, remove } = useNotesContext()
  const offerLinkRename = useLinkRename()
  const { folders: allFolders } = useFolders()
  const expanded = useFolderExpansion()
  const revealId = usePendingReveal()
  useAgentRuns() // review-folder Approve enables when its run ends
  const [flashId, setFlashId] = useState<string | null>(null)

  // Consume a reveal: open every ancestor folder, then flash + scroll to the row.
  useEffect(() => {
    if (!revealId) return
    const note = notes.find((n) => n.id === revealId)
    const target = note ? undefined : allFolders.find((f) => f.id === revealId)
    if (!note && !target) return // still loading — keep it pending
    requestReveal(null)
    if ((note?.vaultId ?? target?.vaultId ?? DEFAULT_VAULT_ID) !== vaultId) {
      toast.info(`That ${note ? 'note' : 'folder'} is in another vault.`)
      return
    }
    let folder = target ?? (note?.folderId ? allFolders.find((f) => f.id === note.folderId) : undefined)
    while (folder) {
      setFolderExpanded(folder.id, true)
      const parentId: string | null = folder.parentId
      folder = parentId ? allFolders.find((f) => f.id === parentId) : undefined
    }
    setFlashId(revealId)
  }, [revealId, notes, allFolders, vaultId])

  useEffect(() => {
    if (!flashId) return
    document
      .querySelector(`:is([data-note-row], [data-anchor="folder"])[data-anchor-key="${CSS.escape(flashId)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
    const t = window.setTimeout(() => setFlashId(null), 1600)
    return () => window.clearTimeout(t)
  }, [flashId])

  const [drag, setDrag] = useState<DragState | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [editing, setEditing] = useState<EditState | null>(null)
  const [draft, setDraft] = useState('')
  const dragRef = useRef<DragState | null>(null)
  dragRef.current = drag

  // Scope to the active vault.
  const folders = useMemo(() => allFolders.filter((f) => f.vaultId === vaultId), [allFolders, vaultId])
  const tree = useMemo(() => buildFolderTree(folders), [folders])

  const notesByFolder = useMemo(() => {
    const map = new Map<string | null, Note[]>()
    for (const n of notes) {
      if ((n.vaultId ?? DEFAULT_VAULT_ID) !== vaultId) continue
      const key = n.folderId ?? null
      const arr = map.get(key) ?? []
      arr.push(n)
      map.set(key, arr)
    }
    for (const arr of map.values()) arr.sort((a, b) => a.title.localeCompare(b.title))
    return map
  }, [notes, vaultId])

  const openNote = useCallback((note: Note) => {
    eventBus.emit('note:navigate', note)
  }, [])

  // ─── Inline rename ────────────────────────────────────

  const beginEdit = useCallback((kind: 'folder' | 'note', id: string, current: string) => {
    setEditing({ kind, id })
    setDraft(current)
  }, [])

  const commitEdit = useCallback(async () => {
    const target = editing
    if (!target) return
    const name = draft.trim()
    setEditing(null)
    if (!name) return
    try {
      if (target.kind === 'folder') {
        const folder = allFolders.find((f) => f.id === target.id)
        if (folder && name !== folder.name) {
          await saveFolder({ ...folder, name, updatedAt: Date.now() })
        }
      } else {
        const note = notes.find((n) => n.id === target.id)
        if (note && name !== note.title) {
          await update(note.id, name, note.content)
          void offerLinkRename(note.id, note.title, name)
        }
      }
    } catch (e) {
      log.error('Inline rename failed', e)
      toast.error('Could not rename')
    }
  }, [editing, draft, allFolders, notes, update, offerLinkRename])

  const cancelEdit = useCallback(() => setEditing(null), [])

  // ─── Folder actions ───────────────────────────────────

  const handleNewFolder = useCallback(
    async (parentId: string | null) => {
      // Create immediately with a default name, then drop straight into inline
      // edit — no dialog. The row appears on the folder:changed refresh.
      const folder = createFolder(vaultId, 'New Folder', parentId)
      try {
        await saveFolder(folder)
        if (parentId) setFolderExpanded(parentId, true)
        beginEdit('folder', folder.id, folder.name)
      } catch (e) {
        log.error('Failed to create folder', e)
        toast.error('Could not create folder')
      }
    },
    [vaultId, beginEdit],
  )

  const handleDelete = useCallback(
    async (folder: Folder) => {
      const affectedFolders = [folder.id, ...descendantFolderIds(folders, folder.id)]
      const affectedSet = new Set(affectedFolders)
      const containedNotes = notes.filter((n) => n.folderId && affectedSet.has(n.folderId))

      const choice = await showChoiceDialog({
        title: `Delete "${folder.name}"?`,
        message:
          containedNotes.length > 0
            ? `This folder holds ${containedNotes.length} note(s)${
                affectedFolders.length > 1 ? ` across ${affectedFolders.length} folders` : ''
              }.`
            : 'This folder is empty.',
        options: [
          {
            value: 'folder',
            label: 'Delete folder only',
            description: 'Notes move to Unfiled — nothing is lost.',
            primary: true,
          },
          {
            value: 'folder-notes',
            label: 'Delete folder + notes',
            description: 'Deletes the folder and moves every note inside it to Trash.',
            icon: '⚠️',
          },
        ],
      })
      if (!choice) return
      try {
        if (choice === 'folder-notes') {
          for (const n of containedNotes) await remove(n.id, { confirm: false })
        }
        await deleteFolder(folder.id)
      } catch (e) {
        log.error('Failed to delete folder', e)
        toast.error('Could not delete folder')
      }
    },
    [folders, notes, remove],
  )

  const handleNewNote = useCallback(
    async (folderId: string | null, kind?: string) => {
      try {
        const isCanvas = kind === CANVAS_NOTE_KIND
        const note = await create(
          isCanvas ? 'Canvas' : 'Untitled',
          isCanvas ? EMPTY_CANVAS_CONTENT : '',
          undefined,
          [],
          kind,
        )
        await setNoteFolder(note.id, folderId, vaultId)
        if (folderId) setFolderExpanded(folderId, true)
        // A canvas is edited on its board, not by renaming its tree label — open it.
        if (isCanvas) openNote(note)
        else beginEdit('note', note.id, note.title)
      } catch (e) {
        log.error('Failed to create note in folder', e)
        toast.error('Could not create note')
      }
    },
    [create, vaultId, beginEdit, openNote],
  )

  const folderMenu = useCallback(
    (folder: Folder): MenuItem[] => [
      { label: 'New note here', onClick: () => void handleNewNote(folder.id) },
      { label: 'New canvas here', onClick: () => void handleNewNote(folder.id, CANVAS_NOTE_KIND) },
      { label: 'New sub-folder', onClick: () => void handleNewFolder(folder.id) },
      { label: 'Rename', onClick: () => beginEdit('folder', folder.id, folder.name) },
      {
        label: 'Run an agent on this folder…',
        onClick: () =>
          void startAgentFrom({
            kind: 'folder',
            folderId: folder.id,
            folderName: folder.name,
            notes: notes.filter((n) => n.folderId === folder.id),
          }),
      },
      { label: 'Delete', danger: true, separator: true, onClick: () => void handleDelete(folder) },
    ],
    [handleNewNote, handleNewFolder, handleDelete, beginEdit, notes],
  )

  // Right-click on the empty/root area (not on a row) → root-level create menu.
  const rootMenu = useCallback(
    (): MenuItem[] => [
      { label: 'New folder', onClick: () => void handleNewFolder(null) },
      { label: 'New note', onClick: () => void handleNewNote(null) },
      { label: 'New canvas', onClick: () => void handleNewNote(null, CANVAS_NOTE_KIND) },
    ],
    [handleNewFolder, handleNewNote],
  )

  const noteMenu = useCallback(
    (note: Note): MenuItem[] =>
      noteMenuItems(note, {
        reveal: false,
        onOpen: () => openNote(note),
        onRename: () => beginEdit('note', note.id, note.title),
        onRemoveFromFolder: async () => {
          try {
            await setNoteFolder(note.id, null, vaultId)
          } catch (e) {
            log.error('Failed to remove note from folder', e)
            toast.error('Could not remove note from folder')
          }
        },
        onDelete: () => void remove(note.id),
      }),
    [openNote, beginEdit, remove, vaultId],
  )

  // ─── Pointer drag (note→folder, folder→folder) ────────

  const startDrag = useCallback(
    (kind: 'note' | 'folder', id: string, label: string, e: React.PointerEvent) => {
      if (e.button !== 0 || editing) return
      const startX = e.clientX
      const startY = e.clientY
      let armed = false

      const move = (ev: PointerEvent) => {
        if (!armed) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return
          armed = true
        }
        const el = document.elementFromPoint(ev.clientX, ev.clientY)
        const dropEl = el?.closest('[data-folder-drop]') as HTMLElement | null
        // A note can also be dropped onto a Desk pane (or its empty desk).
        const pane = kind === 'note' && !dropEl ? hitTestDrop(ev.clientX, ev.clientY) : null
        const desk = kind === 'note' && !dropEl && !pane && !!el?.closest('[data-working-drop]')
        if (pane || getTabDrag()) {
          setTabDrag(pane ? { noteId: id, fromGroup: '', title: label, x: ev.clientX, y: ev.clientY, target: pane, external: true } : null)
        }
        // … or onto a workspace page (adds membership).
        const wsEl =
          kind === 'note' && !dropEl && !pane && !desk
            ? (el?.closest('[data-workspace-drop]') as HTMLElement | null)
            : null
        markWorkspaceDrop(wsEl)
        const ws = wsEl ? workspaceDropOf(wsEl) : null
        setDrag({ kind, id, label, x: ev.clientX, y: ev.clientY, over: dropEl?.dataset.folderDrop ?? null, pane, desk, ws })
      }
      const up = async () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        const state = dragRef.current
        setDrag(null)
        if (getTabDrag()) setTabDrag(null)
        markWorkspaceDrop(null)
        if (!state || !armed) return
        if (state.pane?.side) splitWorkingBeside(state.id, state.pane.side, state.pane.groupId)
        else if (state.pane) openNoteInWorkingAt(state.id, state.pane.groupId, state.pane.index)
        else if (state.desk) openNoteInWorking(state.id)
        else if (state.ws) await dropIntoWorkspace(state.id, state.ws)
        else await performDrop(state)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
    },
    [editing],
  )

  const performDrop = useCallback(
    async (state: DragState) => {
      if (state.over === null || state.over === 'blocked') return
      const targetFolder = state.over === 'root' ? null : state.over
      try {
        if (state.kind === 'note') {
          if ((notes.find((n) => n.id === state.id)?.folderId ?? null) === targetFolder) return
          await setNoteFolder(state.id, targetFolder, vaultId)
        } else {
          if (state.id === targetFolder) return
          await moveFolder(state.id, targetFolder)
          if (targetFolder) setFolderExpanded(targetFolder, true)
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e))
      }
    },
    [notes, vaultId],
  )

  // ─── Render ───────────────────────────────────────────

  const nameCell = (kind: 'folder' | 'note', id: string, label: string) =>
    editing?.kind === kind && editing.id === id ? (
      <input
        className={styles.editInput}
        value={draft}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void commitEdit()
          else if (e.key === 'Escape') cancelEdit()
        }}
        onBlur={() => void commitEdit()}
      />
    ) : (
      <span className={styles.name}>{label}</span>
    )

  const renderReviewFolder = (node: FolderNode, depth: number) => {
    const isOpen = expanded.has(node.id)
    const left = reviewDaysLeft(node.reviewExpiresAt ?? 0, Date.now())
    const items: MenuItem[] = [
      {
        label: 'Approve folder',
        disabled: isRunActive(node.agentRunId),
        title: isRunActive(node.agentRunId) ? APPROVE_WAIT : undefined,
        onClick: () => void approveFolder(node, notes),
      },
      { label: 'Discard folder', danger: true, separator: true, onClick: () => void discardFolder(node) },
    ]
    return (
      // "blocked": nothing can be dropped into a review folder.
      <div key={node.id} data-folder-drop="blocked" className={styles.folderBlock}>
        <div
          data-anchor="folder"
          data-anchor-key={node.id}
          className={`${styles.row} ${styles.folderRow}`}
          style={{ paddingLeft: 8 + depth * INDENT }}
          onClick={() => toggleFolderExpanded(node.id)}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu({ x: e.clientX, y: e.clientY, items })
          }}
          title={node.name}
        >
          <span className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ''}`} aria-hidden>
            <ChevronRight size={14} strokeWidth={2.5} />
          </span>
          <span className={styles.icon} aria-hidden>
            <FolderClock size={16} />
          </span>
          <span className={styles.name}>{node.name}</span>
          <span className={`${styles.reviewAge} ${left <= 3 ? styles.reviewAgeSoon : ''}`}>
            · {left} {left === 1 ? 'day' : 'days'} left
          </span>
        </div>
        {isOpen && (
          <div className={styles.children} style={{ '--guide-x': `${8 + depth * INDENT + 6}px` } as React.CSSProperties}>
            <ReviewNotes folder={node} />
          </div>
        )}
      </div>
    )
  }

  const renderFolder = (node: FolderNode, depth: number): React.ReactNode => {
    if (isReviewFolder(node)) return renderReviewFolder(node, depth)
    const isOpen = expanded.has(node.id)
    const childNotes = notesByFolder.get(node.id) ?? []
    return (
      <div
        key={node.id}
        // The whole block is the drop target (closest() picks the innermost folder).
        data-folder-drop={node.id}
        className={`${styles.folderBlock} ${drag?.over === node.id ? styles.dropTarget : ''}`}
      >
        <div
          data-anchor="folder"
          data-anchor-key={node.id}
          className={`${styles.row} ${styles.folderRow} ${flashId === node.id ? styles.revealFlash : ''}`}
          style={{ paddingLeft: 8 + depth * INDENT }}
          onPointerDown={(e) => startDrag('folder', node.id, node.name, e)}
          onClick={() => toggleFolderExpanded(node.id)}
          onDoubleClick={(e) => {
            e.stopPropagation()
            beginEdit('folder', node.id, node.name)
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu({ x: e.clientX, y: e.clientY, items: folderMenu(node) })
          }}
          title={node.name}
        >
          <span className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ''}`} aria-hidden>
            <ChevronRight size={14} strokeWidth={2.5} />
          </span>
          <span className={styles.icon} aria-hidden>
            {isOpen ? <FolderOpen size={16} /> : <FolderIcon size={16} />}
          </span>
          {nameCell('folder', node.id, node.name)}
        </div>
        {isOpen && (node.children.length > 0 || childNotes.length > 0) && (
          // Thread: a guide line under this folder's chevron, branching to each child.
          <div className={styles.children} style={{ '--guide-x': `${8 + depth * INDENT + 6}px` } as React.CSSProperties}>
            {node.children.map((c) => (
              <div key={c.id} className={styles.branch}>{renderFolder(c, depth + 1)}</div>
            ))}
            {childNotes.map((n) => (
              <div key={n.id} className={styles.branch}>{renderNote(n, depth + 1)}</div>
            ))}
          </div>
        )}
      </div>
    )
  }

  const renderNote = (note: Note, depth: number) => (
    <div
      key={note.id}
      data-note-row={note.id}
      data-anchor="note"
      data-anchor-key={note.id}
      className={`${styles.row} ${styles.noteRow} ${flashId === note.id ? styles.revealFlash : ''}`}
      style={{ paddingLeft: 8 + depth * INDENT }}
      onPointerDown={(e) => startDrag('note', note.id, note.title || 'Untitled', e)}
      onClick={() => openNote(note)}
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY, items: noteMenu(note) })
      }}
      title={note.title || 'Untitled'}
    >
      <span className={styles.icon} aria-hidden>
        <FileText size={16} />
      </span>
      {nameCell('note', note.id, note.title || 'Untitled')}
    </div>
  )

  const unfiled = notesByFolder.get(null) ?? []

  return (
    <div className={styles.tree}>
      <div className={styles.header}>
        <span className={styles.headerLabel}>Files</span>
        <button
          type="button"
          className={styles.headerBtn}
          onClick={() => void handleNewFolder(null)}
          title="New folder"
          aria-label="New folder"
        >
          <Plus size={16} strokeWidth={2.5} />
        </button>
      </div>

      <div
        className={`${styles.rootDrop} ${drag?.over === 'root' ? styles.dropTarget : ''}`}
        data-folder-drop="root"
        onContextMenu={(e) => {
          // Rows handle their own right-click (and preventDefault); only the bare area opens this menu.
          if (e.defaultPrevented) return
          if ((e.target as HTMLElement).closest('[data-anchor]')) return
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, items: rootMenu() })
        }}
      >
        {tree.map((node) => renderFolder(node, 0))}

        {unfiled.length > 0 && (
          <>
            <div className={styles.unfiledLabel}>Unfiled</div>
            {unfiled.map((n) => renderNote(n, 0))}
          </>
        )}

        {tree.length === 0 && unfiled.length === 0 && (
          <div className={styles.empty}>This vault is empty. Right-click or ＋ to add a folder.</div>
        )}
      </div>

      {drag &&
        createPortal(
          <div className={styles.dragGhost} style={{ left: drag.x + 12, top: drag.y + 8 }}>
            {drag.kind === 'folder' ? <FolderIcon size={14} /> : <FileText size={14} />} <span>{drag.label}</span>
          </div>,
          document.body,
        )}

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}
