#!/usr/bin/env node
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Visual Builder check: a page created and edited through the MCP server opens
// clean in Divi's Visual Builder in real Chrome. Logs in to wp-admin, opens the
// page with ?et_fb=1, and checks that the builder loads, shows the edited text,
// throws no uncaught errors and offers no "restore autosave".
//
//   DIVI_MCP_CONFIG=.local/sites.json node apps/mcp/scripts/e2e-vb.mjs
//   E2E_WP_USER / E2E_WP_PASS  wp-admin login (default admin / password, wp-env's)
//   CHROME                     Chrome binary (default: macOS Chrome, else google-chrome)
//   E2E_VB_SHOT                save a screenshot of the loaded builder to this path
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../dist/config.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const site = loadConfig().sites.get(process.env.SITE ?? loadConfig().defaultSite);
const user = process.env.E2E_WP_USER ?? 'admin';
const pass = process.env.E2E_WP_PASS ?? 'password';
const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromeBin = process.env.CHROME ?? (existsSync(mac) ? mac : 'google-chrome');

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. Build and edit a page through the MCP server, like an agent would.
const mcp = new Client({ name: 'e2e-vb', version: '0' });
await mcp.connect(new StdioClientTransport({ command: 'node', args: [root + 'apps/mcp/dist/index.js'], env: { ...process.env } }));
const call = async (name, args) => {
  const r = await mcp.callTool({ name, arguments: args });
  const t = r.content?.[0]?.text ?? '';
  return { error: !!r.isError, text: t, json: (() => { try { return JSON.parse(t); } catch { return null; } })() };
};
const stamp = `VB check ${Date.now()}`;
const V = '"builderVersion":"5.18.2"';
const text = (label, html) => `<!-- wp:divi/text {"module":{"meta":{"adminLabel":{"desktop":{"value":"${label}"}}}},"content":{"innerContent":{"desktop":{"value":"${html}"}}},${V}} /-->`;
const markup = `<!-- wp:divi/section {${V}} --><!-- wp:divi/row {${V}} --><!-- wp:divi/column {${V}} -->${text('Heading', '<h2>Before</h2>')}<!-- /wp:divi/column --><!-- /wp:divi/row --><!-- /wp:divi/section -->`;
const created = await call('divi_page_create', { title: 'divi-mcp VB check', markup, status: 'publish' });
const id = created.json?.id;
ok(!created.error && id, `page created through MCP (#${id})`);
const ck = (await call('divi_page_get', { id })).text.match(/checksum=([0-9a-f]{64})/)?.[1];
const edit = await call('divi_page_edit', { id, checksum: ck, ops: [{ op: 'set_attrs', path: '0.0.0.0.0', patch: { content: { innerContent: { desktop: { value: `<h2>${stamp}</h2>` } } } } }] });
ok(!edit.error, 'page edited through MCP');

// 2. Real Chrome: log in, open the builder.
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(chromeBin, ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(tmpdir() + '/dmcp-vb-')}`, '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
let target;
for (let i = 0; i < 50 && !target; i++) {
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page'); } catch {}
  if (!target) await sleep(300);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let n = 0;
const pending = new Map();
const errors = [];
const dialogs = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) pending.get(d.id)?.(d.result ?? d.error);
  if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text);
  if (d.method === 'Page.javascriptDialogOpening') {
    dialogs.push(d.params.message);
    send('Page.handleJavaScriptDialog', { accept: false });
  }
};
const send = (method, params = {}) => new Promise((r) => { const i = ++n; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))?.result?.value;
const go = async (url, wait = 4000) => { await send('Page.navigate', { url }); await sleep(wait); };
await send('Page.enable');
await send('Runtime.enable');

await go(`${site.url}/wp-login.php`, 2500);
await evaluate(`(() => { document.querySelector('#user_login').value = ${JSON.stringify(user)}; document.querySelector('#user_pass').value = ${JSON.stringify(pass)}; document.querySelector('#loginform').submit(); })()`);
await sleep(4000);
const loggedIn = await evaluate(`document.body.classList.contains('wp-admin') || !!document.querySelector('#wpadminbar')`);
ok(loggedIn, 'logged in to wp-admin');

const link = created.json?.link ?? `${site.url}/?page_id=${id}`;
errors.length = 0;
await go(`${link}${link.includes('?') ? '&' : '?'}et_fb=1&PageSpeed=off`, 3000);
// Wait for the builder app, then for the page canvas inside it to show the edited text.
let loaded = false;
let shows = false;
for (let i = 0; i < 60 && !shows; i++) {
  const s = await evaluate(`(() => {
    const docs = [document, ...[...document.querySelectorAll('iframe')].map((f) => { try { return f.contentDocument; } catch { return null; } }).filter(Boolean)];
    const app = !!document.querySelector('#et-vb-app, .et-vb-app, [class*="et-vb-"]');
    const txt = docs.map((d) => d.body?.innerText ?? '').join('\\n');
    return { app, has: txt.includes(${JSON.stringify(stamp)}), before: txt.includes('Before') };
  })()`);
  loaded ||= !!s?.app;
  shows = !!s?.has;
  if (!shows) await sleep(1000);
}
ok(loaded, 'the Visual Builder app loads');
ok(shows, 'the builder shows the text edited through MCP');
const restorePrompt = await evaluate(`(() => /autosave|restore|newer version/i.test([document, ...[...document.querySelectorAll('iframe')].map((f) => { try { return f.contentDocument; } catch { return null; } }).filter(Boolean)].map((d) => [...d.querySelectorAll('[role=dialog], .et-vb-modal, [class*="modal"]')].map((m) => m.innerText).join(' ')).join(' ')))()`);
ok(!restorePrompt && !dialogs.some((d) => /autosave|restore/i.test(d)), 'no "restore autosave" prompt');
const real = errors.filter((e) => e && !/ResizeObserver loop|favicon/i.test(e));
ok(real.length === 0, `no uncaught JavaScript errors in the builder${real.length ? `: ${real.slice(0, 3).join(' | ').slice(0, 400)}` : ''}`);

if (process.env.E2E_VB_SHOT) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(process.env.E2E_VB_SHOT, Buffer.from(data, 'base64'));
  console.log('screenshot', process.env.E2E_VB_SHOT);
}

// 3. Clean up.
ws.close();
chrome.kill();
await call('wp_content', { action: 'trash', type: 'page', id });
await mcp.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
