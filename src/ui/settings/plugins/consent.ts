// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { showConfirmDialog, showChoiceDialog } from '../../../lib/dialog'
import { createBackup } from '../../../core/data'
import { toast } from '../../../lib/toast'
import { log } from '../../../lib/logger'
import type { PluginManifestPreview } from '../../../core/plugins/loader'

/** Human labels for known permission ids (falls back to the raw id). */
const PERMISSION_LABELS: Record<string, string> = {
  notes: 'Read and modify your notes',
  media: 'Read and add attachments (images, PDFs, audio)',
  network: 'Contact the internet',
  motion: 'Animate anything in Jnana — a buggy one can make the app glitch or freeze',
  ai: "Add tools and agents to Jnana's AI — its tools see what your agents send them",
}

/** `network` is only ever as wide as the hosts the manifest names, so the prompt
 *  shows them next to the permission instead of leaving "the network" abstract. */
function permissionLine(permission: string, hosts: string[]): string {
  const label = PERMISSION_LABELS[permission] ?? permission
  if (permission !== 'network') return `• ${label}`
  return hosts.length ? `• ${label}: ${hosts.join(', ')}` : `• ${label} (no hosts declared)`
}

/**
 * Second step for a plugin that asks for `motion`. It is the one permission whose
 * failure mode is "the app itself misbehaves", so it gets its own sentence and a
 * backup offer instead of a line in a list. A failed backup installs nothing —
 * the user chose to be covered first.
 */
async function confirmMotionRisk(name: string): Promise<boolean> {
  const choice = await showChoiceDialog({
    title: `${name} can animate anything in Jnana`,
    message:
      'Animation plugins reach into the live interface. A buggy one can make Jnana glitch, stutter or freeze. ' +
      'Your notes are only at risk if it also asks to read and modify them.\n\n' +
      'If Jnana ever fails to start cleanly, animation plugins switch off on the next launch, and ' +
      'Ctrl/⌘+Alt+M stops every animation at once. A backup first is still a good idea.',
    options: [
      { value: 'backup', label: 'Back up, then install', primary: true },
      { value: 'install', label: 'Install without a backup' },
    ],
  })
  if (choice === 'backup') {
    try {
      const path = await createBackup()
      toast.success(`Backup saved to ${path}`)
    } catch (err) {
      log.error('plugin install: backup failed', err)
      toast.error("Couldn't back up your data, so nothing was installed.")
      return false
    }
  }
  return choice !== null
}

/** A main-thread plugin's tools can't be made to go through review. */
export const MAIN_THREAD_AI_NOTE =
  "Its agent tools run with the same access as the app, so Jnana can't hold them to your review step."

/**
 * Install-consent prompt — the trust gate before third-party code is loaded.
 *
 * The copy deliberately does **not** promise that the listed permissions confine
 * the plugin: there is no sandbox, so a plugin runs on the main thread with the
 * app's own access. The list is what the package *declares*, recorded at install
 * (and, for `notes`, what gates its `ctx.notes` API) — not a boundary. Saying so
 * plainly beats a prompt that reads like a permission wall.
 *
 * Resolves `true` when the user accepts; the grant itself is derived Rust-side
 * from the previewed package, never passed from here.
 */
export async function confirmPluginInstall(manifest: PluginManifestPreview): Promise<boolean> {
  const perms = manifest.permissions ?? []
  const sandboxed = manifest.runtime === 'worker'
  const permLines = perms.length
    ? 'It asks permission to:\n' + perms.map((p) => permissionLine(p, manifest.hosts ?? [])).join('\n')
    : 'It asks for no special capabilities.'

  // The two runtimes deserve genuinely different warnings: one is a boundary, the
  // other is a trust decision. Saying "sandboxed" about the main thread would be a
  // lie, and warning about full access for a worker would be scaremongering.
  const trust = sandboxed
    ? `It runs in Jnana's plugin sandbox: no direct access to your notes, files or the internet — ` +
      `only what it asks for below, answered by Jnana.`
    : `It runs as part of Jnana, with the same access to your notes, files and settings as the app ` +
      `itself. Jnana can't sandbox this kind of plugin, so only install ones you trust.`
  const aiNote = perms.includes('ai') && !sandboxed ? `\n\n${MAIN_THREAD_AI_NOTE}` : ''
  // A package that calls itself a theme has no business reading notes or reaching
  // the internet. `type` is only a label, so it cannot *stop* that — but the
  // person approving the install should have the mismatch pointed out rather than
  // having to spot it in a permission list they were about to skim.
  const typeNote =
    manifest.type !== 'theme'
      ? ''
      : perms.length
        ? `\n\nIt is listed as a theme, but also asks for ${perms.join(' and ')} — a theme does not need that. Install it only if you know why.`
        : '\n\nThis is a theme: it changes how Jnana looks, and asks for nothing else.'
  const source = manifest.homepage ? `\n\nSource: ${manifest.homepage}` : ''
  // Only a note, never a gate: a plugin that never calls ctx.log can still fail in
  // ways the log blames on something else. `null`/missing = we didn't look.
  const logNote =
    manifest.emitsLogs === false
      ? `\n\nNote: ${manifest.name} doesn't write to Jnana's log, so if it causes an error you might not be able to tell it was this plugin.`
      : ''

  const ok = await showConfirmDialog({
    title: `Install ${manifest.name}?`,
    message:
      `${manifest.name} v${manifest.version}${manifest.author ? ` by ${manifest.author}` : ''}\n\n` +
      `${trust}\n\n${permLines}${aiNote}${typeNote}${logNote}${source}`,
    confirmLabel: 'Install',
    danger: !sandboxed,
  })
  if (!ok) return false
  return perms.includes('motion') ? confirmMotionRisk(manifest.name) : true
}
