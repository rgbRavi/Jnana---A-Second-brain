// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

const m = vi.hoisted(() => ({ invoke: vi.fn(), confirm: vi.fn(), open: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: m.invoke }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: m.open }))
vi.mock('../../lib/dialog', async (orig) => ({ ...(await orig<object>()), showConfirmDialog: m.confirm }))
vi.mock('../../lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))

import { ToolEditorHost } from './ToolEditor'
import { closeToolEditor, openToolEditor } from './toolEditorStore'
import { getUserTools, loadUserTools, type UserTool } from '../../core/ai/agent/userTools'
import { toast } from '../../lib/toast'

const ID = 'mytool:1'
const web: UserTool = {
  id: ID, version: 1, name: 'Weather', description: 'Looks up the weather', fields: [],
  action: { kind: 'web', method: 'GET', url: 'https://api.example.com/w', headers: [], body: '', auth: { in: 'header', name: 'X-Token', prefix: '' }, local: false },
}
const row = (t: UserTool, more: object = {}) => ({ id: t.id, definition: JSON.stringify(t), createdAt: 1, updatedAt: 1, hasKey: false, confirmed: true, ...more })

let rows: ReturnType<typeof row>[] = []
type Handler = (args: never) => unknown
let handlers: Record<string, Handler> = {}
const calls = (cmd: string) => m.invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1])

beforeEach(async () => {
  vi.clearAllMocks()
  rows = []
  handlers = {
    list_user_tools: () => rows,
    save_user_tool: (a: { id: string; definition: string }) => ({ id: a.id, definition: a.definition, createdAt: 1, updatedAt: 2, hasKey: false, confirmed: true }),
    set_user_tool_key: (a: { key: string }) => !!a.key,
  }
  m.invoke.mockImplementation(async (cmd: string, args: never) => handlers[cmd]?.(args) ?? null)
  act(() => closeToolEditor())
  await loadUserTools()
})

async function show(tool?: UserTool, more?: object) {
  if (tool && more) { rows = [row(tool, more)]; await loadUserTools() }
  const view = render(<ToolEditorHost />)
  act(() => openToolEditor(tool))
  return view
}

const box = (name: string | RegExp) => screen.getByRole('textbox', { name }) as HTMLInputElement
const type = (name: string | RegExp, value: string) => fireEvent.change(box(name), { target: { value } })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const select = (name: RegExp, option: string) => {
  fireEvent.click(screen.getByRole('combobox', { name }))
  fireEvent.pointerDown(screen.getByRole('option', { name: option }))
}
const fill = () => {
  type('Name', 'Weather')
  type('What it does', 'Looks up the weather')
  type('Address', 'https://api.example.com/w?q={city}')
}

