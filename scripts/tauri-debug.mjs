// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Runs `npm run tauri dev` with WebView2's remote-debugging port open (9222),
// so the live window can be inspected over CDP. Other platforms ignore the var.
import { spawn } from 'node:child_process'

const child = spawn('npm run tauri dev', {
  shell: true,
  stdio: 'inherit',
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9222' },
})

child.on('error', (err) => {
  console.error(err)
  process.exitCode = 1
})
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0)
})
