// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { invoke } from '@tauri-apps/api/core'
import { pluginRegistry } from '../../lib/pluginRegistry'
import type { Plugin } from '../../types'
import { installPlugin } from './loader'

const running = { id: 'com.acme', name: 'Acme', version: '1.0.0', init() {} } as Plugin
afterEach(() => pluginRegistry.unregister('com.acme'))

// loadInstalledPlugin skips a registered plugin, so the old code would go on running.
it('installing over a running plugin stops the old one, so the new one can load', async () => {
  pluginRegistry.register(running)
  vi.mocked(invoke).mockResolvedValueOnce({ id: 'com.acme', name: 'Acme', version: '1.0.0', granted: [] })
  await installPlugin('token')
  expect(pluginRegistry.isRegistered('com.acme')).toBe(false)
})

it('a failed install leaves the running plugin alone', async () => {
  pluginRegistry.register(running)
  vi.mocked(invoke).mockRejectedValueOnce(new Error('disk full'))
  await expect(installPlugin('token')).rejects.toThrow('disk full')
  expect(pluginRegistry.isRegistered('com.acme')).toBe(true)
})
