// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue([]) }))

let closeFlush: (() => Promise<void>) | null = null
vi.mock('../../core/closeGuard', () => ({
  registerCloseFlush: (fn: () => Promise<void>) => {
    closeFlush = fn
    return () => { if (closeFlush === fn) closeFlush = null }
  },
}))
vi.mock('./LiveEditor', () => ({
  LiveEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea data-testid="ed" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}))
vi.mock('../../lib/toast', () => ({ toast: { error: vi.fn() } }))

vi.mock('../media/PdfViewer', () => ({ PdfViewer: () => null }))
vi.mock('../media/PdfThumbnail', () => ({ PdfThumbnail: () => null }))

const chains: unknown[] = []
vi.mock('./MarkdownLite', async () => {
  const actual = await vi.importActual<typeof import('./MarkdownLite')>('./MarkdownLite')
  return {
    MarkdownLite: (props: { embedChain?: string[] }) => {
      chains.push(props.embedChain)
      return actual.MarkdownLite(props as never)
    },
  }
})

import { NoteEmbedBox } from './NoteEmbedBox'
import { MarkdownLite } from './MarkdownLite'
import { publishNotesApi } from '../../lib/notesBridge'
import { setEditHold, claimActiveEmbed } from '../../lib/noteEditHolds'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'

const mk = (id: string, title: string, content: string): Note => ({
  id, title, content, tags: [], createdAt: 0, updatedAt: 0, vaultId: 'v1',
})

const bio = mk('bio', 'Bio', '# Bio\n\n## Cells\n\nMitochondria rule.\n\n## Other\n\nElse.\n')
const host = mk('host', 'Host', 'x')

const update = vi.fn().mockResolvedValue(undefined)
function setNotes(...notes: Note[]) {
  publishNotesApi({ notes, update })
}

const box = (inner: string, extra: Partial<Parameters<typeof NoteEmbedBox>[0]> = {}) =>
  render(<NoteEmbedBox inner={inner} hostNoteId="host" chain={[]} mode="box" editable={false} {...extra} />)

