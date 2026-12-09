# Idle Constellation Screensaver Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third Jnana Motion effect: after N idle minutes, drifting constellations fade in over the app; any input dissolves them.

**Architecture:** One additive runtime hook (`idle(ms, fn, onWake?)`) so the screensaver can dismiss on input anywhere. The effect lives in its own file in the built-in motion plugin, drawn in one `overlay()` layer, animated with transform/opacity only, chained in ≤10 s segments by `every()`.

**Tech Stack:** TypeScript, Web Animations API via `ctx.motion`, SVG, Vitest (jsdom).

**Spec:** [docs/superpowers/specs/2026-11-25-idle-constellation-design.md](../specs/2026-11-25-idle-constellation-design.md)

## Global Constraints

- New `.ts` files carry the SPDX header (`// SPDX-License-Identifier: AGPL-3.0-only` + `// Copyright (c) 2026 Jnana Project`).
- Everything goes through `ctx.motion` (runtime) — no raw `setInterval`/`addEventListener`/`requestAnimationFrame`, no CSS/`<style>`, so panic (`mod+alt+m`), reduced motion and unload tear it down.
- Animate **transform + opacity only**. Never animate real UI; everything drawn lives in the plugin's own overlay layer.
- Settings: `constellation` toggle, default `false`; `constellationAfter` select `'1' | '2' | '5' | '10'` (minutes), default `'2'`.
- Scrim fade-in ~3000 ms; wake fade-out ~400 ms; ~5 constellations of 4–7 dots; segment ≤ 10 000 ms (`MAX_ANIMATION_MS`).
- Colours from tokens only (`var(--accent)`, `var(--text-2)`, `var(--scrim)`), never literals.
- Gates: `npx tsc --noEmit`, `npm test`, `npm run build`. **No commits unless the user asks** (CLAUDE.md).

## Review Focus

1. Settings change while the screensaver is showing (toggle off, or minutes changed) → it must close and the old idle trigger must not fire again. (Task 3 test)
2. Window hidden for hours → no animate calls while `document.hidden`; resumes on return. (Task 2 test)
3. Wake during the 3 s fade-in → fade-out still runs and the layer is removed; a second idle fire later builds a fresh layer, never two. (Task 2 test)
4. Panic / reduced motion turned on mid-show → runtime removes the layer; the next `onWake` must not throw on a removed layer. (Task 2 test)
5. Budget: a segment tick must stay well under the 50 calls/s plugin budget (≤ 20 charged calls per tick), so the plugin is never auto-disabled while left running. (Task 2 test)

---

### Task 1: `idle()` wake callback in the runtime

**Files:**
- Modify: `src/lib/motion/runtime.ts` (`MotionApi.idle` type ~line 62, `idle:` impl ~line 345)
- Modify: `examples/types/jnana-plugin.d.ts:357`
- Test: `src/lib/motion/runtime.test.ts`

**Interfaces:**
- Produces: `idle(ms: number, fn: () => void, onWake?: () => void): () => void` — `onWake` runs once on the first pointer/key/wheel input after `fn` fired (through `run`, so faults/panic/reduced apply), then the timer re-arms as today. Without a prior `fn` fire, input never calls `onWake`.

- [ ] **Step 1: Write failing test** `it('idle calls onWake once, only after it fired')` with fake timers: `idle(1000, fn, wake)`; dispatch `pointermove` at 500 ms → `wake` not called; advance to 1000 ms → `fn` called once; dispatch `keydown` → `wake` called once; dispatch another `keydown` → still once; advance 1000 ms → `fn` called twice.
- [ ] **Step 2:** `npx vitest run src/lib/motion/runtime.test.ts` → new test FAILS (`wake` never called).
- [ ] **Step 3:** Implement — a `fired` flag set in `fire`, checked/cleared in `poke` before re-arming. Update the `MotionApi` doc comment and the `.d.ts` signature + one-line doc (“`onWake`: first input after `fn` fired — use it to dismiss an idle effect”).
- [ ] **Step 4:** Same command → all runtime tests PASS; `npx tsc --noEmit` clean.

### Task 2: Constellation effect

**Files:**
- Create: `src/plugins/motion/constellation.ts`
- Test: `src/plugins/motion/constellation.test.ts` (mirror `effects.test.ts` setup: `animateSpy` on `Element.prototype.animate`, `__resetMotionForTests`, `resetPluginBudget`)

