// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { eventBus } from '../../lib/eventBus'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { pillStyle } from './ComposerMenu'
import { ChatComposer } from './ChatComposer'
import { useComposerToolbar } from '../../hooks/useComposerToolbar'
import { KNOWLEDGE_BASE_CREATOR } from '../../core/ai/agent/agents'

vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => {}) }),
}))
vi.mock('../../hooks/useWorkspaces', () => ({ useWorkspaces: () => ({ workspaces: [] }) }))

const preset = (id: string, name: string) => ({
  id, name, provider: 'openai', baseUrl: '', model: 'm', systemPrompt: '', hasApiKey: true,
})

function baseProps(over: Record<string, unknown> = {}) {
  return {
    value: '', onChange: vi.fn(), onSend: vi.fn(), onStop: vi.fn(), busy: false, attachments: [],
    onAttach: vi.fn(), onRemoveAttachment: vi.fn(), onToggleThread: vi.fn(), notes: [], onAddNote: vi.fn(),
    think: false, onThinkChange: vi.fn(), canThink: false, thinkingDetected: false, onReasoningChange: vi.fn(),
    deepResearch: false, onDeepResearchChange: vi.fn(), agent: false, onAgentChange: vi.fn(),
    webMode: 'off', onWebModeChange: vi.fn(), canWebSearch: false, vision: false, visionDetected: false,
    onVisionChange: vi.fn(), model: 'gpt-4o-mini-with-a-very-long-name', onPasteFiles: vi.fn(), onDropPaths: vi.fn(),
    stylePresets: [], skillPresets: [], styleId: '', onStyleId: vi.fn(), skillIds: [], onSkillIds: vi.fn(),
    onPresetsChanged: vi.fn(),
    focus: { action: null }, onFocus: vi.fn(),
    chatPresets: [preset('p1', 'Work'), preset('p2', 'Home')], activeChatPresetId: 'p1',
    onPickChatPreset: vi.fn(), convPrompt: '', onConvPrompt: vi.fn(), onConvPromptCommit: vi.fn(), promptBase: 'Work',
    aiLayers: [{ key: 'system', label: 'Your system prompt', description: 'Standing instructions.', active: true, detail: 'Cite sources' }],
    ...over,
  }
}

function setup(over: Record<string, unknown> = {}) {
  const props = baseProps(over)
  render(<ChatComposer {...(props as unknown as Parameters<typeof ChatComposer>[0])} />)
  return props
}

// Preset pill starts hidden by default; these tests opt it in.
function showPresetPill() {
  const { result } = renderHook(() => useComposerToolbar())
  act(() => { result.current[1].reset(); result.current[1].toggle('preset') })
}

describe('ChatComposer preset pill', () => {
  beforeEach(showPresetPill)
  it('is hidden by default', () => {
    const { result } = renderHook(() => useComposerToolbar())
    act(() => result.current[1].reset())
    setup()
    expect(screen.queryByRole('button', { name: /Work/ })).toBeNull()
  })
  it('lists presets and picking one calls onPickChatPreset', () => {
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: /Work/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Home/ }))
    expect(p.onPickChatPreset).toHaveBeenCalledWith('p2')
  })
  it('shows no preset pill when there are no chat presets', () => {
    setup({ chatPresets: [], activeChatPresetId: undefined })
    expect(screen.queryByRole('button', { name: /gpt-4o-mini-with-a-very/ })).toBeNull()
  })
})

