# Sample Agent — a Jnana plugin that adds to the AI

The reference plugin for **`ctx.ai`**. It needs the `ai` permission to add to
Jnana's agents and `notes` so its tools can read them, and it runs sandboxed
(`"runtime": "worker"`).

It adds:

- the tool **Vault statistics** (`vault_stats`): note and word counts;
- the tool **Make a digest** (`make_digest`): a note linking every note that
  mentions a topic;
- the output **Digests**, which that tool makes;
- the limit **Statistics lookups** (1–20, default 5) on Vault statistics;
- **Recent note titles**, something an agent can read before it starts;
- the trigger **You ask for a digest**, fired by the palette command
  **Start digest agents**;
- the setting **Digest** → **Length** (Short links at most 5 notes);
- the agent **Digest writer**, which uses both tools and Jnana's `search_notes`,
  and reads the recent titles first.

## Load it

Settings → Plugins → Developer → **Load Local Plugin** → pick this folder. There
is no build step: `manifest.json` points `main` straight at `src/index.js`.

## Try it

With AI turned on, type in a chat:

    @Digest writer make a digest about <topic>

The agent asks before starting. The digest note waits in a review folder until
you approve it.

A plugin's agent has no editor of its own, so to change it: in the right rail's
**Agents** panel, right-click **Digest writer** → **Duplicate to edit**, then
right-click the copy → **Edit**. There you find:

- **What it reads first**: Recent note titles is on;
- **When it starts**: turn on **You ask for a digest**, then run **Start digest
  agents** from the command palette. A card asks before anything runs, unless
  **Run without asking** is set to Always allow;
- **Digest**: the Length setting;
- **Limits**: Statistics lookups and, once a trigger is on, the number of
  automatic starts a day.

## What to copy

- **Order.** Each part may only name what is already registered: limits before
  the tools that list them, tools before outputs, and everything before the
  agent. A refused part is not an error: it shows as a warning in the Plugin
  Console (Settings → Plugins).
- **Ids** are local (`^[a-z0-9_-]{1,40}$`); Jnana puts your plugin id in front.
- **Writing.** While an agent is using your tool, direct note and media writes are
  refused.
  Use `run.emit`, so the user reviews the result first.
- **Stopping.** Honour `run.signal`: it aborts when the user stops the run, the
  call times out (5 minutes) or the plugin is turned off. A sandboxed tool that
  never answers keeps your direct writes refused until the plugin is turned off
  and on.
- **Older Jnana** has no `ctx.ai`, or one without the newer methods, so call
  them as `ctx.ai?.registerLimit?.(…)`. Don't list a part that wasn't
  registered: a tool naming an unknown limit is refused. `run.settings` and
  `run.budget` are missing there too.
- **Privacy.** What `collect` returns and a trigger's text go to the user's AI
  provider. Setting values are saved with the agent and exported with it: never
  ask for a key or password there.

## Test

`npx vitest run examples/sample-agent-plugin/smoke.test.js` drives `init(ctx)` and
the tools against a stub host.
