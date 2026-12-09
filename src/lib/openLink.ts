// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from './toast'

/** The URL a link's target means: as written if it has a scheme, `https://` added
 *  to a bare address (`example.com/page`), null for anything else (`url`, `#top`). */
export function linkUrl(href: string): string | null {
  const target = href.trim()
  if (/^(https?:\/\/|mailto:|tel:)\S/i.test(target)) return target
  return /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(target) ? `https://${target}` : null
}

/** Open a link in the system browser, saying so when it can't be. `label` is the
 *  link's visible text, used when the target isn't an address: the Link button leaves
 *  a `url` placeholder, so an address pasted as the text gives `[https://…](url)`. */
export async function openLink(href: string, label = ''): Promise<void> {
  const url = linkUrl(href) ?? linkUrl(label)
  if (!url) {
    toast.error(`This link has no web address: it points to “${href.slice(0, 60)}”. Edit the note to fix it.`)
    return
  }
  try {
    await openUrl(url)
  } catch {
    toast.error('Could not open the link. Check that a web browser is installed.')
  }
}