describe('NoteEmbedBox', () => {
  beforeEach(() => setNotes(host, bio))

  it('shows a section body and header', () => {
    box('Bio#Cells')
    expect(screen.getByText('Mitochondria rule.')).toBeTruthy()
    expect(screen.queryByText('Else.')).toBeNull()
    expect(screen.getByText('Bio › Cells')).toBeTruthy()
    expect(screen.getByLabelText('Open note')).toBeTruthy()
  })

  it('saved height sets the body height; none keeps maxHeight 480', () => {
    const { container, unmount } = box('Bio#Cells', { height: 300 })
    const body = () => container.querySelector('[data-embed-body]') as HTMLElement
    expect(body().style.height).toBe('300px')
    unmount()
    const r = box('Bio#Cells')
    const b = r.container.querySelector('[data-embed-body]') as HTMLElement
    expect(b.style.maxHeight).toBe('480px')
    expect(b.style.height).toBe('')
  })

  it('saved width sets the box width; none leaves it to fill the line', () => {
    const { container, unmount } = box('Bio#Cells', { width: 420 })
    expect((container.firstElementChild as HTMLElement).style.width).toBe('420px')
    unmount()
    const r = box('Bio#Cells')
    expect((r.container.firstElementChild as HTMLElement).style.width).toBe('')
  })

  it('missing note / heading / block', () => {
    const { unmount } = box('Nope')
    expect(screen.getByText('Note not found')).toBeTruthy()
    unmount()
    const r2 = box('Bio#Zzz')
    expect(screen.getByText('Section not found')).toBeTruthy()
    r2.unmount()
    box('Bio#^zz9')
    expect(screen.getByText('Block not found')).toBeTruthy()
  })

  it('self whole-note embed is a loop', () => {
    box('Host')
    expect(screen.getByText('Embed loop')).toBeTruthy()
  })

  it('A embeds B, B embeds A: inner reads Embed loop', () => {
    const a = mk('a', 'A', 'a body\n\n![[B]]')
    const b = mk('b', 'B', 'b body\n\n![[A]]')
    setNotes(a, b)
    render(<MarkdownLite content={a.content} noteId="a" embeds="box" />)
    expect(screen.getByText('b body')).toBeTruthy()
    expect(screen.getByText('Embed loop')).toBeTruthy()
  })

  it('depth 3 falls back to a link button', () => {
    box('Bio#Cells', { chain: ['x|', 'y|', 'z|'] })
    expect(screen.queryByText('Mitochondria rule.')).toBeNull()
    expect(screen.getByRole('button')).toBeTruthy()
  })

  it('chip mode renders only the source name', () => {
    box('Bio#Cells', { mode: 'chip' })
    expect(screen.getByText('Bio')).toBeTruthy()
    expect(screen.queryByText('Mitochondria rule.')).toBeNull()
  })

  describe('editing', () => {
    const cells = '\nMitochondria rule.'
    const typeText = (v: string) => fireEvent.change(screen.getByTestId('ed'), { target: { value: v } })
    const esc = async () => { await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) }) }

    beforeEach(() => {
      update.mockClear()
      update.mockResolvedValue(undefined)
      setNotes(host, bio)
    })

    it('pencil edits; Esc saves the spliced section and returns to read mode', async () => {
      box('Bio#Cells', { editable: true })
      fireEvent.click(screen.getByLabelText('Edit embed'))
      expect((screen.getByTestId('ed') as HTMLTextAreaElement).value).toBe(cells)
      typeText('Changed.')
      await esc()
      expect(update).toHaveBeenCalledWith('bio', 'Bio', bio.content.replace(cells, 'Changed.'))
      expect(screen.queryByTestId('ed')).toBeNull()
    })

    it('clicking the body does not start editing', () => {
      box('Bio#Cells', { editable: true })
      fireEvent.click(screen.getByText('Mitochondria rule.'))
      expect(screen.queryByTestId('ed')).toBeNull()
    })

    it('autosaves after 800ms idle', async () => {
      vi.useFakeTimers()
      try {
        box('Bio#Cells', { editable: true })
        fireEvent.click(screen.getByLabelText('Edit embed'))
        typeText('Changed.')
        expect(update).not.toHaveBeenCalled()
        await act(async () => { await vi.advanceTimersByTimeAsync(800) })
        expect(update).toHaveBeenCalledTimes(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('pane hold disables the pencil and shows the notice', () => {
      setEditHold('bio', 'pane-x', 'pane', true)
      try {
        box('Bio#Cells', { editable: true })
        expect(screen.getByText('Being edited in another tab')).toBeTruthy()
        const pencil = screen.getByLabelText('Edit embed') as HTMLButtonElement
        expect(pencil.disabled).toBe(true)
        expect(pencil.title).toBe('Being edited in another tab')
        fireEvent.click(screen.getByText('Mitochondria rule.'))
        expect(screen.queryByTestId('ed')).toBeNull()
      } finally {
        setEditHold('bio', 'pane-x', 'pane', false)
      }
    })

    it('a pane starting to edit closes a clean embed editor', () => {
      box('Bio#Cells', { editable: true })
      fireEvent.click(screen.getByLabelText('Edit embed'))
      expect(screen.getByTestId('ed')).toBeTruthy()
      act(() => setEditHold('bio', 'pane-x', 'pane', true))
      try {
        expect(screen.queryByTestId('ed')).toBeNull()
        expect(screen.getByText('Being edited in another tab')).toBeTruthy()
      } finally {
        setEditHold('bio', 'pane-x', 'pane', false)
      }
    })

    it('pointerdown inside a portaled listbox does not close the editor', async () => {
      box('Bio#Cells', { editable: true })
      fireEvent.click(screen.getByLabelText('Edit embed'))
      const lb = document.createElement('div')
      lb.setAttribute('role', 'listbox')
      document.body.appendChild(lb)
      await act(async () => { fireEvent.pointerDown(lb) })
      lb.remove()
      expect(screen.getByTestId('ed')).toBeTruthy()
    })

    it('another embed holding unsaved edits blocks starting an edit', () => {
      setEditHold('bio', 'emb-x', 'embed', true)
      try {
        box('Bio#Cells', { editable: true })
        expect((screen.getByLabelText('Edit embed') as HTMLButtonElement).disabled).toBe(true)
        expect(screen.getByText('Being edited in another tab')).toBeTruthy()
      } finally {
        setEditHold('bio', 'emb-x', 'embed', false)
      }
    })

    it('read mode has no pencil and does not edit', () => {
      box('Bio#Cells')
      expect(screen.queryByLabelText('Edit embed')).toBeNull()
      fireEvent.click(screen.getByText('Mitochondria rule.'))
      expect(screen.queryByTestId('ed')).toBeNull()
    })

    it('a second box claiming active closes and saves the first', async () => {
      box('Bio#Cells', { editable: true })
      fireEvent.click(screen.getByLabelText('Edit embed'))
      typeText('Changed.')
      await act(async () => { claimActiveEmbed('someone-else') })
      expect(update).toHaveBeenCalledTimes(1)
      expect(screen.queryByTestId('ed')).toBeNull()
    })

    it('registerCloseFlush callback flushes a dirty edit', async () => {
      box('Bio#Cells', { editable: true })
      fireEvent.click(screen.getByLabelText('Edit embed'))
      typeText('Changed.')
      expect(update).not.toHaveBeenCalled()
      await act(async () => { await closeFlush?.() })
      expect(update).toHaveBeenCalledTimes(1)
    })

    it('a vanished section keeps the editor open and toasts', async () => {
      box('Bio#Cells', { editable: true })
      fireEvent.click(screen.getByLabelText('Edit embed'))
      typeText('Changed.')
      setNotes(host, mk('bio', 'Bio', '# Bio\n'))
      await esc()
      expect(update).not.toHaveBeenCalled()
      expect(toast.error).toHaveBeenCalledWith('Couldn’t save: that section is gone from the source note.')
      expect((screen.getByTestId('ed') as HTMLTextAreaElement).value).toBe('Changed.')
    })

    it('a failed write keeps the editor open and toasts', async () => {
      update.mockRejectedValueOnce(new Error('disk'))
      box('Bio#Cells', { editable: true })
      fireEvent.click(screen.getByLabelText('Edit embed'))
      typeText('Changed.')
      await esc()
      expect(toast.error).toHaveBeenCalledWith('Couldn’t save the embedded note. Your text is still here.')
      expect(screen.getByTestId('ed')).toBeTruthy()
    })

    it('ticking a task checkbox toggles it in the source (read-only box too)', async () => {
      const todo = mk('todo', 'Todo', '# Todo\n\n- [ ] one\n- [ ] two\n')
      setNotes(host, todo)
      box('Todo#Todo')
      const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
      expect(boxes[1].disabled).toBe(false)
      await act(async () => { fireEvent.click(boxes[1]) })
      expect(update).toHaveBeenCalledWith('todo', 'Todo', '# Todo\n\n- [ ] one\n- [x] two\n')
    })
  })

  it('nested embedChain identity survives an unrelated notes publish', () => {
    box('Bio#Cells')
    chains.length = 0
    act(() => setNotes(host, bio, mk('other', 'Other', 'changed')))
    expect(chains.length).toBeGreaterThan(0)
    expect(new Set(chains).size).toBe(1)
    expect(chains[0]).toEqual(['bio|h:cells'])
  })
})
