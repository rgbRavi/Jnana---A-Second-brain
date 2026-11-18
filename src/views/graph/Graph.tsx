// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useMemo } from "react"
import { GraphView } from "../../ui/graph/GraphView"
import { useNotesContext } from "../../context/NotesContext"
import { useActiveVaultId } from "../../hooks/useVaults"
import { DEFAULT_VAULT_ID } from "../../types"
import { useScopedNoteIds } from "../../hooks/useScopedNoteIds"
import { inScope } from "../../lib/scopeNotes"
import { ScopeChip } from "../../ui/ScopeChip"

function Graph(){

    // Use the single app-wide notes instance from AppLayout, not a fresh one.
    const { create, update, remove, notes } = useNotesContext()
    // Scope the main graph to the active vault (Obsidian-style) — switching vaults
    // swaps which nodes/edges appear, via GraphView's existing scopeIds path.
    const activeVaultId = useActiveVaultId()
    const { workspaceId, noteIds, loading } = useScopedNoteIds()
    const scopeIds = useMemo(
        () => new Set(inScope(notes.filter((n) => (n.vaultId ?? DEFAULT_VAULT_ID) === activeVaultId), noteIds).map((n) => n.id)),
        [notes, activeVaultId, noteIds],
    )
    return(
        <div className="graph-view">
            <ScopeChip />
            <div className="graph-view-body">
                {loading
                    ? <div className="note-empty">Loading graph…</div>
                    : <GraphView onCreate={create} onUpdate={update} onRemove={remove} scopeIds={scopeIds} scopeNoun={workspaceId ? "workspace" : "vault"} />}
            </div>
        </div>
    )
}


export default Graph