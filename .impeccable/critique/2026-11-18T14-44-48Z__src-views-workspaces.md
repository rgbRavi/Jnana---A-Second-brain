---
target: src/views/workspaces
total_score: 25
p0_count: 0
p1_count: 2
timestamp: 2026-11-18T14-44-48Z
slug: src-views-workspaces
---
Method: dual-agent (A: design review · B: detector). Browser overlay skipped (Tauri WebView, no IPC). Source-only. Parent re-verified A's claims; A's line numbers were off (cited past EOF), corrected below. Dropped A's vault-scope worry: CanvasStatic resolves via resolveNoteByTitle(…, getActiveVaultId()).

## Design Health Score: 25/40, Acceptable

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | No loading state on list (Workspaces.tsx:55 hides empty copy, shows nothing) |
| 2 | Match System / Real World | 3 | "Needs indexing" / "Edited since last embedded" leaks implementation (WorkspaceInsights.tsx:162) |
| 3 | User Control and Freedom | 3 | Close ✕ adjacent to Delete in header (Workspace.tsx:128-146) |
| 4 | Consistency and Standards | 2 | Emoji headings/stats vs lucide everywhere else; collection Rename/Delete as bare text (CollectionsBar.tsx:103) |
| 5 | Error Prevention | 2 | Icon = free-text input, no picker (WorkspaceEditDialog.tsx) |
| 6 | Recognition Rather Than Recall | 3 | Canvas tool shortcuts only in title |
| 7 | Flexibility and Efficiency | 2 | No search/sort on workspace list; card actions unreachable by keyboard |
| 8 | Aesthetic and Minimalist Design | 2 | ~14-control canvas toolbar; 5-stat row + 4 panels on dashboard |
| 9 | Error Recovery | 2 | 10+ `.catch(() => {})` — failed load looks like empty workspace |
| 10 | Help and Documentation | 3 | Templates seed collections; one-line empty state otherwise |
| **Total** | | **25/40** | **Acceptable** |

## Anti-Patterns Verdict

LLM: not slop structurally, but Dashboard/Insights carry the template tell: emoji panel titles (📌🕑📖📥 WorkspaceDashboard.tsx:130-174; 🌱🏷🧠🔗 WorkspaceInsights.tsx:130-180), "✨" empty states (WorkspaceInsights.tsx:132,148,166), and a 5-StatCard hero row with literal hex accents (WorkspaceDashboard.tsx:121-125) over a 4-panel identical card grid. Workspace list is an auto-fill card grid with dashed add-tile duplicating header CTA.

Deterministic: detector exit 2, 6 advisory hits, all canvas.module.css. 5× design-system-color = black shadow alphas (29, 35, 244, 385, 612) — FP for theming, could use --shadow-*. 1× radius literal (188) — minor real. No raw white-wash, no --surface-1, no side-stripes, no gradient text. Detector misses the emoji/hex-in-TSX issues (it scans CSS colour, not JSX props). Glass: backdrop-filter blur on canvas toolbar/zoom/fullscreen (380, 607, 716) bypasses --fx-* tokens (CLAUDE.md rule).

## Priority Issues

[P1] Keyboard/a11y holes in core nav. Card is role=button div, Enter only, no Space (Workspaces.tsx:63-73); edit/delete are opacity:0 until :hover, no :focus-within (Workspaces.module.css:127-139) — keyboard tabs onto invisible buttons. Tabs lack tablist/tab/aria-selected (Workspace.tsx:149-165). Canvas .openCorner hover-only (canvas.module.css:360). Edit dialog no role=dialog/aria-modal/focus trap (WorkspaceEditDialog.tsx:89). Fix: real button/link card + `.card:focus-within .cardActions{opacity:1}`, tablist semantics + arrow keys, dialog roles. → /impeccable harden

[P1] Failures look like emptiness. deleteWorkspace unguarded (Workspaces.tsx:43) and collection delete — no toast on failure (violates "failed writes must say so"). Loads swallowed: Workspaces.tsx:26, WorkspaceDashboard.tsx:50-51, WorkspaceInsights.tsx:47,54, WorkspaceNotes.tsx:57,72, favourites toggles 91,94 (silent write failure), AddToWorkspaceMenu.tsx:46. Fix: toast.error + return on writes; inline "Couldn't load — Retry" on reads; loading line/skeleton. → /impeccable harden

[P2] Dashboard/Insights = emoji + hero-stat template. Fix: lucide icons, demote stats to one meta line ("42 notes · 17 links · 3 PDFs"), drop hex accents, rename "Needs indexing" in plain words, drop ✨, land empty workspaces on Notes tab not empty Dashboard. → /impeccable distill

[P2] Canvas toolbar overload. ~14 visible controls (CanvasToolbar.tsx:99-302) in a 999px pill that wraps badly; pen size shown twice; native range/checkbox; hand-rolled Esc listener instead of useEscapeKey; glass off --fx-*. Fix: Tools / Insert(one Add menu) / View / More clusters. → /impeccable distill

[P3] Workspace list = card grid + duplicate CTA, no search/sort, truncated names without title. Fix: dense list (name, count, last edited), single CTA. → /impeccable layout

## Persona Red Flags

Alex (power user): no keyboard path to card actions, no tab shortcuts, no list search/sort, collection rename = select chip then text link.
Sam (a11y): invisible tab stops on cards, tabs without ARIA, swatches named "Color #hex", dialog without role/focus trap, .iconBtn ~21px target.
Priya (student, a term of courses): University Course template is good; then lands on empty Dashboard, meets "Needs indexing" jargon, no archive for finished terms, Close vs Delete ambiguous.

## Minor Observations

- Dead `borderLeftColor` inline style on card (Workspaces.tsx:66) — CSS sets no border-left width; delete.
- Inline-styled dot span in header (Workspace.tsx:123).
- Raw rem spacing (0.9rem, 1.1rem, 0.82rem) bypasses --space-* in Workspaces.module.css.
- .collActionBtn at --text-3 / 0.75rem: low contrast.
- Workspace "not found" has only back link.
- Radius literal canvas.module.css:188 → --radius-xs.

## Questions to Consider

- Workspace = saved set of notes. Does it need Dashboard and Insights as separate tabs, or one Overview?
- Would a plain list fit a student's term (course, status, last touched) better than cards?
- Should the canvas toolbar recede until used, so a blank canvas feels calm?
