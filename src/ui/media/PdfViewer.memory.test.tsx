// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke, convertFileSrc: (p: string) => p }))
let stored: unknown[] = []

const outline = [
  { title: 'Chapter 1', dest: [{ num: 9 }], url: null, items: [{ title: 'Section 1.1', dest: [5], url: null, items: [] }] },
]
const doc = {
  numPages: 10,
  // Page 1 feeds the viewer's base size; the per-page loads never settle, so
  // pages stay placeholders (no canvas rendering in jsdom).
  getPage: vi.fn((n: number) => (n === 1 && doc.getPage.mock.calls.length === 1
    ? Promise.resolve({ getViewport: () => ({ width: 600, height: 800 }) })
    : new Promise(() => {}))),
  getOutline: vi.fn(() => Promise.resolve(outline)),
  getDestination: vi.fn(),
  getPageIndex: vi.fn(() => Promise.resolve(3)),
}
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: Promise.resolve(doc) }),
  TextLayer: class {},
}))

import { PdfViewer } from './PdfViewer'

const refRow = (id: string, page: number, y: number, content = '') =>
  ({ id, noteId: 'n1', mediaId: 'c.pdf', kind: 'pdf_ref', position: JSON.stringify({ page, x: 10, y }), content, createdAt: 0 })

const pageField = () => screen.getByLabelText(/Page number/) as HTMLInputElement

describe('PdfViewer page memory + outline', () => {
  beforeEach(() => {
    localStorage.clear()
    doc.getPage.mockClear()
    stored = []
    invoke.mockReset()
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === 'get_annotations_for_note' ? stored : undefined))
  })

  it('reopens on the saved page and saves every page change', async () => {
    localStorage.setItem('jnana.pdf.page.v1', JSON.stringify({ 'a.pdf': 7 }))
    render(<PdfViewer filename="a.pdf" noteId="n1" />)
    await waitFor(() => expect(pageField().value).toBe('7'))
    fireEvent.click(screen.getByLabelText('Next page'))
    expect(JSON.parse(localStorage.getItem('jnana.pdf.page.v1')!)['a.pdf']).toBe(8)
  })

  it('an outside jump before load beats the saved page', async () => {
    localStorage.setItem('jnana.pdf.page.v1', JSON.stringify({ 'a.pdf': 7 }))
    let setPage: ((p: number) => void) | undefined
    render(<PdfViewer filename="a.pdf" noteId="n1" onRegisterPageSetter={(fn) => { setPage = fn }} />)
    act(() => setPage!(3))
    await waitFor(() => expect(screen.getByText(/of 10/)).toBeTruthy())
    expect(pageField().value).toBe('3')
  })

  it('outline toggles from the toolbar and jumps to a section', async () => {
    render(<PdfViewer filename="b.pdf" noteId="n1" />)
    const toggle = await screen.findByRole('button', { name: 'Show outline' })
    await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('button', { name: 'Section 1.1' }))
    await waitFor(() => expect(pageField().value).toBe('6')) // explicit index 5 → page 6
    fireEvent.click(screen.getByRole('button', { name: 'Chapter 1' }))
    await waitFor(() => expect(pageField().value).toBe('4')) // page ref → getPageIndex 3 → page 4
    fireEvent.click(screen.getByRole('button', { name: 'Hide outline' }))
    expect(screen.queryByRole('navigation', { name: 'PDF outline' })).toBeNull()
  })

  it('references panel lists pins in reading order, jumps, and renames', async () => {
    stored = [refRow('r2', 5, 100), refRow('r1', 2, 300, 'Main claim')]
    render(<PdfViewer filename="c.pdf" noteId="n1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show references' }))
    const panel = screen.getByRole('navigation', { name: 'References' })
    await waitFor(() => expect(panel.querySelectorAll('li')).toHaveLength(2))
    expect([...panel.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Main claimp. 2', 'Unnamed referencep. 5'])

    fireEvent.click(screen.getByRole('button', { name: /^Unnamed reference/ }))
    await waitFor(() => expect(pageField().value).toBe('5'))

    fireEvent.click(screen.getByRole('button', { name: 'Rename unnamed reference' }))
    const box = screen.getByRole('textbox', { name: 'Reference name' })
    fireEvent.change(box, { target: { value: '  Figure 3  ' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(invoke).toHaveBeenCalledWith('update_annotation', { id: 'r2', content: 'Figure 3' })
    expect(screen.getByRole('button', { name: /^Figure 3/ })).toBeTruthy()

    // Esc drops an edit and doesn't save.
    invoke.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Rename Main claim' }))
    const box2 = screen.getByRole('textbox', { name: 'Reference name' })
    fireEvent.change(box2, { target: { value: 'nope' } })
    fireEvent.keyDown(box2, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Reference name' })).toBeNull()
    expect(invoke).not.toHaveBeenCalledWith('update_annotation', expect.anything())

    // Closing the panel mid-edit still keeps what was typed.
    fireEvent.click(screen.getByRole('button', { name: 'Rename Main claim' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Reference name' }), { target: { value: 'Kept' } })
    fireEvent.click(screen.getByRole('button', { name: 'Hide references' }))
    expect(invoke).toHaveBeenCalledWith('update_annotation', { id: 'r1', content: 'Kept' })
  })
})
