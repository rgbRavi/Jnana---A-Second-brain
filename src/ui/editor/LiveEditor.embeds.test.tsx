// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Each embed in the live editor is its own React root (ReactWidget.toDOM), so no
// provider above the editor reaches it: an embed that needs one crashes and shows
// nothing. LiveEditor.test.tsx mocks the contexts, which hid exactly that for
// audio. Nothing here mocks them — keep it that way.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { EditorView } from '@codemirror/view'
import { publishNotesApi } from '../../lib/notesBridge'
import { LiveEditor } from './LiveEditor'
import { NotesProvider } from '../../context/NotesContext'
import { TranscriptionProvider } from '../../context/TranscriptionContext'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('../media/PdfViewer', () => ({ PdfViewer: () => null }))
vi.mock('../media/PdfThumbnail', () => ({ PdfThumbnail: () => null }))
vi.mock('../../core/ai', async (original) => ({
  ...(await original<typeof import('../../core/ai')>()),
  transcribeAudio: vi.fn(() => new Promise(() => {})),
}))

const AI = { enabled: true, chatBaseUrl: 'http://localhost:11434', transcriptionProvider: 'local', transcriptionBaseUrl: 'http://localhost:8000/v1' }
const NOTE = { id: 'n1', title: 'Lecture', content: '', tags: [], createdAt: 0, updatedAt: 0 }

describe('LiveEditor embeds outside every provider', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockImplementation((cmd) => Promise.resolve(cmd === 'get_all_notes' ? [NOTE] : cmd === 'get_ai_config' ? AI : []))
  })

  it.each([
    ['audio', '![audio](jnana-asset://a.flac)', '[data-audio-index]'],
    ['video', '![video](jnana-asset://a.mp4)', '[data-video-index]'],
    ['image', '![pic](jnana-asset://a.png)', 'img, [data-image-index]'],
    ['pdf', '![pdf](jnana-asset://a.pdf)', 'span[class*="notePdf"]'],
    ['youtube', '![youtube](https://youtu.be/dQw4w9WgXcQ)', '[class*="noteYoutube"]'],
    ['table', '```table\na,b\n1,2\n```', '[class*="noteTableGrid"]'],
  ])('renders %s', async (_kind, value, selector) => {
    const { container } = render(<LiveEditor value={value} onChange={vi.fn()} notes={[NOTE]} noteId="n1" />)
    await waitFor(() => expect(container.querySelector(`.cm-editor :is(${selector})`)).toBeTruthy())
  })

  describe('note embeds', () => {
    const notes = [
      { ...NOTE, id: 'bio', title: 'Bio', content: 'cells' },
      { ...NOTE, id: 'chem', title: 'Chem', content: 'atoms' },
    ]
    const mount = () => {
      publishNotesApi({ notes, update: vi.fn() })
      return render(<LiveEditor value="![[Bio]] ![[Chem]]" onChange={vi.fn()} notes={notes} noteId="n1" />)
    }

    it('renders each as a keyed resizable frame', async () => {
      const { container } = mount()
      await waitFor(() => expect(container.querySelectorAll('.cm-editor [data-media-key]').length).toBe(2))
      const keys = [...container.querySelectorAll('.cm-editor [data-media-key]')].map((e) => e.getAttribute('data-media-key'))
      expect(keys).toEqual(['[[Bio]]#0', '[[Chem]]#0'])
      expect(container.querySelector('.cm-editor [title="Drag to resize"]')).toBeTruthy()
    })

    it('shows raw text while the cursor is inside', async () => {
      const { container } = mount()
      await waitFor(() => expect(container.querySelector('.cm-editor [data-media-key]')).toBeTruthy())
      const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
      act(() => view.dispatch({ selection: { anchor: 4 } }))
      await waitFor(() => expect(container.querySelectorAll('.cm-editor [data-media-key]').length).toBe(1))
      expect(container.querySelector('.cm-content')!.textContent).toContain('![[Bio]]')
    })
  })

  it('dims a block marker, and shows it raw while the cursor is on it', async () => {
    const { container } = render(<LiveEditor value="hello ^ab12" onChange={vi.fn()} notes={[NOTE]} noteId="n1" />)
    const marker = () => container.querySelector('.cm-editor [class*="blockMarker"]')
    await waitFor(() => expect(marker()?.textContent).toBe('^ab12'))
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
    act(() => view.dispatch({ selection: { anchor: 9 } }))
    await waitFor(() => expect(marker()).toBeNull())
    expect(container.querySelector('.cm-content')!.textContent).toContain('^ab12')
  })

  it('an audio embed starts a transcription and shows it running', async () => {
    const { container } = render(
      <NotesProvider>
        <TranscriptionProvider>
          <LiveEditor value="![audio](jnana-asset://a.flac)" onChange={vi.fn()} notes={[NOTE]} noteId="n1" />
        </TranscriptionProvider>
      </NotesProvider>,
    )
    const button = () => container.querySelector<HTMLButtonElement>('[data-audio-index] button[aria-label^="Transcrib"]')
    await waitFor(() => expect(button()).toBeTruthy())
    await act(async () => {
      fireEvent.click(button()!)
    })
    await waitFor(() => expect(button()!.getAttribute('aria-label')).toBe('Transcribing…'))
    expect(button()!.disabled).toBe(true)
  })
})
