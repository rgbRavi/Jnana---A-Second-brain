// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'

vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({ notes: [] }) }))
vi.mock('../../hooks/useFolders', () => ({ useFolders: () => ({ folders: [] }) }))

import { StartedFromLine } from './StartedFromLine'

it('says when an agent started by itself', () => {
  const { container } = render(<StartedFromLine from={{ kind: 'trigger', ref: 'jnana.quizFinished' }} />)
  expect(container.textContent).toBe('Started automatically')
})