describe('composer toolbar customisation', () => {
  beforeEach(showPresetPill)
  it('hidden More with nothing on has no More button', () => {
    const { result } = renderHook(() => useComposerToolbar())
    act(() => result.current[1].toggle('more'))
    setup()
    expect(screen.queryByRole('button', { name: /^More/ })).toBeNull()
  })
  it('hidden More with Web or Thinking on still shows the More button', () => {
    const { result } = renderHook(() => useComposerToolbar())
    act(() => result.current[1].toggle('more'))
    const p = setup({ webMode: 'always' })
    expect(screen.getByRole('button', { name: /^More/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Turn off Web' }))
    expect(p.onWebModeChange).toHaveBeenCalledWith('off')
  })
  it('hidden More with Thinking on still shows the More button', () => {
    const { result } = renderHook(() => useComposerToolbar())
    act(() => result.current[1].toggle('more'))
    setup({ canThink: true, think: true })
    expect(screen.getByRole('button', { name: /^More/ })).toBeTruthy()
  })
  it('hidden Capabilities with a conversation prompt set shows the Capabilities button', () => {
    const { result } = renderHook(() => useComposerToolbar())
    act(() => result.current[1].toggle('capabilities'))
    setup({ convPrompt: 'Be brief' })
    expect(screen.getByRole('button', { name: /^Capabilities/ })).toBeTruthy()
  })
  it('hidden Focused / More keep the Focused and Agent mode lines with off buttons', () => {
    const { result } = renderHook(() => useComposerToolbar())
    act(() => { result.current[1].toggle('focused'); result.current[1].toggle('more') })
    const f = setup({ focus: { action: 'analyze', scope: { kind: 'all' } } })
    expect(screen.getByRole('button', { name: /^Focused/ })).toBeTruthy() // active, so never hidden
    fireEvent.click(screen.getByRole('button', { name: /^Turn off/ }))
    expect(f.onFocus).toHaveBeenCalled()
  })
  it('hidden More keeps the Edit notes mode line and its off button', () => {
    const { result } = renderHook(() => useComposerToolbar())
    act(() => result.current[1].toggle('more'))
    const p = setup({ agent: true })
    expect(screen.getByText('Edit notes')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Turn off Edit notes' }))
    expect(p.onAgentChange).toHaveBeenCalledWith(false)
  })
  it('renders controls in stored order', () => {
    const { result } = renderHook(() => useComposerToolbar())
    act(() => result.current[1].move(4, 0)) // focused first
    setup()
    const names = ['Focused', 'Work', 'Attach', 'Capabilities', 'More']
    const pos = names.map((n) => {
      const b = screen.getAllByRole('button').find((x) => (x.getAttribute('aria-label') ?? x.textContent ?? '').includes(n))!
      return screen.getAllByRole('button').indexOf(b)
    })
    expect([...pos].sort((a, b) => a - b)).toEqual(pos)
  })
})

describe('Conversation instructions', () => {
  it('edits onConvPrompt', () => {
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: /Capabilities/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Conversation instructions/ }))
    expect(screen.getByText(/Added after your Work system prompt/)).toBeTruthy()
    const box = screen.getByRole('textbox', { name: 'Conversation instructions' })
    fireEvent.change(box, { target: { value: 'Be brief' } })
    expect(p.onConvPrompt).toHaveBeenCalledWith('Be brief')
  })
  it('does not commit when opened and closed untouched', () => {
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: /Capabilities/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Conversation instructions/ }))
    fireEvent.blur(screen.getByRole('textbox', { name: 'Conversation instructions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('button', { name: /Capabilities/ }))
    expect(p.onConvPromptCommit).not.toHaveBeenCalled()
  })
  it('commits on blur after an edit, not again on Back', () => {
    const commit = vi.fn()
    function Stateful() {
      const [v, setV] = useState('')
      return (
        <ChatComposer
          {...(baseProps() as unknown as Parameters<typeof ChatComposer>[0])}
          convPrompt={v} onConvPrompt={setV} onConvPromptCommit={commit}
        />
      )
    }
    render(<Stateful />)
    fireEvent.click(screen.getByRole('button', { name: /Capabilities/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Conversation instructions/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Conversation instructions' }), { target: { value: 'Be brief' } })
    const box = screen.getByRole('textbox', { name: 'Conversation instructions' })
    fireEvent.blur(box)
    expect(commit).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(commit).toHaveBeenCalledTimes(1) // already clean
  })
  it('a set conversation prompt lights Capabilities up, with no count', () => {
    setup({ convPrompt: 'Be brief' })
    const btn = screen.getByRole('button', { name: /Capabilities/ })
    expect(btn.textContent).not.toMatch(/\d/)
    expect(btn.style.background).toBe(pillStyle(true).background)
  })
  it('More shows no count when modes are on', () => {
    setup({ agent: true })
    expect(screen.getByRole('button', { name: /^More/ }).textContent).not.toMatch(/\d/)
  })
})

describe('message box right-click menu', () => {
  it('replaces the native menu; selection-only items are disabled when nothing is selected', () => {
    const p = setup()
    const box = screen.getByRole('textbox', { name: 'Message' })
    expect(fireEvent.contextMenu(box)).toBe(false) // default prevented
    expect(screen.getByRole('menuitem', { name: 'Copy' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Cut' })).toBeDisabled()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Attach files…' }))
    expect(p.onAttach).toHaveBeenCalled()
  })
})

describe('image attachments', () => {
  it('show as a thumbnail that opens a full-size viewer, closed by Esc', () => {
    const img = { id: 'a.png', filename: 'a.png', name: 'Pasted image.png', ext: 'png', mime: 'image/png', kind: 'image' }
    const p = setup({ attachments: [img] })
    fireEvent.click(screen.getByRole('button', { name: 'View Pasted image.png' }))
    expect(screen.getAllByRole('img', { name: 'Pasted image.png' })).toHaveLength(2) // thumb + viewer
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getAllByRole('img', { name: 'Pasted image.png' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Remove Pasted image.png' }))
    expect(p.onRemoveAttachment).toHaveBeenCalledWith('a.png')
  })
})

describe('mode-line Focused hint', () => {
  it('opens the Focused menu from the hint in plain chat', () => {
    const { result } = renderHook(() => useComposerToolbar())
    act(() => result.current[1].reset())
    setup()
    expect(screen.queryByRole('menuitem', { name: /Analyze/ })).toBeNull()
    fireEvent.click(screen.getByTitle(/Open the Focused menu/))
    expect(screen.getByRole('menuitem', { name: /Analyze/ })).toBeTruthy()
  })
  it('still works when the Focused control is hidden', () => {
    const { result } = renderHook(() => useComposerToolbar())
    act(() => { result.current[1].reset(); result.current[1].toggle('focused') })
    setup()
    expect(screen.queryByRole('button', { name: 'Focused', expanded: false })).toBeNull()
    fireEvent.click(screen.getByTitle(/Open the Focused menu/))
    expect(screen.getByRole('menuitem', { name: /Analyze/ })).toBeTruthy()
  })
})

describe('status line: what the AI sees + notes source', () => {
  it('plain chat offers "What the AI sees" but no notes source; Agent shows the source', () => {
    setup()
    expect(screen.queryByRole('button', { name: /Notes source/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'What the AI sees' }))
    expect(screen.getByRole('dialog', { name: 'What the AI sees' }).textContent).toMatch(/Cite sources/)
    cleanup()
    setup({ agent: true })
    expect(screen.getByRole('button', { name: /Notes source/ })).toBeTruthy()
  })
})

describe('@agent suggestions', () => {
  const kb = { id: 'kb', name: 'Knowledge base creator', icon: 'Library', description: 'Builds notes', outputs: ['jnana.note'] }
  function Stateful({ onSend }: { onSend: () => void }) {
    const [v, setV] = useState('')
    return (
      <ChatComposer
        {...(baseProps({ onSend, agents: [kb] }) as unknown as Parameters<typeof ChatComposer>[0])}
        value={v} onChange={setV}
      />
    )
  }
  it('suggests on @kn; Enter inserts the name and does not send', () => {
    const onSend = vi.fn()
    render(<Stateful onSend={onSend} />)
    const box = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: '@kn' } })
    expect(screen.getByRole('option', { name: /Knowledge base creator/ })).toBeTruthy()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(screen.getByLabelText('Agent: Knowledge base creator')).toBeTruthy()
    expect(box.value).toBe('')
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.queryByRole('option')).toBeNull()
  })
})

describe('ChatComposer agent chip', () => {
  const agents = [KNOWLEDGE_BASE_CREATOR]
  const full = '@Knowledge base creator make notes'
  it('shows a chip and only the rest in the textarea', () => {
    setup({ value: full, agents })
    expect(screen.getByLabelText('Agent: Knowledge base creator')).toBeTruthy()
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('make notes')
  })
  it('maps edits back to the full value', () => {
    const p = setup({ value: full, agents })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'make notesX' } })
    expect(p.onChange).toHaveBeenCalledWith('@Knowledge base creator make notesX')
  })
  it('backspace at the start turns the chip into text', () => {
    setup({ value: full, agents })
    const ta = screen.getByLabelText('Message') as HTMLTextAreaElement
    ta.setSelectionRange(0, 0)
    fireEvent.keyDown(ta, { key: 'Backspace' })
    expect(screen.queryByLabelText('Agent: Knowledge base creator')).toBeNull()
    expect(ta.value).toBe(full)
  })
  it('no chip without the trailing space', () => {
    setup({ value: '@Knowledge base creator', agents })
    expect(screen.queryByLabelText('Agent: Knowledge base creator')).toBeNull()
  })
  it('an agent dropped from the rail replaces any leading mention', () => {
    const p = setup({ value: '@Other thing do it', agents })
    act(() => eventBus.emit('agent:insertMention', { name: 'Knowledge base creator' }))
    expect(p.onChange).toHaveBeenCalledWith('@Knowledge base creator @Other thing do it')
    const q = setup({ value: full, agents })
    act(() => eventBus.emit('agent:insertMention', { name: 'Knowledge base creator' }))
    expect(q.onChange).toHaveBeenCalledWith(full)
  })
})

describe('Agents toolbar button', () => {
  const agents = [KNOWLEDGE_BASE_CREATOR]
  it('lists agents; picking one mentions it, Manage agents opens the rail panel', () => {
    const h = vi.fn()
    eventBus.on('agent:insertMention', h)
    const open = vi.fn()
    eventBus.on('rail:open', open)
    setup({ agents })
    fireEvent.click(screen.getByRole('button', { name: /^Agents/ }))
    fireEvent.click(screen.getByText('Knowledge base creator'))
    expect(h).toHaveBeenCalledWith({ name: 'Knowledge base creator' })
    fireEvent.click(screen.getByRole('button', { name: /^Agents/ }))
    fireEvent.click(screen.getByText('Manage agents'))
    expect(open).toHaveBeenCalledWith({ id: 'agent-runs' })
    eventBus.off('agent:insertMention', h)
    eventBus.off('rail:open', open)
  })

  it('a mentioned agent takes over the mode line', () => {
    setup({ agents, value: '@Knowledge base creator make notes', agent: true })
    expect(screen.getByText(/runs on its own/i)).toBeTruthy()
    expect(screen.queryByText('Edit notes')).toBeNull()
  })
})

