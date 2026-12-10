#!/usr/bin/env node
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
// Every place that states the release version must agree. Optional arg: the
// expected version (e.g. from a git tag "v0.4.0").
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const json = (p) => JSON.parse(read(p)).version;
const found = {
  'apps/mcp/package.json': json('apps/mcp/package.json'),
  'apps/mcp/src/index.ts': read('apps/mcp/src/index.ts').match(/VERSION = '([^']+)'/)?.[1],
  'plugin/plugin.json': json('plugin/plugin.json'),
  'plugin/.claude-plugin/plugin.json': json('plugin/.claude-plugin/plugin.json'),
  'gemini-extension.json': json('gemini-extension.json'),
  'plugin header Version': read('apps/mcp-bridge-for-divi/mcp-bridge-for-divi.php').match(/^ \* Version:\s+(\S+)/m)?.[1],
  'plugin VERSION const': read('apps/mcp-bridge-for-divi/mcp-bridge-for-divi.php').match(/const VERSION = '([^']+)'/)?.[1],
  'readme.txt Stable tag': read('apps/mcp-bridge-for-divi/readme.txt').match(/^Stable tag:\s*(\S+)/m)?.[1],
  'readme.txt changelog': read('apps/mcp-bridge-for-divi/readme.txt').match(/== Changelog ==\s*= ([^ =]+) =/)?.[1],
};
const expected = process.argv[2]?.replace(/^v/, '') ?? found['apps/mcp/package.json'];
const bad = Object.entries(found).filter(([, v]) => v !== expected);
for (const [where, v] of Object.entries(found)) console.log(`${v === expected ? 'ok  ' : 'BAD '} ${where}: ${v}`);
if (bad.length) {
  console.error(`\n${bad.length} version string(s) differ from ${expected}.`);
  process.exit(1);
}
console.log(`\nAll versions are ${expected}.`);
