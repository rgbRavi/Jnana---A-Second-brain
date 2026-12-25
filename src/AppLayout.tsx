// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useRef, Suspense } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { eventBus } from "./lib/eventBus";
import { log, logEvent } from "./lib/logger";
import { purgeExpiredTrash } from "./core/notes";
import { requestChatAction } from "./hooks/useChatHistory";
import { goToAiMode } from "./hooks/aiNav";
import { initRunManager } from "./core/ai/agent/runManager";
import { loadAgents } from "./core/ai/agent/agentStore";
import { loadUserTools } from "./core/ai/agent/userTools";
import { loadTemplates } from "./core/templates/templateStore";
import { runReviewSweep } from "./core/agentRuns";
import { installCloseGuard } from "./core/closeGuard";
import { foldLegacyRulesOnce } from "./core/aiRules";
import { openNoteInWorking, useNotesSubView, getNotesSubView, setNotesSubView } from "./views/notes/working/useWorkingLayout";
import type { Note } from "./types";
import { toast } from "./lib/toast";
import { Sidebar } from "./ui/Sidebar";
import { FileExplorer } from "./ui/folders/FileExplorer";
import { RightRail } from "./ui/rail/RightRail";
import { Toaster } from "./ui/Toaster";
import { DialogHost } from "./ui/DialogHost";
import { AgentEditorHost } from "./ui/agents/AgentEditor";
import { ToolEditorHost } from "./ui/agents/ToolEditor";
import { TemplatesHost } from "./ui/templates/TemplatesHost";
import { installAutoStart } from "./ui/agents/autoStart";
import { CommandPalette } from "./ui/CommandPalette";
import { PdfRefViewerHost } from "./ui/PdfRefViewerHost";
import { PluginWidgetHost } from "./ui/PluginWidgetHost";
import { AppBackdrop } from "./ui/AppBackdrop"
import { Tooltip } from "./ui/Tooltip";
import { revealSetting, type SettingEntry } from "./ui/settings/settingsIndex";
import { NoteCreator } from "./ui/editor/NoteCreator";
import { ThemeStudioOverlay } from "./ui/settings/appearance/ThemeStudioOverlay";
import { NotesProvider, useNotesContext } from "./context/NotesContext";
import { TranscriptionProvider } from "./context/TranscriptionContext";
import { useActiveVaultId } from "./hooks/useVaults";
import { useWorkspaceScopeGuard } from "./hooks/useWorkspaceScopeGuard";
import { setVaultScope } from "./core/ai";
import { DEFAULT_VAULT_ID } from "./types";
import { useSaveLastOpened } from "./hooks/useSaveLastOpened";
import { getGeneralSettings } from "./hooks/useGeneralSettings";
import { useTheme } from "./hooks/useTheme";
import { useInstalledFonts } from "./hooks/useInstalledFonts";
import { usePdfTextIndex } from "./hooks/usePdfTextIndex";
import { usePdfAnnotationIndex } from "./hooks/usePdfAnnotationIndex";
import { useMarkdownMirror } from "./hooks/useMarkdownMirror";
import { setViewState } from "./hooks/useViewState";
import { useWorkspaceTab, workspaceIdFromPath } from "./views/workspaces/useWorkspaceTab";
import { decideGate } from "./core/onboarding/gate";
import { getOnboardingState, markLaunch, openOnboarding } from "./hooks/useOnboarding";
import { OnboardingOverlay } from "./ui/onboarding/OnboardingOverlay";
import { OnboardingNudge } from "./ui/onboarding/OnboardingNudge";
import AppStyles from "./App.module.css"

// HashRouter always boots at "/", so the app forgets which view you were on.
// Persist the last route and restore it on launch (the Notes sub-view —
// gallery vs the Desk — already persists separately, so restoring /notes
// lands you back on the Desk). Captured at module load, *before* any effect
// can overwrite it with the initial "/".
const LAST_ROUTE_KEY = "jnana.lastRoute.v1"
const initialRoute = (() => {
    try {
        return localStorage.getItem(LAST_ROUTE_KEY)
    } catch {
        return null
    }
})()

