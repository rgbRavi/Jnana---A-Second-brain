// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { eventBus } from '../lib/eventBus'
import type { AiConfig } from '../types'
import { useAiEnabled } from './useAiEnabled'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

describe('useAiEnabled', () => {
  it('starts off, loads the saved setting, and follows live config changes', async () => {
    vi.mocked(invoke).mockResolvedValue({ enabled: true, chatBaseUrl: 'http://localhost:11434' })
    const { result } = renderHook(() => useAiEnabled())
    expect(result.current).toBe(false) // never flashes AI controls on before loading
    await waitFor(() => expect(result.current).toBe(true))

    // Settings saves emit without a payload → reload from Rust.
    vi.mocked(invoke).mockResolvedValue({ enabled: false, chatBaseUrl: 'http://localhost:11434' })
    act(() => eventBus.emit('ai:configChanged', undefined))
    await waitFor(() => expect(result.current).toBe(false))

    // Presets emit the new config directly.
    act(() => eventBus.emit('ai:configChanged', { config: { enabled: true } as AiConfig }))
    expect(result.current).toBe(true)
  })
})
