// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Folder, Note, Vault } from '../types'
import { DEFAULT_VAULT_ID } from '../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('@tauri-apps/plugin-opener', () => ({ revealItemInDir: vi.fn() }))
vi.mock('../lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
// 'deck' has a fixed projection, 'board' projects its raw content (like a
// canvas list with [[note:id]] cards), 'canvas' here has none.
vi.mock('../lib/noteTypes', () => ({
  getNoteType: (n: { kind?: string | null; content?: string }) =>
    n.kind === 'deck'
      ? { toExportMarkdown: () => 'Q: a\nA: b' }
      : n.kind === 'board'
        ? { toExportMarkdown: (x: { content: string }) => x.content }
        : n.kind
          ? {}
          : undefined,
}))
// The vault/folder tree mirrorNote/mirrorAll load; tests edit `folders`.
const vaults = [{ id: DEFAULT_VAULT_ID, name: 'V' }, { id: 'w', name: 'Work' }] as Vault[]
let folders: Folder[] = []
vi.mock('./vaults', () => ({ listVaults: vi.fn(async () => vaults) }))
vi.mock('./folders', () => ({ listFolders: vi.fn(async () => folders) }))

// Workspace membership the mirror reads; tests set `members` (or make the read fail).
type Members = Map<string, { name: string; vaultId: string }[]>
let members: Members = new Map()
let membersFail = false
vi.mock('./workspaces', async (orig) => ({
  ...(await orig<typeof import('./workspaces')>()),
  noteWorkspaceNames: vi.fn(async () => {
    if (membersFail) throw new Error('db locked')
    return members
  }),
}))
const ws = (...names: string[]) => names.map((name) => ({ name, vaultId: DEFAULT_VAULT_ID }))

import { invoke } from '@tauri-apps/api/core'
import { toast } from '../lib/toast'
import { toExportMarkdown } from './export'
import {
  buildTree, isMirrorable, planSave, planDelete, loadIndex, saveIndex,
  mirrorNote, unmirrorNote, mirrorAll, remirror, mirrorMembership, resetMembershipCache, startupMirror, MIRROR_FORMAT, MIRROR_README,
} from './mirror'

const note = (id: string, title: string, kind: string | null = null, extra: Partial<Note> = {}) =>
  ({ id, title, content: 'body', tags: [], kind, createdAt: 0, updatedAt: 0, ...extra }) as unknown as Note

const folder = (id: string, name: string, parentId: string | null = null, vaultId = DEFAULT_VAULT_ID, createdAt = 0) =>
  ({ id, name, parentId, vaultId, position: 0, createdAt, updatedAt: 0 }) as Folder

const T = buildTree(vaults, [folder('f', 'Physics'), folder('g', 'Waves', 'f'), folder('h', 'Q3', null, 'w')])

// Fake Rust: export_notes reports `failNames` it was asked to write as failed;
// remove_export_files reports `removeFail` names it was asked to delete.
let allNotes: Note[] = []
let noteFields: { noteId: string; templateId: string; answers: Record<string, unknown> }[] = []
let failNames: string[] = []
let removeFail: string[] = []
const fakeRust = async (cmd: string, args?: unknown) => {
  const a = args as { files?: { name: string }[]; names?: string[] }
  if (cmd === 'export_notes') {
    const failed = failNames.filter((f) => a.files!.some((x) => x.name === f))
    return { written: a.files!.length - failed.length, failed }
  }
  if (cmd === 'remove_export_files') return removeFail.filter((f) => a.names!.includes(f))
  if (cmd === 'get_all_notes') return allNotes
  if (cmd === 'get_note_fields') return noteFields.find((f) => f.noteId === (args as { noteId: string }).noteId) ?? null
  if (cmd === 'list_note_fields') return noteFields
  return 0
}

beforeEach(() => {
  localStorage.clear()
  folders = []
  allNotes = []
  noteFields = []
  failNames = []
  removeFail = []
  members = new Map()
  membersFail = false
  resetMembershipCache()
  vi.mocked(invoke).mockReset().mockImplementation(fakeRust as never)
  vi.mocked(toast.error).mockClear()
})

describe('template answers', () => {
  const written = () => vi.mocked(invoke).mock.calls
    .filter((c) => c[0] === 'export_notes')
    .flatMap((c) => (c[1] as { files: { name: string; content: string }[] }).files)
    .filter((f) => f.name !== MIRROR_README)

  it('are in the mirrored frontmatter, for one save and a full pass', async () => {
    noteFields = [{ noteId: 'n1', templateId: 'gone', answers: { course: 'ML', see: { noteId: 'n2', title: 'Old' } } }]
    allNotes = [note('n1', 'A'), note('n2', 'Renamed')]
    await mirrorNote('D:/m', allNotes[0])
    await mirrorAll('D:/m', allNotes)
    const files = written().filter((f) => f.name === 'V/A.md')
    expect(files).toHaveLength(2)
    for (const f of files) expect(f.content).toContain('course: "ML"\nsee: "[[Renamed]]"\nid: "n1"')
  })
})

describe('planSave', () => {
  it('writes a new note under its title', () => {
    expect(planSave({}, note('n1', 'Title'), T)).toEqual({ index: { n1: 'V/Title.md' }, write: 'V/Title.md', remove: null, removeFirst: false })
  })

  it('re-saving keeps the same file', () => {
    expect(planSave({ n1: 'V/Same.md' }, note('n1', 'Same'), T)).toMatchObject({ write: 'V/Same.md', remove: null })
  })

  it('a rename removes the old file', () => {
    expect(planSave({ n1: 'V/Old.md' }, note('n1', 'New'), T)).toEqual({ index: { n1: 'V/New.md' }, write: 'V/New.md', remove: 'V/Old.md', removeFirst: false })
  })

  it('collision is case-insensitive', () => {
    const plan = planSave({ n2: 'V/Same.md' }, note('n1abcdefgh', 'same'), T)
    expect(plan.write).toBe('V/same (n1abcdef).md')
    expect(plan.index).toEqual({ n2: 'V/Same.md', n1abcdefgh: 'V/same (n1abcdef).md' })
  })

  it('a case-only rename removes the old casing before writing the new one', () => {
    expect(planSave({ n1: 'V/note.md' }, note('n1', 'Note'), T)).toMatchObject({ write: 'V/Note.md', remove: 'V/note.md', removeFirst: true })
  })

  it('an untitled note gets a usable name', () => {
    expect(planSave({}, note('n1', ''), T).write).toBe('V/Untitled.md')
  })

  it('a note that became a canvas is removed', () => {
    expect(planSave({ n1: 'V/C.md' }, note('n1', 'C', 'canvas'), T)).toEqual({ index: {}, write: null, remove: 'V/C.md', removeFirst: false })
  })

  it('nests a filed note under its vault and folder chain', () => {
    expect(planSave({}, note('n1', 'Doppler', null, { folderId: 'g' }), T).write).toBe('V/Physics/Waves/Doppler.md')
    expect(planSave({}, note('n2', 'Plan', null, { vaultId: 'w', folderId: 'h' }), T).write).toBe('Work/Q3/Plan.md')
  })

  it('a note whose folder is gone lands at its vault root', () => {
    expect(planSave({}, note('n1', 'Lost', null, { vaultId: 'w', folderId: 'missing' }), T).write).toBe('Work/Lost.md')
  })

  it('same title in different folders does not collide', () => {
    expect(planSave({ n2: 'V/Physics/Intro.md' }, note('n1', 'Intro'), T).write).toBe('V/Intro.md')
  })

  it('moving a note to another folder removes the old path', () => {
    expect(planSave({ n1: 'V/Doppler.md' }, note('n1', 'Doppler', null, { folderId: 'f' }), T))
      .toMatchObject({ write: 'V/Physics/Doppler.md', remove: 'V/Doppler.md' })
  })

  it('sibling folders and vaults with the same name get distinct directories', () => {
    const t = buildTree(
      [{ id: 'v1', name: 'Work', createdAt: 1 }, { id: 'v2abcdefgh', name: 'work', createdAt: 2 }] as Vault[],
      [folder('f1', 'Physics', null, 'v1', 1), folder('f2xxxxxxxx', 'Physics', null, 'v1', 2), folder('f3', 'Physics', null, 'v2abcdefgh', 3)],
    )
    expect(planSave({}, note('a', 'A', null, { vaultId: 'v2abcdefgh' }), t).write).toBe('work (v2abcdef)/A.md')
    expect(planSave({}, note('b', 'B', null, { vaultId: 'v1', folderId: 'f1' }), t).write).toBe('Work/Physics/B.md')
    expect(planSave({}, note('c', 'C', null, { vaultId: 'v1', folderId: 'f2xxxxxxxx' }), t).write).toBe('Work/Physics (f2xxxxxx)/C.md')
    expect(planSave({}, note('d', 'D', null, { vaultId: 'v2abcdefgh', folderId: 'f3' }), t).write).toBe('work (v2abcdef)/Physics/D.md')
  })
})

describe('isMirrorable', () => {
  it('plain notes and projected types yes, canvas no', () => {
    expect(isMirrorable(note('a', 'A'))).toBe(true)
    expect(isMirrorable(note('b', 'B', 'deck'))).toBe(true)
    expect(isMirrorable(note('c', 'C', 'canvas'))).toBe(false)
  })
})

describe('planDelete', () => {
  it('removes a known note and ignores an unknown one', () => {
    expect(planDelete({ n1: 'A.md', n2: 'B.md' }, 'n1')).toEqual({ index: { n2: 'B.md' }, write: null, remove: 'A.md', removeFirst: false })
    expect(planDelete({ n2: 'B.md' }, 'n1')).toEqual({ index: { n2: 'B.md' }, write: null, remove: null, removeFirst: false })
  })
})

describe('index storage', () => {
  it('is scoped to the folder it was written for', () => {
    saveIndex('D:/a', { n1: 'A.md' })
    expect(loadIndex('D:/a')).toEqual({ n1: 'A.md' })
    expect(loadIndex('D:/b')).toEqual({})
  })
})

describe('asset links', () => {
  it('toExportMarkdown points assets at the given dir', () => {
    expect(toExportMarkdown('![](jnana-asset://x.png)', '../../assets').markdown).toBe('![](../../assets/x.png)')
  })
})

/** Rust calls that touch the folder; reading template answers is left out. */
const calls = () => vi.mocked(invoke).mock.calls
  .filter(([cmd]) => cmd !== 'get_note_fields' && cmd !== 'list_note_fields')
  .map(([cmd, args]) => [cmd, args] as [string, Record<string, unknown>])
/** The next write to the folder fails. */
function failNextExport(message: string) {
  let failed = false
  vi.mocked(invoke).mockImplementation(((cmd: string, args?: unknown) => {
    if (failed || cmd !== 'export_notes') return fakeRust(cmd, args)
    failed = true
    return Promise.reject(message)
  }) as never)
}
const exports = () => calls().filter(([cmd]) => cmd === 'export_notes').map(([, a]) => a.files as { name: string; content: string }[])
const removes = () => calls().filter(([cmd]) => cmd === 'remove_export_files').map(([, a]) => a.names as string[])

describe('mirrorNote / unmirrorNote', () => {
  it('writes the note, then removes its old name after a rename', async () => {
    await mirrorNote('D:/m', note('n1', 'Old'))
    await mirrorNote('D:/m', note('n1', 'New'))
    const c = calls()
    expect(c[0][0]).toBe('export_notes')
    expect(exports()[0][0].name).toBe('V/Old.md')
    expect(exports()[0][0].content).toContain('id: "n1"')
    expect(c[1][0]).toBe('export_notes')
    expect(c[2]).toEqual(['remove_export_files', { dir: 'D:/m', names: ['V/Old.md'] }])
    expect(loadIndex('D:/m')).toEqual({ n1: 'V/New.md' })
  })

  it('a case-only rename removes the old file first', async () => {
    saveIndex('D:/m', { n1: 'V/note.md' })
    await mirrorNote('D:/m', note('n1', 'Note'))
    expect(calls().map(([cmd]) => cmd)).toEqual(['remove_export_files', 'export_notes'])
    expect(removes()[0]).toEqual(['V/note.md'])
    expect(exports()[0][0].name).toBe('V/Note.md')
  })

  it('a file the OS refuses keeps the old copy and is retried on the next save', async () => {
    saveIndex('D:/m', { n1: 'V/Old.md' })
    failNames = ['V/Bad.md']
    await mirrorNote('D:/m', note('n1', 'Bad'))
    expect(removes()).toEqual([])
    expect(loadIndex('D:/m')).toEqual({ n1: 'V/Old.md' })
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('V/Bad.md'))
  })

  it('a nested note links assets relative to its folder', async () => {
    folders = [folder('f', 'Physics')]
    await mirrorAll('D:/m', [note('n1', 'Pic', null, { folderId: 'f', content: '![](jnana-asset://x.png)' })])
    expect(exports()[0].find((f) => f.name === 'V/Physics/Pic.md')!.content).toContain('(../../assets/x.png)')
  })

  it('a canvas links its note cards by title', async () => {
    await mirrorNote('D:/m', note('b1', 'Alpha'))
    await mirrorNote('D:/m', note('c', 'Board', 'board', { content: '- [[note:b1]]' }))
    expect(exports()[1][0].content).toContain('- [[Alpha]]')
  })

  it('renaming a note rewrites the canvases that show it', async () => {
    const board = note('c', 'Board', 'board', { content: '- [[note:b1]]' })
    allNotes = [note('b1', 'Alpha'), board]
    await mirrorAll('D:/m', allNotes)
    vi.mocked(invoke).mockClear()
    allNotes = [note('b1', 'Beta'), board]
    await mirrorNote('D:/m', allNotes[0])
    await vi.waitFor(() =>
      expect(exports().flat().some((f) => f.name === 'V/Board.md' && f.content.includes('[[Beta]]'))).toBe(true),
    )
  })

  it('delete removes the file and forgets the note', async () => {
    saveIndex('D:/m', { n1: 'V/A.md' })
    await unmirrorNote('D:/m', 'n1')
    expect(calls()).toEqual([['remove_export_files', { dir: 'D:/m', names: ['V/A.md'] }]])
    expect(loadIndex('D:/m')).toEqual({})
  })
})

