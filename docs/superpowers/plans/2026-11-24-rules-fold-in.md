# Rules fold-in (B0 = "Fold in")

Goal: keep the refresh engine (counters cadence) but apply it to the instruction layers the user can already
see and edit (global/chat system prompt, conversation instructions, project instructions). Retire Rules as a
separate list: Capabilities -> Rules, the Projects-view Rules pill, Settings -> Rules selection controls.

## Decisions
- **No data loss, no migration.** `ai_rules` / `ai_project_rules` rows are never deleted. Rust untouched.
- **One-time idempotent fold** (`foldLegacyRules()` in `core/aiRules.ts`, guarded by localStorage key
  `jnana.rules.folded.v1` and a "text already present" check), run at boot before any AI view loads:
  - a rule linked to a project -> appended to that project's `instructions` (it was active in every chat of that project);
  - a user-created (non-seeded text) rule not linked to a project -> appended to the global system prompt
    under "Rules you added earlier:". Seeded defaults that were not project-linked are skipped (they were off
    by default and are not user-authored).
  - toast once if anything moved ("Your AI Rules moved into your instructions ..."). Failure: log + keep the flag
    unset so it retries; never blocks anything.
  Why this and not "keep rows reaching the model hidden": a hidden layer the user cannot see or edit is the
  exact opacity B0 set out to remove. Why not fold session ticks: they were per-conversation and reset every new chat.
- **Reminder block** = `buildStandingBlock(userSystem, projectInstructions)` (replaces `buildRulesSystem` on the send path).
  Chat: tail copy only (front copy is already the leading user system prompt / project grounding), sent when the
  refresh fires or a web turn precedes. Agent: `rulesSystem` only when the refresh fires. Focused actions untouched.
  Refresh/engine failure -> `refresh:false`, send proceeds.
- **B1**: new pure `refreshState()` in `ruleEngine.ts` computes `{turnIndex, approxTokens, lastInjectedTurn}` from a
  per-conversation mark `{convId, turn, tokens}` (view state `ai.free.ruleInjected`); on fire, the mark is stored so
  both the turn counter and the token counter restart. Test: N=4, turns 1-12 refresh exactly at 4, 8, 12.
  The misleading `ponytail:` comment is removed.
- Drift / violation: already `experimental` (hidden unless Show developer options); kept. Top-K selection: meaningless
  with a single synthetic block -> UI removed, code kept (`selection` setting stays in the type, unused by send).
- `conversations.rule_ids` / `ai.free.ruleIds` plumbing stays (round-trips stored conversations) but no UI or send use.

## Tasks
- T1 (sonnet, core): `ruleEngine.ts` (+`refreshState`, remove ponytail comment, tests), `aiRules.ts`
  (`buildStandingBlock`, `foldLegacyRules`, tests), call fold at boot.
- T2 (sonnet, after T1): `FreeChat.tsx` send path, `ChatComposer.tsx` (drop Rules menu item/props/badge; do not touch the
  `getCurrentWebview` line), `aiLayers.ts` (drop rules layer), their tests.
- T3 (sonnet, parallel to T1): `ProjectsView.tsx` (drop pill), delete `RulesPicker.tsx`, `AdvancedAiPanel.tsx`
  (section -> "Reminders", copy about instructions, remove selection controls), tests.
- B2-B8: moot (folded), except B8 error state: fold failure is logged, not swallowed to an empty list.
