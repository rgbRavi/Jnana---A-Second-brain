// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { invoke } from '@tauri-apps/api/core'
import { toast } from '../../lib/toast'
import { TemplateAnswers } from './TemplateAnswers'

const row = { noteId: 'n1', templateId: 'builtin:lecture', answers: { course: 'ML', gone: 'kept' } }
const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter((c) => c[0] === cmd)
const course = () => screen.getByLabelText(/^Course/) as HTMLInputElement
const mount = () => render(<TemplateAnswers noteId="n1" notes={[]} />)
const serve = (fields: unknown, write: () => Promise<unknown> = async () => undefined) =>
  vi.mocked(invoke).mockImplementation((async (cmd: string) => (cmd === 'get_note_fields' ? fields : write())) as never)

beforeEach(() => { vi.mocked(invoke).mockReset() })

describe('TemplateAnswers', () => {
  it('shows nothing for a plain note', async () => {
    serve(null)
    const { container } = mount()
    await act(async () => {})
    expect(container.textContent).toBe('')
  })

  it('saves on blur without touching the note, and lists answers of removed fields', async () => {
    serve(row)
    mount()
    await waitFor(() => expect(course().value).toBe('ML'))
    expect(screen.getByText('kept')).toBeTruthy()
    fireEvent.change(course(), { target: { value: 'AI' } })
    expect(calls('set_note_fields')).toHaveLength(0)
    fireEvent.blur(course())
    await waitFor(() => expect(calls('set_note_fields')).toHaveLength(1))
    expect(calls('set_note_fields')[0][1]).toMatchObject({ answers: { course: 'AI', gone: 'kept' } })

    fireEvent.click(screen.getByRole('button', { name: 'Remove gone' }))
    await waitFor(() => expect(calls('set_note_fields')).toHaveLength(2))
    expect(calls('set_note_fields')[1][1]).toMatchObject({ answers: { course: 'AI' } })
    expect(calls('save_note')).toHaveLength(0)
  })

  it('shows the old value again when the save fails', async () => {
    const error = vi.spyOn(toast, 'error')
    serve(row, () => Promise.reject('no'))
    mount()
    await waitFor(() => expect(course().value).toBe('ML'))
    fireEvent.change(course(), { target: { value: 'AI' } })
    fireEvent.blur(course())
    await waitFor(() => expect(course().value).toBe('ML'))
    expect(error).toHaveBeenCalledWith("Couldn't save the answer.")
    error.mockRestore()
  })
})