describe('mirrorAll', () => {
  it('writes every note plus the notice in one call', async () => {
    await mirrorAll('D:/m', [note('a', 'A'), note('c', 'C', 'canvas')])
    expect(calls()[0][0]).toBe('export_notes')
    expect(exports()[0].map((f) => f.name)).toEqual([MIRROR_README, 'V/A.md'])
  })

  it('mirrorAll never removes a name it just wrote', async () => {
    saveIndex('D:/m', { a: 'V/X.md' })
    await mirrorAll('D:/m', [note('a', 'Y'), note('b', 'X')])
    expect(removes()).toEqual([])
    expect(loadIndex('D:/m')).toEqual({ a: 'V/Y.md', b: 'V/X.md' })
  })

  it('removes files of notes that no longer exist and frees their names', async () => {
    saveIndex('D:/m', { gone: 'V/Old.md', a: 'V/A.md' })
    await mirrorAll('D:/m', [note('a', 'A')])
    expect(removes()).toEqual([['V/Old.md']])
    expect(loadIndex('D:/m')).toEqual({ a: 'V/A.md' })
  })

  it('without rewrite, only notes whose path changed are written', async () => {
    saveIndex('D:/m', { a: 'V/A.md', b: 'V/B.md' })
    folders = [folder('f', 'Renamed')]
    await mirrorAll('D:/m', [note('a', 'A'), note('b', 'B', null, { folderId: 'f' })], { rewrite: false })
    expect(exports()[0].map((f) => f.name)).toEqual([MIRROR_README, 'V/Renamed/B.md'])
    expect(removes()).toEqual([['V/B.md']])
  })

  it('a folder renamed only in case moves its files before writing', async () => {
    saveIndex('D:/m', { a: 'V/physics/A.md' })
    folders = [folder('f', 'Physics')]
    await mirrorAll('D:/m', [note('a', 'A', null, { folderId: 'f' })], { rewrite: false })
    expect(calls().map(([cmd]) => cmd)).toEqual(['remove_export_files', 'export_notes'])
    expect(removes()[0]).toEqual(['V/physics/A.md'])
    expect(exports()[0].map((f) => f.name)).toContain('V/Physics/A.md')
  })

  it('a file the OS refuses keeps its old copy and index entry', async () => {
    saveIndex('D:/m', { b: 'V/OldB.md' })
    failNames = ['V/B.md']
    await mirrorAll('D:/m', [note('a', 'A'), note('b', 'B')])
    expect(removes()).toEqual([])
    expect(loadIndex('D:/m')).toEqual({ a: 'V/A.md', b: 'V/OldB.md' })
  })

  it('rejects when the folder cannot be written', async () => {
    vi.mocked(invoke).mockRejectedValue('Not a directory: D:/gone')
    await expect(mirrorAll('D:/gone', [note('a', 'A')])).rejects.toBe('Not a directory: D:/gone')
  })
})

