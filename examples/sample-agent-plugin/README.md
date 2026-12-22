# Sample Agent — a Jnana plugin that adds to the AI

The reference plugin for **`ctx.ai`**. It needs the `ai` permission to add to
Jnana's agents and `notes` so its tools can read them, and it runs sandboxed
(`"runtime": "worker"`).

It adds:

- the tool **Vault statistics** (`vault_stats`): note and word counts;
- the tool **Make a digest** (`make_digest`): a note linking every note that
  mentions a topic;
- the output **Digests**, which that tool makes;
- the agent **Digest writer**, which uses both tools and Jnana's `search_notes`.

## Load it

Settings → Plugins → Developer → **Load Local Plugin** → pick this folder. There
is no build step: `manifest.json` points `main` straight at `src/index.js`.

## Try it

With AI turned on, type in a chat:

    @Digest writer make a digest about <topic>

The agent asks before starting. The digest note waits in a review folder until
you approve it.

## What to copy

- **Order.** Register tools, then outputs, then agents. A refused part is not an
  error: it shows as a warning in the Plugin Console (Settings → Plugins).
- **Ids** are local (`^[a-z0-9_-]{1,40}$`); Jnana puts your plugin id in front.
- **Writing.** While an agent is using your tool, direct note and media writes are
  refused.
  Use `run.emit`, so the user reviews the result first.
- **Stopping.** Honour `run.signal`: it aborts when the user stops the run, the
  call times out (5 minutes) or the plugin is turned off. A sandboxed tool that
  never answers keeps your direct writes refused until the plugin is turned off
  and on.
- **Older Jnana** has no `ctx.ai`, so call it as `ctx.ai?.`.

## Test

`npx vitest run examples/sample-agent-plugin/smoke.test.js` drives `init(ctx)` and
the tools against a stub host.
