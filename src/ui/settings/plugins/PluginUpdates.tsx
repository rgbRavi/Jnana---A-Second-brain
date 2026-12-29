// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { glassCard } from '../../../lib/glass/glass'
import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, PackageSearch, RefreshCw, ArrowUpCircle } from 'lucide-react'
import { listInstalledPlugins, type InstalledPlugin } from '../../../core/plugins/loader'
import { fetchPluginCatalog, isNewerVersion, type CatalogEntry } from '../../../core/plugins/catalog'
import { SettingButton } from '../SettingLayout'
import { setOutdatedPlugins } from '../../../core/plugins/updates'
import { useCatalogUrl } from './usePluginManager'
import { upgradePlugin } from './pluginActions'
import { log } from '../../../lib/logger'
import { plural } from '../../../lib/plural'
import Styles from './PluginsPanel.module.css'

interface Upgrade {
  installed: InstalledPlugin
  entry: CatalogEntry
}

export function PluginUpdates() {
  const catalogUrl = useCatalogUrl()
  const [upgrades, setUpgrades] = useState<Upgrade[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Plugin id being updated, or '*' for Update all — one consent/install flow at a time.
  const [busy, setBusy] = useState<string | null>(null)

  const check = useCallback(async () => {
    if (!catalogUrl.trim()) {
      setUpgrades(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [installed, catalog] = await Promise.all([
        listInstalledPlugins(),
        fetchPluginCatalog(catalogUrl.trim()),
      ])
      const byId = new Map(catalog.map((e) => [e.id, e]))
      const found: Upgrade[] = []
      for (const p of installed) {
        const entry = byId.get(p.id)
        if (entry && isNewerVersion(entry.version, p.version)) found.push({ installed: p, entry })
      }
      setUpgrades(found)
      // Keep the nav badge honest with what this tab is showing.
      setOutdatedPlugins(found.map((u) => u.installed.id))
    } catch (err) {
      log.error('plugin update check failed', err)
      setError("Check the catalog address and your connection, then try again.")
      setUpgrades(null)
    } finally {
      setLoading(false)
    }
  }, [catalogUrl])

  useEffect(() => {
    void check()
  }, [check])

  const update = async (u: Upgrade): Promise<void> => {
    if (busy) return
    setBusy(u.installed.id)
    try {
      if ((await upgradePlugin(u.entry, u.installed)) === 'done') void check()
    } finally {
      setBusy(null)
    }
  }

  const updateAll = async () => {
    if (busy) return
    setBusy('*')
    try {
      let any = false
      for (const u of upgrades ?? []) {
        const r = await upgradePlugin(u.entry, u.installed)
        if (r === 'done') any = true
        if (r === 'failed') break
      }
      if (any) void check()
    } finally {
      setBusy(null)
    }
  }

  if (!catalogUrl.trim()) {
    return (
      <div className={Styles.empty}>
        <PackageSearch size={28} className={Styles.emptyIcon} aria-hidden />
        <h3>Set a catalog to check for updates</h3>
        <p>
          Built-in plugins update with Jnana. To check installed third-party plugins for updates, set a
          catalog URL in the Browse tab.
        </p>
      </div>
    )
  }

  if (loading && upgrades === null) return <p className={Styles.footNote}>Checking for updates…</p>
  if (error)
    return (
      <div className={Styles.empty}>
        <p className={Styles.errorText}>Couldn't check for updates. {error}</p>
        <SettingButton onClick={() => void check()} busy={loading}>
          <RefreshCw size={14} /> Retry
        </SettingButton>
      </div>
    )

  if (!upgrades || upgrades.length === 0) {
    return (
      <div className={Styles.empty}>
        <CheckCircle2 size={28} className={Styles.emptyIcon} />
        <h3>Everything is up to date</h3>
        <p>Your installed plugins match the latest versions in the catalog. Built-in plugins update with Jnana.</p>
        <SettingButton onClick={() => void check()}>
          <RefreshCw size={14} /> Check again
        </SettingButton>
      </div>
    )
  }

  return (
    <div className={Styles.list}>
      <div className={Styles.consoleHead}>
        <h3 className={Styles.subHeading}>{plural(upgrades.length, 'update')} available</h3>
        <SettingButton variant="primary" onClick={() => void updateAll()} busy={busy === '*'} disabled={busy !== null}>
          Update all
        </SettingButton>
      </div>
      {upgrades.map((u) => (
        <div ref={glassCard} key={u.installed.id} className={Styles.card}>
          <div className={Styles.cardMain}>
            <div className={Styles.cardHead}>
              <h4 className={Styles.cardName}>{u.installed.name}</h4>
              <span className={Styles.version}>
                v{u.installed.version} → v{u.entry.version}
              </span>
            </div>
            {u.entry.description && <div className={Styles.cardMeta}>{u.entry.description}</div>}
          </div>
          <div className={Styles.cardActions}>
            <SettingButton busy={busy === u.installed.id} disabled={busy !== null} onClick={() => void update(u)}>
              <ArrowUpCircle size={14} /> Update
            </SettingButton>
          </div>
        </div>
      ))}
    </div>
  )
}