describe('segment names', () => {
  it("a generated suffix can't collide with a folder literally named like one", () => {
    const t = buildTree(vaults, [
      folder('aaaaaaaa1', 'X', null, DEFAULT_VAULT_ID, 1),
      folder('bbbbbbbb2', 'x', null, DEFAULT_VAULT_ID, 2),
      folder('cccccccc3', 'x (bbbbbbbb)', null, DEFAULT_VAULT_ID, 3),
    ])
    const paths = ['aaaaaaaa1', 'bbbbbbbb2', 'cccccccc3'].map((f, i) => planSave({}, note(`n${i}`, 'N', null, { folderId: f }), t).write!.toLowerCase())
    expect(new Set(paths).size).toBe(3)
  })

  it('a vault named "assets" does not share the top-level assets folder', () => {
    const t = buildTree([{ id: 'v9zzzzzzzz', name: 'Assets' }] as Vault[], [])
    expect(planSave({}, note('a', 'A', null, { vaultId: 'v9zzzzzzzz' }), t).write).toBe('Assets (v9zzzzzz)/A.md')
  })

  it('a note whose vault is unknown gets its own directory', () => {
    const t = buildTree([{ id: 'v1', name: 'Vault' }] as Vault[], [])
    expect(planSave({}, note('a', 'A', null, { vaultId: 'ghost123456' }), t).write).toBe('Vault (ghost123)/A.md')
  })
})

