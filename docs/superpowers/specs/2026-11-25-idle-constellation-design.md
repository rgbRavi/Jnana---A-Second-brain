# Idle constellation screensaver — design (small change)

## Intent
Showcase what `ctx.motion` can do **and** be something the user leaves running: after a quiet period,
a calm field of drifting constellations fades in over Jnana; the first input dissolves it.

## Goals / non-goals / anti-goals
- Goals: impressive at first glance; cheap enough to run for hours; dismisses on *any* input.
- Non-goals: interactive constellations, per-note data in the stars, a user-tunable look.
- Anti-goals: blocking or delaying anything (layer stays click-through); noticeable CPU/GPU while
  running; lingering after the user is back.

## Approaches
- **A (picked):** third toggle in built-in Jnana Motion + additive runtime hook — `idle(ms, fn, onWake?)`,
  `onWake` fires on the first input after `fn` fired. Clean dismissal anywhere; gives future plugins a
  screensaver hook. Cost: plugin API change (runtime + `jnana-plugin.d.ts` + test).
- B: no runtime change, dismiss via `listen()` on `main`/`sidebar`/`rail` — misses input outside anchors
  (body focus, dialogs, gaps), so it lingers.
- C: sample third-party plugin in `examples/` — must be installed by hand; same gaps as B or needs A anyway.

## Design
- **Runtime** (`src/lib/motion/runtime.ts`): `idle(ms, fn, onWake?)`. After `fn` fires, the next
  pointer/key/wheel input calls `onWake` once (through `run`, so faults/panic/reduced apply), then re-arms
  as today. Backward compatible. Mirror in `examples/types/jnana-plugin.d.ts`; test in `runtime.test.ts`.
- **Plugin** (`src/plugins/motion/`): settings `constellation` (toggle, default off) and `constellationAfter`
  (select: 1 / 2 / 5 / 10 min, default 2). On idle: one `overlay()` with a soft `--scrim` backdrop fading in
  over ~3 s, plus ~5 SVG constellations (4–7 dots + faint lines each), accent-tinted.
- **Cheap to leave running:** each constellation drifts and twinkles **as one unit** — transform + opacity
  only (compositor work, no per-frame JS). Segments ≤ 10 s are chained via `every()`, re-aimed to a new
  random drift each time; ~2 animate calls per constellation per segment, far under the ~50 calls/s budget.
  Chaining pauses while `document.hidden`.
- **Wake:** `onWake` fades the layer out (~400 ms) and removes it; `every` chain unsubscribed.
- Panic / unload: existing runtime teardown covers it. Reduced motion is **not** a teardown (it only
  refuses new work), so `onWake` runs outside `run` — gated only on the plugin being alive — or the scrim
  could never be dismissed. (Fixed after final review.)
- Not idle: a playing `<video>`/`<audio>` (e.g. a lecture recording) or a focused iframe embed skips the
  show; the trigger stays armed. (Added after final review.)

## Left to the builder
Exact dot layouts (random per constellation, seeded per show), colours from tokens (`--accent`,
`--text-3`), easing curves, scrim opacity.
