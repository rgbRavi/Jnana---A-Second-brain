// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

const openUrl = vi.fn()
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: (u: string) => openUrl(u) }))
vi.mock('../ipc', () => ({ invoke: vi.fn() }))

import { invoke } from '../ipc'
import { fetchPageText, openWebPage } from './web'

describe('openWebPage', () => {
  beforeEach(() => openUrl.mockReset())

  it('ignores non-http URLs', async () => {
    await openWebPage('javascript:x')
    expect(openUrl).not.toHaveBeenCalled()
    await openWebPage('https://a.b')
    expect(openUrl).toHaveBeenCalledTimes(1)
  })
})

describe('fetchPageText', () => {
  it('passes plain text through and parses HTML locally', async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ url: 'https://a.b/t.txt', contentType: 'text/plain', body: 'hello' })
    expect(await fetchPageText('https://a.b/t.txt')).toEqual({ url: 'https://a.b/t.txt', title: '', text: 'hello' })
    expect(invoke).toHaveBeenCalledWith('fetch_page_html', { url: 'https://a.b/t.txt' })
  })
})