describe('reviewer findings', () => {
  const getAllCalls = () => calls().filter(([cmd]) => cmd === 'get_all_notes').length

  it('a deleted note that was waiting on a catch-up stops triggering re-mirrors', async () => {
    failNextExport('Not a directory: D:/m')
    await mirrorNote('D:/m', note('x', 'X'))
    await unmirrorNote('D:/m', 'x')
    await vi.waitFor(() => expect(getAllCalls()).toBe(1))
    await mirrorNote('D:/m', note('y', 'Y'))
    await mirrorNote('D:/m', note('y', 'Y'))
    await new Promise((r) => setTimeout(r, 20))
    expect(getAllCalls()).toBe(1)
  })

  it("a file that won't delete is named once and doesn't stop mirroring", async () => {
    saveIndex('D:/m', { n1: 'V/Old.md' })
    removeFail = ['V/Old.md']
    await mirrorNote('D:/m', note('n1', 'New'))
    expect(loadIndex('D:/m')).toEqual({ n1: 'V/New.md' })
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('V/Old.md'))
    await mirrorNote('D:/m', note('n1', 'New'))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(getAllCalls()).toBe(0)
  })

  it('a removal that failed is retried on the next full pass', async () => {
    saveIndex('D:/m', { n1: 'V/Old2.md' })
    removeFail = ['V/Old2.md']
    await mirrorNote('D:/m', note('n1', 'New2'))
    removeFail = []
    vi.mocked(invoke).mockClear()
    await mirrorAll('D:/m', [note('n1', 'New2')], { rewrite: false })
    expect(removes().flat()).toContain('V/Old2.md')
  })

  it('a folder that refuses every write is an error, not a success', async () => {
    failNames = [MIRROR_README, 'V/A.md']
    await expect(mirrorAll('D:/m', [note('a', 'A')])).rejects.toBeTruthy()
  })

  it('names at most three refused files in the toast', async () => {
    failNames = ['V/R1.md', 'V/R2.md', 'V/R3.md', 'V/R4.md', 'V/R5.md']
    await mirrorAll('D:/m', ['R1', 'R2', 'R3', 'R4', 'R5'].map((t) => note(t.toLowerCase(), t)))
    const msg = vi.mocked(toast.error).mock.calls[0][0] as string
    expect(msg).toContain('5 files')
    expect(msg).not.toContain('V/R5.md')
  })

  it('a re-mirror reads notes when it runs, so a rename saved meanwhile wins', async () => {
    saveIndex('D:/m', { n1: 'V/Old.md' })
    allNotes = [note('n1', 'Old')]
    const p = remirror('D:/m')
    allNotes = [note('n1', 'New')]
    await mirrorNote('D:/m', note('n1', 'New'))
    await p
    expect(loadIndex('D:/m')).toEqual({ n1: 'V/New.md' })
    expect(removes().flat()).not.toContain('V/New.md')
  })

  it('a path a refused note failed to take over is still cleaned up', async () => {
    saveIndex('D:/m', { a: 'V/P.md' })
    failNames = ['V/P.md']
    await mirrorAll('D:/m', [note('a', 'Q'), note('b', 'P')])
    expect(removes().flat()).toContain('V/P.md')
    expect(loadIndex('D:/m')).toEqual({ a: 'V/Q.md' })
  })

  it('renaming a note whose file name stays the same still updates canvases', async () => {
    const board = note('c', 'Board', 'board', { content: '- [[note:b1]]' })
    allNotes = [note('b1', 'Foo?'), board]
    await mirrorAll('D:/m', allNotes)
    vi.mocked(invoke).mockClear()
    await mirrorNote('D:/m', note('b1', 'Foo_'))
    await vi.waitFor(() =>
      expect(exports().flat().some((f) => f.name === 'V/Board.md' && f.content.includes('[[Foo_]]'))).toBe(true),
    )
  })

  it("can't-read-notes errors aren't reported as a missing folder", async () => {
    vi.mocked(invoke).mockImplementation((async (cmd: string, args?: unknown) => {
      if (cmd === 'get_all_notes') throw 'database is locked'
      return fakeRust(cmd, args)
    }) as never)
    await remirror('D:/m')
    const msg = vi.mocked(toast.error).mock.calls[0][0] as string
    expect(msg).not.toContain('missing or unreachable')
    // The next good write catches up.
    vi.mocked(invoke).mockImplementation(fakeRust as never)
    await mirrorNote('D:/m', note('z', 'Z'))
  })
})