**Interfaces:**
- Consumes: `MotionApi` from `src/lib/motion/runtime.ts` (incl. Task 1's `onWake`, used by Task 3, not here).
- Produces: `export function showConstellation(motion: MotionApi): () => void` — builds and starts the show; returns `close()` (fade out ~400 ms, then remove layer and stop the chain; idempotent; safe if the layer is already gone).
- Exported constants for tests: `CONSTELLATIONS = 5`, `SEGMENT_MS = 8000`.

Approach: `motion.overlay()` → backdrop div (`background: var(--scrim)`, final opacity set in style, `animate` 0 → final over 3000 ms) + 5 `<svg>`s at random viewport spots, each 4–7 `<circle>`s joined by a faint `<path>` (stroke `var(--accent)`, low opacity). Each segment, per constellation: one drift `animate` from current to a new nearby `translate()` (set the end transform in `style` first, `fill` not needed), plus opacity twinkle on 2 random dots. `motion.every(SEGMENT_MS, tick)`; `tick` returns early while `document.hidden`. Return `null`-safe: if `overlay()` is null (reduced/panic), return a no-op close.

- [ ] **Step 1: Write failing tests:**
  - `it('draws one layer of 5 constellations of 4–7 dots')` — one `[data-motion-layer]`, 5 `svg`, each with 4–7 `circle`.
  - `it('only animates nodes inside its own layer')` — every `animateSpy.mock.contexts` entry is inside the layer.
  - `it('a segment tick stays under 20 animate calls')` — advance `SEGMENT_MS`, count new calls ≤ 20.
  - `it('skips ticks while the window is hidden')` — stub `document.hidden = true`, advance `SEGMENT_MS` → 0 new calls; set false, advance → calls resume.
  - `it('close fades out, then removes the layer and stops ticking')` — `close()`; layer still present; advance 400 ms → layer gone; advance `SEGMENT_MS` → 0 new calls; calling `close()` again does not throw.
  - `it('close after panic removed the layer does not throw')` — `panicMotion()` then `close()`.
- [ ] **Step 2:** `npx vitest run src/plugins/motion/constellation.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `showConstellation` per the approach above.
- [ ] **Step 4:** Same command → PASS; `npx tsc --noEmit` clean.

### Task 3: Wire into Jnana Motion + settings

**Files:**
- Modify: `src/plugins/motion/index.ts` (settings fields, `apply`)
- Modify: `docs/claude-feature-notes.md` (Motion plugins section: built-in list + `idle` `onWake`)
- Test: `src/plugins/motion/index.test.ts` (create; init `motionPlugin` with a minimal fake ctx exposing `motion` from `createMotionApi`, `ui.registerSettings` capturing `onChange`, `storage.get` resolving `{}`)

**Interfaces:**
- Consumes: `showConstellation(motion): () => void` (Task 2); `motion.idle(ms, fn, onWake)` (Task 1).

`apply(values)`: when `constellation === true`, (re)register `motion.idle(Number(values.constellationAfter ?? '2') * 60_000, () => { close = showConstellation(motion) }, () => { close?.(); close = null })`. Any settings change first unsubscribes the previous idle and calls `close?.()`. Settings copy: label “Idle constellation”, hint “After a quiet spell, drifting constellations fill the screen. Any key or mouse move brings you back.”; “Start after” select with options `1 minute / 2 minutes / 5 minutes / 10 minutes`.

- [ ] **Step 1: Write failing tests:**
  - `it('shows after the chosen idle time and closes on input')` — `onChange({ constellation: true, constellationAfter: '1' })`; advance 60 000 ms → one layer; dispatch `keydown`, advance 400 ms → no layer.
  - `it('turning it off mid-show closes it and stops the trigger')` — show it, `onChange({ constellation: false })` → layer gone after 400 ms; advance 10 min → still none.
  - `it('changing minutes re-arms with the new delay')` — on at `'10'`, change to `'1'` → shows at 60 000 ms.
- [ ] **Step 2:** `npx vitest run src/plugins/motion/index.test.ts` → FAIL.
- [ ] **Step 3:** Implement wiring + settings fields; update the plugin doc comment (“two built-in effects” → three) and the feature-notes Motion section.
- [ ] **Step 4:** `npx tsc --noEmit && npm test && npm run build` → all green.
- [ ] **Step 5:** Ask the user to check in `npm run tauri dev`: Settings → Plugins → Jnana Motion → Idle constellation on, Start after 1 minute; wait; confirm the look, that typing/moving dismisses it, and that `Ctrl+Alt+M` kills it.
