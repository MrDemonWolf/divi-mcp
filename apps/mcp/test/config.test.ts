// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config';

function withSites(sites: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'divi-mcp-'));
  const file = join(dir, 'sites.json');
  writeFileSync(file, JSON.stringify({ sites }));
  return file;
}

describe('loadConfig', () => {
  test('reads the password from appPasswordCommand without a shell', () => {
    const file = withSites({ a: { url: 'https://example.com', user: 'u', appPasswordCommand: ['printf', 'abcd efgh'] } });
    expect(loadConfig({ DIVI_MCP_CONFIG: file }).sites.get('a')?.appPassword).toBe('abcd efgh');
  });

  test('shell syntax in appPasswordCommand is not interpreted', () => {
    const file = withSites({ a: { url: 'https://example.com', user: 'u', appPasswordCommand: ['printf', '$(whoami);x'] } });
    expect(loadConfig({ DIVI_MCP_CONFIG: file }).sites.get('a')?.appPassword).toBe('$(whoami);x');
  });

  test('a failing command names the site', () => {
    const file = withSites({ a: { url: 'https://example.com', user: 'u', appPasswordCommand: ['false'] } });
    expect(() => loadConfig({ DIVI_MCP_CONFIG: file })).toThrow(/Site "a": appPasswordCommand failed/);
  });

  test('empty env vars from an unset plugin field are ignored', () => {
    const file = withSites({ a: { url: 'https://example.com', user: 'u', appPassword: 'p' } });
    const c = loadConfig({ DIVI_MCP_CONFIG: file, DIVI_MCP_URL: '', DIVI_MCP_USER: '', DIVI_MCP_APP_PASSWORD: '' });
    expect([...c.sites.keys()]).toEqual(['a']);
  });

  test('plain http to a public host is refused', () => {
    const file = withSites({ a: { url: 'http://example.com', user: 'u', appPassword: 'p' } });
    expect(() => loadConfig({ DIVI_MCP_CONFIG: file })).toThrow(/plain http/);
  });
});