describe('outage', () => {
  it('catches up notes edited while the folder was unreachable', async () => {
    failNextExport('Not a directory: D:/m')
    await mirrorNote('D:/m', note('a', 'A'))
    expect(loadIndex('D:/m')).toEqual({})
    allNotes = [note('a', 'A'), note('b', 'B')]
    await mirrorNote('D:/m', note('b', 'B'))
    await vi.waitFor(() => expect(loadIndex('D:/m')).toEqual({ a: 'V/A.md', b: 'V/B.md' }))
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('failure toasts once and never rejects', async () => {
    vi.mocked(invoke).mockRejectedValue('Not a directory: D:/gone')
    await expect(mirrorNote('D:/gone', note('a', 'A'))).resolves.toBeUndefined()
    await expect(mirrorNote('D:/gone', note('a', 'A'))).resolves.toBeUndefined()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(loadIndex('D:/gone')).toEqual({})
  })
})

describe('workspace membership', () => {
  const written = () => exports().flat()
  const setup = async () => {
    const [n1, n2] = [note('n1', 'One'), note('n2', 'Two')]
    allNotes = [n1, n2]
    members = new Map([['n1', ws('A')], ['n2', ws('C')]])
    await mirrorAll('D:/m', async () => allNotes)
    await mirrorMembership('D:/m') // primed by mirrorAll: writes nothing
    vi.mocked(invoke).mockClear()
  }

  it('mirrorMembership rewrites only notes whose workspaces changed', async () => {
    await setup()
    members = new Map([['n1', ws('A', 'B')], ['n2', ws('C')]])
    await mirrorMembership('D:/m')
    expect(written().map((f) => f.name)).toEqual(['V/One.md'])
    expect(written()[0].content).toContain('workspaces: ["A", "B"]')
  })

  it('the first mirrorMembership call only primes the cache', async () => {
    allNotes = [note('n1', 'One')]
    saveIndex('D:/m', { n1: 'V/One.md' })
    members = new Map([['n1', ws('A')]])
    await mirrorMembership('D:/m')
    expect(exports()).toHaveLength(0)
  })

  it('a workspace rename rewrites its members', async () => {
    await setup()
    members = new Map([['n1', ws('A2')], ['n2', ws('C')]])
    await mirrorMembership('D:/m')
    expect(written().map((f) => f.name)).toEqual(['V/One.md'])
    expect(written()[0].content).toContain('workspaces: ["A2"]')
  })

  const both = () => new Map([['n1', ws('A', 'B')], ['n2', ws('C', 'D')]])
  const count = (name: string) => written().filter((f) => f.name === name).length

  it('mirrorMembership keeps going after one failed write and marks it pending', async () => {
    await setup()
    let thrown = false
    vi.mocked(invoke).mockImplementation((async (cmd: string, args?: { files?: { name: string }[] }) => {
      if (cmd === 'export_notes' && !thrown && args?.files?.some((f) => f.name === 'V/One.md')) {
        thrown = true
        throw new Error('disk gone')
      }
      return fakeRust(cmd, args)
    }) as never)
    members = both()
    await mirrorMembership('D:/m')
    expect(count('V/Two.md')).toBe(1)
    await remirror('D:/m') // the explicit catch-up
    expect(count('V/One.md')).toBe(2) // the failed attempt, then the catch-up
    expect(written().filter((f) => f.name === 'V/One.md').pop()!.content).toContain('workspaces: ["A", "B"]')
  })

  it('an unreachable folder toasts once during a membership rewrite', async () => {
    await setup()
    vi.mocked(invoke).mockImplementation((async (cmd: string, args?: unknown) => {
      if (cmd === 'export_notes') throw new Error('Not a directory: D:/m')
      return fakeRust(cmd, args)
    }) as never)
    members = both()
    await mirrorMembership('D:/m')
    await new Promise((r) => setTimeout(r, 0)) // let any (unwanted) catch-up run
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('a full rewrite re-reads membership', async () => {
    allNotes = [note('n1', 'One')]
    members = new Map([['n1', ws('A')]])
    await mirrorAll('D:/m', async () => allNotes)
    members = new Map([['n1', ws('B')]]) // changed with no workspace:changed event
    vi.mocked(invoke).mockClear()
    await mirrorAll('D:/m', async () => allNotes, { rewrite: true })
    expect(written().find((f) => f.name === 'V/One.md')!.content).toContain('workspaces: ["B"]')
  })

  it('an icon/colour edit that only reorders workspaces reads no notes', async () => {
    await setup()
    members = new Map([['n1', ws('A', 'B')], ['n2', ws('C')]])
    await mirrorMembership('D:/m')
    vi.mocked(invoke).mockClear()
    members = new Map([['n1', ws('B', 'A')], ['n2', ws('C')]])
    await mirrorMembership('D:/m')
    expect(calls().filter(([c]) => c === 'get_all_notes')).toHaveLength(0)
  })

  it('startup does a one-time full rewrite when the mirror format is old', async () => {
    allNotes = [note('n1', 'One')]
    saveIndex('D:/m', { n1: 'V/One.md' }) // unchanged path: only a rewrite touches it
    await startupMirror('D:/m')
    expect(exports().flat().map((f) => f.name)).toContain('V/One.md')
    expect(localStorage.getItem('jnana.mirror.format')).toBe(String(MIRROR_FORMAT))
  })

  it('startup does not rewrite again once the format key is current', async () => {
    allNotes = [note('n1', 'One')]
    saveIndex('D:/m', { n1: 'V/One.md' })
    localStorage.setItem('jnana.mirror.format', String(MIRROR_FORMAT))
    await startupMirror('D:/m')
    expect(exports().flat().map((f) => f.name)).not.toContain('V/One.md')
  })

  it('a failed startup rewrite leaves the format key unset, to retry next launch', async () => {
    vi.mocked(invoke).mockRejectedValue('Not a directory: D:/gone')
    await startupMirror('D:/gone')
    expect(localStorage.getItem('jnana.mirror.format')).toBeNull()
  })

  it('a refused write is marked pending', async () => {
    await setup()
    failNames = ['V/One.md']
    members = both()
    await mirrorMembership('D:/m')
    await remirror('D:/m')
    expect(count('V/One.md')).toBeGreaterThanOrEqual(2)
    expect(count('V/Two.md')).toBe(1)
  })

  it('mirror writes without the field when membership cannot be read', async () => {
    membersFail = true
    await mirrorNote('D:/m', note('n1', 'One'))
    expect(exports()).toHaveLength(1)
    expect(exports()[0][0].content).not.toContain('workspaces:')
    expect(toast.error).not.toHaveBeenCalled()
  })
})
