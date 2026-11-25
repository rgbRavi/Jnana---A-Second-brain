// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The body of a plugin's dashboard card: the blocks it declared, drawn with the
// host's own controls. Same idea as the rail's block panels — a worker plugin has
// no DOM, so it sends data and this renders it.

import { useSyncExternalStore } from 'react'
import PluginErrorBoundary from '../../../ui/PluginErrorBoundary'
import { PluginBlocks } from '../../../ui/plugins/PluginBlocks'
import {
  getContributionsVersion,
  getDashboardCard,
  subscribeContributions,
  type DashboardCardKey,
} from '../../../lib/pluginContributions'

export function PluginCardBody({ cardKey }: { cardKey: DashboardCardKey }) {
  useSyncExternalStore(subscribeContributions, getContributionsVersion, getContributionsVersion)
  const card = getDashboardCard(cardKey)
  if (!card) return null
  return (
    // Deliberately not keyed on the global contributions version: that bumps on any
    // plugin's update, and a remount would drop keyboard focus in this card. A stuck
    // crash still clears on reload — unloading removes the card, so re-enabling
    // mounts a fresh boundary.
    <PluginErrorBoundary name={card.title} pluginId={card.pluginId}>
      <PluginBlocks blocks={card.blocks} onAction={card.onAction} />
    </PluginErrorBoundary>
  )
}