const isSettingsPath = (p: string) => p === "/settings" || p.startsWith("/settings/")

function AppInner() {
    useSaveLastOpened()
    // Reconciles the localStorage boot mirror against the SQLite-stored active
    // theme (source of truth) and seeds built-in presets on first run — runs
    // once regardless of whether the user ever opens Settings → Appearance.
    useTheme()
    // Load user-installed @font-face rules at boot so a theme using a custom
    // family renders without opening Settings (mirrors useTheme's boot mount).
    useInstalledFonts()
    // Extract text from notes' PDF attachments after save (note row exists by
    // then) so PDF contents are searchable in keyword + AI search.
    usePdfTextIndex()
    usePdfAnnotationIndex()
    useMarkdownMirror()
    const { pathname } = useLocation()
    const navigate = useNavigate()
    const { create, update, notes } = useNotesContext()
    const activeVaultId = useActiveVaultId()
    useWorkspaceScopeGuard()
    // Keep RAG retrieval constrained to the active vault app-wide (orthogonal to
    // the workspace scope the AI view may set) — so AI never surfaces notes from
    // another vault. Recomputed as notes are created / moved between vaults.
    useEffect(() => {
        setVaultScope(new Set(notes.filter((n) => (n.vaultId ?? DEFAULT_VAULT_ID) === activeVaultId).map((n) => n.id)))
    }, [notes, activeVaultId])
    // One-time: move legacy AI Rules into the instruction layers (idempotent).
    useEffect(() => { void foldLegacyRulesOnce() }, [])
    // Restore the last route once on launch (before the save effect below can
    // overwrite the stored value with the initial "/").
    const restoredRef = useRef(false)
    useEffect(() => {
        if (restoredRef.current) return
        restoredRef.current = true
        logEvent('info', 'lifecycle', 'App ready', {
            event: 'startup',
            durationMs: performance.now(),
            data: { route: pathname, userAgent: navigator.userAgent },
        })
        const startup = getGeneralSettings().startupView
        const target = startup === 'last' ? initialRoute : startup
        if (target && target !== pathname) {
            navigate(target, { replace: true })
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    // Purge trash older than the retention window, once per launch. Fire-and-forget:
    // a failure here must never block the app. 0 days = keep forever (command no-ops).
    useEffect(() => {
        void purgeExpiredTrash(getGeneralSettings().trashRetentionDays).catch((e) =>
            log.error('trash purge failed', e),
        )
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    // Agent runs: mark stale runs interrupted, then expire review folders at launch and daily.
    useEffect(() => {
        void initRunManager().catch((e) => log.error('Agent run manager init failed', e))
        void loadAgents().catch((e) => log.error("Agent store load failed", e))
        void loadUserTools().catch((e) => log.error("Tool store load failed", e))
        void loadTemplates().catch((e) => log.error("Template store load failed", e))
        void runReviewSweep()
        const t = window.setInterval(() => void runReviewSweep(), 86_400_000)
        return () => window.clearInterval(t)
    }, [])
    // Agents that start when something happens.
    useEffect(() => installAutoStart(), [])
    // Flush pending autosaves before the window closes (see core/closeGuard).
    useEffect(() => installCloseGuard(), [])
    // zoomHotkeysEnabled (tauri.conf.json) is what lets trackpad pinch reach the
    // page at all (wry ties WebView2's pinch setting to it). Pinch arrives as
    // ctrl+wheel: surfaces that zoom (graph, canvas) consume it first; anything
    // left over would page-zoom the whole UI, so swallow it here. Ctrl +/-/0
    // still zoom the app (text resize).
    useEffect(() => {
        const onWheel = (e: WheelEvent) => {
            if (e.ctrlKey && !e.defaultPrevented) e.preventDefault()
        }
        window.addEventListener('wheel', onWheel, { passive: false })
        return () => window.removeEventListener('wheel', onWheel)
    }, [])
    // Suppress the WebView's native context menu (Back/Reload). Reload bypasses
    // registerCloseFlush, so pending autosaves would be lost. Bubble phase, so
    // Jnana menus that preventDefault/handle first still win. Text fields and
    // CodeMirror (which has its own menu) keep the native behaviour. Skipped in
    // dev so Inspect Element stays available.
    useEffect(() => {
        if (import.meta.env.DEV) return
        const onContextMenu = (e: MouseEvent) => {
            const el = e.target instanceof Element ? e.target : null
            const keepNative = el && (el.closest('input, textarea') || (el.closest('[contenteditable]') && !el.closest('.cm-editor')))
            if (!keepNative) e.preventDefault()
        }
        document.addEventListener('contextmenu', onContextMenu)
        return () => document.removeEventListener('contextmenu', onContextMenu)
    }, [])
    // Count this boot and decide whether the first-run wizard opens. markLaunch
    // is idempotent per process, so StrictMode's double-invoke can't double-count.
    useEffect(() => {
        markLaunch()
        if (decideGate(getOnboardingState()) === 'wizard') openOnboarding()
    }, [])
    // A worker plugin has no DOM and no toast module of its own, so `toast:*` on
    // the bus is its only way to say anything to the user. Main-thread plugins can
    // use it too; the payload is plain text, never markup.
    useEffect(() => {
        const show = (variant: 'info' | 'success' | 'error') => (payload: unknown) => {
            const text = typeof payload === 'string' ? payload : String((payload as { message?: string })?.message ?? '')
            if (text.trim()) toast[variant](text.slice(0, 300))
        }
        const handlers = {
            'toast:info': show('info'),
            'toast:success': show('success'),
            'toast:error': show('error'),
        }
        for (const [event, handler] of Object.entries(handlers)) eventBus.on(event, handler)
        return () => {
            for (const [event, handler] of Object.entries(handlers)) eventBus.off(event, handler)
        }
    }, [])
    // Remember the current route for next launch.
    useEffect(() => {
        logEvent('debug', 'nav', `Route ${pathname}`, { event: 'route' })
        eventBus.emit('route:changed', { path: pathname })
        try {
            if (!isSettingsPath(pathname)) localStorage.setItem(LAST_ROUTE_KEY, pathname)
        } catch {
            /* storage unavailable */
        }
    }, [pathname])
    // Capture the route we came from whenever Settings opens, from ANY entry point
    // (sidebar, command palette, dashboard, in-view links) — so Settings' Back
    // button returns there. Central so no entry point has to remember to do it.
    const prevPathRef = useRef(pathname)
    useEffect(() => {
        if (isSettingsPath(pathname) && !isSettingsPath(prevPathRef.current)) {
            setViewState<string>("settings.returnTo", prevPathRef.current)
        }
        prevPathRef.current = pathname
    }, [pathname])
    // Ctrl/⌘+Shift+E — jump to the Desk from anywhere; when already
    // on /notes it toggles back to the gallery. Non-intrusive (no existing binding)
    // and intuitive ("E" for the editor desk).
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'e' || e.key === 'E')) {
                e.preventDefault()
                if (pathname !== '/notes') {
                    setNotesSubView('working')
                    navigate('/notes')
                } else {
                    setNotesSubView(getNotesSubView() === 'working' ? 'gallery' : 'working')
                }
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [navigate, pathname])
    // Opening a note (a clicked wikilink, or the peek modal's "Edit in Working
    // Notes") routes to the Notes desk and opens it as a tab. Global so it works
    // from any view (Canvas, Search, an editor's wikilink, …).
    useEffect(() => {
        const handler = (note: Note) => {
            // Remember where the jump came from (a workspace, search, home, …) so
            // Desk can offer a "← Back" that returns there. Only capture
            // real origins — opening another note while already on /notes must not
            // overwrite the original origin with '/notes'.
            if (pathname !== "/notes") setViewState<string | null>('notes.returnTo', pathname)
            // Pass the note's vault so opening from anywhere (search, a wikilink,
            // a cross-vault peek) switches to that vault's desk.
            openNoteInWorking(note.id, note.vaultId ?? undefined)
            if (pathname !== "/notes") navigate("/notes")
        }
        eventBus.on('note:navigate', handler)
        return () => eventBus.off('note:navigate', handler)
    }, [navigate, pathname])
    // Jump to one setting from somewhere with no router (a live-editor widget).
    useEffect(() => {
        const handler = (e: Pick<SettingEntry, 'tab' | 'anchor' | 'label'>) => {
            navigate('/settings/' + e.tab)
            revealSetting(e.anchor, e)
        }
        eventBus.on('settings:reveal', handler)
        return () => eventBus.off('settings:reveal', handler)
    }, [navigate])
    // "Open chat" on an agent-run finish toast: load that chat in the AI view.
    useEffect(() => {
        const handler = (e: { conversationId: string }) => {
            requestChatAction('chat', { type: 'load', id: e.conversationId })
            goToAiMode('chat')
            navigate('/ai')
        }
        eventBus.on('agent:openChat', handler)
        return () => eventBus.off('agent:openChat', handler)
    }, [navigate])
    // Navigate from somewhere with no router (see startAgentFrom).
    useEffect(() => {
        const handler = ({ path }: { path: string }) => navigate(path)
        eventBus.on('app:navigate', handler)
        return () => eventBus.off('app:navigate', handler)
    }, [navigate])
    // Materialize a pseudo-note when a missing `[[wikilink]]` is clicked (read/
    // edit mode). The graph handles its own pseudo-node clicks locally.
    useEffect(() => {
        const handler = async ({ title }: { title: string }) => {
            try {
                const created = await create(title, '')
                toast.success(`Created “${created.title}”`)
                eventBus.emit('note:navigate', created)
            } catch {
                toast.error('Could not create the note.')
            }
        }
        eventBus.on('wikilink:create', handler)
        return () => eventBus.off('wikilink:create', handler)
    }, [create])
    // The current workspace's remembered tab (useWorkspaceTab store) — the
    // composer is suppressed on the freeform Canvas, which owns its own surface.
    const wsTab = useWorkspaceTab(workspaceIdFromPath(pathname))
    // The floating composer lives on the capture surfaces (Home, Notes gallery,
    // and a workspace page — where new notes auto-add to the active workspace).
    const notesSubView = useNotesSubView()
    const onCanvasTab = pathname.startsWith("/workspaces/") && wsTab === 'canvas'
    // Suppress it on the Desk (its tab-strip ＋ creates notes, and a
    // floating composer would overlap the editor) and on the Canvas.
    const onWorkingDesk = pathname === "/notes" && notesSubView === 'working'
    const showComposer =
        (pathname === "/" || pathname === "/notes" || pathname.startsWith("/workspaces/")) &&
        !onCanvasTab &&
        !onWorkingDesk
    const inSettings = isSettingsPath(pathname)
    return (
        <div className={AppStyles.appShell}>
            {/* First child, so the backdrop (the user's wallpaper, or a plugin's)
                paints over the body background and under every surface — it can
                never sit on top of the UI. */}
            <AppBackdrop />
            {!inSettings && <Sidebar />}
            {!inSettings && <FileExplorer />}
            <main data-anchor="main" className={AppStyles.mainContent}>
                {!inSettings && <OnboardingNudge />}
                <Suspense fallback={null}>
                    <Outlet />
                </Suspense>
                {showComposer && <NoteCreator onCreate={create} onUpdate={update} />}
            </main>
            {!inSettings && <RightRail />}
            <CommandPalette />
            <PdfRefViewerHost />
            <PluginWidgetHost />
            <Tooltip />
            <Toaster />
            <DialogHost />
            <AgentEditorHost />
            <ToolEditorHost />
            <TemplatesHost />
            <ThemeStudioOverlay />
            <OnboardingOverlay />
        </div>
    )
}

export default function AppLayout(){
    return (
        <NotesProvider>
            <TranscriptionProvider>
                <AppInner />
            </TranscriptionProvider>
        </NotesProvider>
    )
}