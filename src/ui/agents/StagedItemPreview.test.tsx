// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { StagedItemPreview } from './StagedItemPreview'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => new Promise(() => {})), convertFileSrc: (p: string) => p }))

const TEXT = [
  '![webpage](https://evil.example/?q=secret)',
  '![cat](https://evil.example/cat.png)',
  '![youtube](https://youtu.be/dQw4w9WgXcQ)',
  '![video](https://evil.example/a.mp4)',
  '![pdf](https://evil.example/a.pdf)',
  '![[Some note]]',
  '```table\n![a](https://evil.example/cell.png),b\n```',
].join('\n\n')

describe('StagedItemPreview', () => {
  it('renders embeds and images as text, with no request', async () => {
    render(<StagedItemPreview title="T" spec={{ type: 'markdown', text: TEXT }} onDiscard={vi.fn()} onApproveFolder={vi.fn()} onClose={vi.fn()} />)
    await new Promise((r) => setTimeout(r, 20))
    const dialog = screen.getByRole('dialog')
    expect(dialog.querySelector('img, video, audio, iframe')).toBeNull()
    expect(dialog.textContent).toContain('https://evil.example/?q=secret')
    expect(dialog.textContent).toContain('![[Some note]]')
    expect(vi.mocked(invoke)).not.toHaveBeenCalled()
  })
})