describe('ToolEditor', () => {
  it('adds what the agent fills in from the blanks, and keeps a described one until it is removed', async () => {
    await show()
    type('Address', 'https://api.example.com/{city}')
    type('Description of city', 'The town')
    type('Address', 'https://api.example.com/')
    expect(box('Description of city').value).toBe('The town')
    expect(screen.getByText('Not used in the address or body.')).toBeTruthy()
    press('Remove city')
    expect(screen.queryByRole('textbox', { name: 'Description of city' })).toBeNull()
  })

  it('drops an untouched blank that is edited away', async () => {
    await show()
    type('Address', 'https://api.example.com/{cit}')
    type('Address', 'https://api.example.com/{city}')
    expect(screen.queryByRole('textbox', { name: 'Description of cit' })).toBeNull()
  })

  it('keeps name, description and inputs when the kind changes, and fixes the kind after a save', async () => {
    await show()
    fill()
    select(/^Kind/, 'Run a program')
    expect(box('Name').value).toBe('Weather')
    expect(box('Name of input 1').value).toBe('city')
    expect(screen.getByText('This program can do anything you can do on this computer. Only use programs you trust.')).toBeTruthy()
    select(/^Kind/, 'Call a web service')
    press('Save and try')
    await waitFor(() => expect((screen.getByRole('combobox', { name: /^Kind/ }) as HTMLButtonElement).disabled).toBe(true))
  })

  it('never shows a saved key, and can remove it', async () => {
    await show(web, { hasKey: true })
    const key = screen.getByLabelText('Key') as HTMLInputElement
    expect(key.value).toBe('')
    expect(key.type).toBe('password')
    expect(key.placeholder).toBe('Saved. Type to replace.')
    press('Remove key')
    press('Save')
    await waitFor(() => expect(calls('set_user_tool_key')).toEqual([{ id: ID, key: '' }]))
  })

  it("says the key goes when the address's site changes", async () => {
    await show(web, { hasKey: true })
    type('Address', 'https://api.example.com/other')
    expect(screen.queryByText('The key is removed because the site changed.')).toBeNull()
    type('Address', 'https://other.example.com/w')
    expect(screen.getByText('The key is removed because the site changed.')).toBeTruthy()
    expect((screen.getByLabelText('Key') as HTMLInputElement).placeholder).not.toBe('Saved. Type to replace.')
  })

  it('keeps the tool it made when only the key fails', async () => {
    handlers.set_user_tool_key = () => { throw "The key can't contain line breaks." }
    await show()
    fill()
    select(/^Secret key/, 'In a header')
    type("Header's name", 'X-Token')
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'sekret' } })
    press('Save')
    await screen.findByText("The key can't contain line breaks.")
    press('Save')
    await waitFor(() => expect(calls('save_user_tool')).toHaveLength(2))
    const [a, b] = calls('save_user_tool') as { id: string; definition: string }[]
    expect(b.id).toBe(a.id)
    expect(a.definition).not.toContain('sekret')
    expect(getUserTools()).toHaveLength(1)
  })

  it('fills the program and options from a chosen script, and shows why one cannot be used', async () => {
    await show()
    select(/^Kind/, 'Run a program')
    m.open.mockResolvedValue('C:\\x\\tool.py')
    handlers.resolve_program = () => ({ program: 'C:\\py\\python.exe', args: ['C:\\x\\tool.py'] })
    press('Choose program')
    await waitFor(() => expect(box('Program or script').value).toBe('C:\\py\\python.exe'))
    expect(calls('resolve_program')).toEqual([{ path: 'C:\\x\\tool.py' }])
    expect(box('Options, one per line').value).toBe('C:\\x\\tool.py')
    handlers.resolve_program = () => { throw 'Python was not found.' }
    press('Choose program')
    await screen.findByText('Python was not found.')
  })

  it('saves, asks for the values, and shows the reply as plain text', async () => {
    handlers.run_user_tool = () => ({ ok: true, status: '200 OK', text: '<b>sunny</b>', cut: false })
    await show()
    fill()
    press('Save and try')
    fireEvent.change(await screen.findByRole('textbox', { name: 'city' }), { target: { value: 'Pune' } })
    expect(calls('save_user_tool')).toHaveLength(1)
    press('Run')
    expect(await screen.findByText('<b>sunny</b>')).toBeTruthy()
    expect(screen.getByText('200 OK')).toBeTruthy()
    expect(calls('run_user_tool')).toEqual([expect.objectContaining({ values: { city: 'Pune' } })])
  })

  it('stops a running try, also when the form is closed', async () => {
    handlers.run_user_tool = () => new Promise(() => {})
    const { unmount } = await show()
    fill()
    press('Save and try')
    await screen.findByRole('button', { name: 'Run' })
    press('Run')
    press('Stop')
    expect(calls('stop_user_tool')).toHaveLength(1)
    unmount()

    act(() => closeToolEditor())
    handlers.list_user_tools = () => []
    await loadUserTools()
    await show()
    fill()
    press('Save and try')
    await screen.findByRole('button', { name: 'Run' })
    press('Run')
    act(() => closeToolEditor())
    expect(calls('stop_user_tool')).toHaveLength(2)
  })

  it('stays open with what was typed when the system dialog is refused', async () => {
    handlers.save_user_tool = () => { throw "Not saved: you didn't allow the program." }
    await show()
    type('Name', 'Script')
    type('What it does', 'Runs it')
    select(/^Kind/, 'Run a program')
    type('Program or script', 'C:\\x\\a.exe')
    press('Save')
    await screen.findByText("Not saved: you didn't allow the program.")
    expect(box('Name').value).toBe('Script')
    expect(toast.error).toHaveBeenCalled()
  })

  it('lists what is wrong and saves nothing', async () => {
    await show()
    press('Save')
    expect(screen.getByText('Give the tool a name.')).toBeTruthy()
    expect(calls('save_user_tool')).toEqual([])
  })

  it('asks before throwing away changes, on Esc and on a click outside', async () => {
    m.confirm.mockResolvedValue(false)
    await show()
    type('Name', 'x')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(m.confirm).toHaveBeenCalledTimes(1))
    fireEvent.mouseDown(screen.getByRole('presentation'))
    await waitFor(() => expect(m.confirm).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('dialog')).toBeTruthy()
    m.confirm.mockResolvedValue(true)
    press('Cancel')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
