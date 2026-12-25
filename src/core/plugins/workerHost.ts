// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Spawning side of the worker runtime. A plugin whose manifest says
// `"runtime": "worker"` is loaded into a Web Worker instead of the main thread:
// its bundle becomes one Blob module, a small bootstrap (below) becomes another,
// and the worker imports the first from the second.
//
// The bootstrap is the worker-side half of the plugin API: it builds the same
// `ctx` shape a main-thread plugin gets, but every capability is a postMessage
// away, so the host decides what to answer. `registerNoteType` / `registerWidget`
// throw here with a message pointing at the manifest — a worker has no DOM, so a
// plugin that renders belongs on the main thread. React imports are *not*
// rewritten for this runtime (there is no host React to share); a bundle that
// imports react fails to load, which is the honest outcome.

import type { WorkerLike } from '../../lib/pluginWorkerProtocol'

/** Source of the worker bootstrap. `__PLUGIN_URL__` is substituted at spawn. */
export const BOOTSTRAP = `
const PLUGIN_URL = __PLUGIN_URL__;
const subs = new Map();
const commands = new Map();
const actions = new Map();
const panels = new Map();
const cards = new Map();
const fences = new Map();
const placeholders = new Map();
const pending = new Map();
const aiTools = new Map();
const aiOutputs = new Map();
const aiContexts = new Map();
const aiCalls = new Map();
let seq = 0;
let plugin = null;
let settingsChanged = null;

const say = (m) => self.postMessage(m);
const message = (e) => (e && e.message) || String(e);
const report = (e) => say({ k: 'log', level: 'error', message: message(e) });
// ctx.log: data that can't be structured-cloned is sent as its string form.
const sayLog = (level, m, d) => {
  try {
    say({ k: 'log', level, message: String(m), data: d });
  } catch {
    say({ k: 'log', level, message: String(m), data: String(d) });
  }
};

function rpc(ns, fn, args) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    say({ k: 'rpc', id, ns, fn, args });
  });
}

// Declare an agent part. The host gets it as plain data (JSON drops the functions)
// and checks it; the original stays here, so its functions keep their \`this\`.
const aiPart = (part, kept) => (def) => {
  try {
    const has = ['validate', 'preview', 'approve', 'collect'].filter((fn) => def && typeof def[fn] === 'function');
    say({ k: 'aiPart', part, def: JSON.parse(JSON.stringify(def)), has });
    // First one wins, as on the host, which refuses an id it already has.
    if (kept && def && !kept.has(def.id)) kept.set(def.id, def);
  } catch (err) {
    sayLog('warn', 'Refused ' + part + ': ' + message(err));
  }
};

function aiCall(m) {
  const abort = new AbortController();
  aiCalls.set(m.id, abort);
  const ask = (fn) => (...args) => rpc('aiRun', fn, [m.id, ...args]);
  Promise.resolve()
    .then(() => {
      const part = (m.fn === 'run' ? aiTools : m.fn === 'collect' ? aiContexts : aiOutputs).get(m.partId);
      if (!part || typeof part[m.fn] !== 'function') throw new Error('it has no ' + m.fn + ' function.');
      if (!m.run) return part[m.fn](m.arg);
      const run = {
        vaultId: m.run.vaultId,
        settings: m.run.settings || {},
        signal: abort.signal,
        notes: m.run.notes ? { getAll: ask('getAll'), getById: ask('getById'), search: ask('search') } : undefined,
      };
      if (m.fn === 'collect') return part.collect(run);
      return part.run(m.arg, {
        ...run,
        pages: m.run.pages,
        emit: ask('emit'),
        budget: { get: ask('budget.get'), take: ask('budget.take') },
      });
    })
    .then((value) => say({ k: 'aiResult', id: m.id, ok: true, value }))
    // A value that can't be cloned throws above and lands here, so the host always hears back.
    .catch((err) => say({ k: 'aiResult', id: m.id, ok: false, error: message(err) }))
    .catch(() => say({ k: 'aiResult', id: m.id, ok: false, error: 'unknown error' }))
    .finally(() => aiCalls.delete(m.id));
}

const renderErr = (what) =>
  new Error(what + ' needs the main-thread runtime — remove "runtime": "worker" from your manifest.');

function buildContext(pluginId, granted) {
  const ctx = {
    pluginId,
    bus: {
      on(event, handler) {
        const list = subs.get(event);
        if (list) list.push(handler);
        else {
          subs.set(event, [handler]);
          say({ k: 'subscribe', event });
        }
      },
      emit(event, payload) {
        say({ k: 'emit', event, payload });
      },
    },
    storage: {
      get: (key) => rpc('storage', 'get', [key]),
      set: (key, value) => rpc('storage', 'set', [key, value]),
      delete: (key) => rpc('storage', 'delete', [key]),
      list: () => rpc('storage', 'list', []),
    },
    log: {
      debug: (m, d) => sayLog('debug', m, d),
      info: (m, d) => sayLog('info', m, d),
      warn: (m, d) => sayLog('warn', m, d),
      error: (m, d) => sayLog('error', m, d),
    },
    registerNoteType() {
      throw renderErr('registerNoteType');
    },
    registerTemplate(template) {
      say({ k: 'template', template: template });
    },
    registerPlaceholder(p) {
      placeholders.set(p.name, p.run);
      say({ k: 'placeholder', name: p.name, label: p.label });
    },
    ui: {
      registerWidget() {
        throw renderErr('registerWidget');
      },
      registerCommand(command) {
        commands.set(command.id, command.run);
        say({
          k: 'command',
          id: command.id,
          label: command.label,
          icon: command.icon,
          hint: command.hint,
          hotkey: command.hotkey,
        });
      },
      registerRailPanel() {
        throw renderErr('registerRailPanel');
      },
      registerBlockPanel(panel) {
        // A panel described as data is the sandbox's way onto the best surface in
        // the app. Registering the same id again replaces it — that is an update.
        panels.set(panel.id, panel.onAction || null);
        say({ k: 'panel', id: panel.id, title: panel.title, blocks: panel.blocks || [] });
      },
      registerDashboardCard(card) {
        // Same shape as a block panel, aimed at the Home dashboard instead of the rail.
        cards.set(card.id, card.onAction || null);
        say({ k: 'card', id: card.id, title: card.title, blocks: card.blocks || [] });
      },
      registerFence(fence) {
        fences.set(fence.lang, fence.render);
        say({ k: 'fence', lang: fence.lang });
      },
      registerAction(action) {
        actions.set(action.id, action.run);
        say({ k: 'uiAction', id: action.id, slot: action.slot, label: action.label, icon: action.icon });
      },
      registerTheme(theme) {
        // Tokens are validated host-side; a worker can describe a theme but not
        // write CSS, same as everything else here.
        say({ k: 'theme', theme: theme });
      },
      setBackground(background) {
        say({ k: 'background', background: background ?? null });
      },
      registerSettings(definition) {
        // The pane is data; the host renders it with the app's own controls and
        // sends the values back. That is how a worker plugin gets configured at all.
        settingsChanged = definition.onChange || null;
        say({ k: 'settings', fields: definition.fields || [] });
      },
    },
  };
  if (granted.indexOf('notes') !== -1) {
    ctx.notes = {
      getAll: () => rpc('notes', 'getAll', []),
      getById: (id) => rpc('notes', 'getById', [id]),
      search: (query) => rpc('notes', 'search', [query]),
      create: (title, content) => rpc('notes', 'create', [title, content]),
      saveContent: (id, content) => rpc('notes', 'saveContent', [id, content]),
    };
  }
  if (granted.indexOf('media') !== -1) {
    ctx.media = {
      list: (noteId) => rpc('media', 'list', [noteId]),
      read: (filename) => rpc('media', 'read', [filename]),
      write: (bytes, extension) => rpc('media', 'write', [bytes, extension]),
    };
  }
  if (granted.indexOf('network') !== -1) {
    ctx.net = { request: (url, init) => rpc('net', 'request', [url, init]) };
  }
  if (granted.indexOf('ai') !== -1) {
    ctx.ai = {
      registerTool: aiPart('tool', aiTools),
      registerOutput: aiPart('output', aiOutputs),
      registerPermission: aiPart('permission'),
      registerLimit: aiPart('limit'),
      registerContext: aiPart('context', aiContexts),
      registerTrigger: aiPart('trigger'),
      // Text that isn't a string is dropped here too: it may not survive postMessage.
      fireTrigger: (id, payload) =>
        say({ k: 'aiFire', id, text: typeof payload?.text === 'string' ? payload.text : undefined }),
      registerEditorSection: aiPart('section'),
      registerAgent: aiPart('agent'),
    };
  }
  return ctx;
}

async function start(pluginId, granted) {
  try {
    const mod = await import(PLUGIN_URL);
    plugin = mod.default ?? mod.plugin;
    if (!plugin || typeof plugin !== 'object' || plugin.id !== pluginId) {
      throw new Error('did not export a default Plugin whose id matches its manifest');
    }
    await plugin.init?.(buildContext(pluginId, granted));
    say({ k: 'ready' });
  } catch (err) {
    say({ k: 'fatal', message: message(err) });
  }
}

self.onmessage = (e) => {
  const m = (e && e.data) || {};
  if (m.k === 'init') {
    start(m.pluginId, m.granted || []);
  } else if (m.k === 'event') {
    for (const handler of subs.get(m.event) || []) {
      try {
        handler(m.payload);
      } catch (err) {
        report(err);
      }
    }
  } else if (m.k === 'rpcResult') {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve(m.value);
    else p.reject(new Error(m.error));
  } else if (m.k === 'run') {
    const run = commands.get(m.commandId);
    if (run) {
      try {
        run();
      } catch (err) {
        report(err);
      }
    }
  } else if (m.k === 'action') {
    const onAction = panels.get(m.panelId);
    if (onAction) {
      try {
        onAction(m.actionId);
      } catch (err) {
        report(err);
      }
    }
  } else if (m.k === 'cardAction') {
    const onAction = cards.get(m.cardId);
    if (onAction) {
      try {
        onAction(m.actionId);
      } catch (err) {
        report(err);
      }
    }
  } else if (m.k === 'runAction') {
    // Promise-wrapped so an async run's rejection is reported like a sync throw.
    const run = actions.get(m.actionId);
    if (run) {
      Promise.resolve()
        .then(() => run(m.target || {}))
        .catch((err) => say({ k: 'actionFailed', actionId: m.actionId, message: message(err) }));
    }
  } else if (m.k === 'render') {
    const render = fences.get(m.lang);
    Promise.resolve()
      .then(() => (render ? render(m.source) : []))
      .then((blocks) => say({ k: 'renderResult', id: m.id, ok: true, blocks: blocks || [] }))
      .catch((err) => say({ k: 'renderResult', id: m.id, ok: false, error: message(err) }));
  } else if (m.k === 'runPlaceholder') {
    const run = placeholders.get(m.name);
    Promise.resolve()
      .then(() => {
        if (!run) throw new Error('no such placeholder');
        return run(m.text, { now: m.now });
      })
      .then((text) => say({ k: 'placeholderResult', id: m.id, ok: true, text }))
      .catch((err) => say({ k: 'placeholderResult', id: m.id, ok: false, error: message(err) }));
  } else if (m.k === 'aiCall') {
    aiCall(m);
  } else if (m.k === 'aiAbort') {
    aiCalls.get(m.id)?.abort();
  } else if (m.k === 'ping') {
    say({ k: 'pong', n: m.n });
  } else if (m.k === 'settingsChanged') {
    if (settingsChanged) {
      try {
        settingsChanged(m.values || {});
      } catch (err) {
        report(err);
      }
    }
  } else if (m.k === 'destroy') {
    try {
      plugin?.destroy?.();
    } catch (err) {
      report(err);
    }
    say({ k: 'bye' });
  }
};
`

/** A spawned worker plus the Blob URLs it lives on (revoked on teardown). */
export interface SpawnedWorker {
  worker: WorkerLike
  dispose: () => void
}

/**
 * Spawn a worker running `code` (a plugin's built ESM bundle). The caller sends
 * the `init` message — the registry does, once it has wired up the handlers, so
 * no message from the plugin can arrive unhandled.
 */
export function spawnPluginWorker(code: string): SpawnedWorker {
  const pluginUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  const bootstrap = BOOTSTRAP.replace('__PLUGIN_URL__', JSON.stringify(pluginUrl))
  const bootUrl = URL.createObjectURL(new Blob([bootstrap], { type: 'text/javascript' }))
  const worker = new Worker(bootUrl, { type: 'module' }) as unknown as WorkerLike
  return {
    worker,
    // Kept alive while the worker runs: it imports the plugin URL lazily, and
    // revoking either one early would break the import.
    dispose: () => {
      URL.revokeObjectURL(pluginUrl)
      URL.revokeObjectURL(bootUrl)
    },
  }
}
