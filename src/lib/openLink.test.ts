// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from './toast'
import { linkUrl, openLink } from './openLink'

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }))

describe('openLink', () => {
  it('knows a web address from a placeholder', () => {
    expect(linkUrl('https://a.b/c?d=1')).toBe('https://a.b/c?d=1')
    expect(linkUrl('mailto:a@b.c')).toBe('mailto:a@b.c')
    expect(linkUrl(' www.example.com/x ')).toBe('https://www.example.com/x')
    for (const bad of ['url', '', '#top', 'javascript:alert(1)', 'file:///etc/passwd', 'two words.com']) {
      expect(linkUrl(bad), bad).toBeNull()
    }
  })

  it('falls back to the link text only when the target is no address', async () => {
    await openLink('url', 'https://monitor.mozilla.org/en')
    expect(openUrl).toHaveBeenLastCalledWith('https://monitor.mozilla.org/en')
    await openLink('https://real.example', 'https://other.example')
    expect(openUrl).toHaveBeenLastCalledWith('https://real.example')
    vi.mocked(openUrl).mockClear()
  })

  it('says so when a link cannot be opened', async () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => undefined as never)
    await openLink('url')
    expect(openUrl).not.toHaveBeenCalled()
    vi.mocked(openUrl).mockRejectedValueOnce(new Error('no browser'))
    await openLink('example.com')
    expect(openUrl).toHaveBeenCalledWith('https://example.com')
    expect(error).toHaveBeenCalledTimes(2)
  })
})
