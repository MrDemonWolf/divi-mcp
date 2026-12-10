// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
// Real-time screenshot through Chrome DevTools (the --screenshot flag can skip decoding large lazy images).
//   node examples/streamer/screenshot.mjs <url> <out.png> [width] [mobile]
import { spawn } from 'node:child_process'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os';
const port = 9500 + Math.floor(Math.random() * 300);
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(tmpdir() + '/m-')}`, '--window-size=1280,1100', process.argv[2]], { stdio: 'ignore' });
let ver; for (let i = 0; i < 40 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); ver = ver.find((x) => x.type === 'page' && x.url.startsWith('http')); } catch {} if (!ver) await new Promise((r) => setTimeout(r, 300)); }
const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pend = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) pend.get(d.id)?.(d.result); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await new Promise((r) => setTimeout(r, 5000));
const [w, mobile] = [Number(process.argv[4] ?? 1280), process.argv[5] === 'mobile'];
await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile });
await send('Page.reload'); await new Promise((r) => setTimeout(r, 6000));
const { result } = await send('Runtime.evaluate', { returnByValue: true, expression: 'document.documentElement.scrollHeight' });
await send('Emulation.setDeviceMetricsOverride', { width: w, height: Math.min(result.value, 6000), deviceScaleFactor: 1, mobile });
await new Promise((r) => setTimeout(r, 2500));
const { data } = await send('Page.captureScreenshot', { format: 'png' });
(await import('node:fs')).writeFileSync(process.argv[3], Buffer.from(data, 'base64'));
console.log('saved', process.argv[3], result.value + 'px tall'); chrome.kill(); process.exit(0);
