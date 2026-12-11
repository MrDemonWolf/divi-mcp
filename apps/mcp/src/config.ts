// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Site profiles. One server can drive several WordPress sites.
 *
 * Read from $DIVI_MCP_CONFIG, else ~/.config/divi-mcp/sites.json:
 *   {
 *     "default": "local",
 *     "sites": {
 *       "local":  { "url": "http://localhost:8890", "user": "admin", "appPasswordEnv": "DIVI_LOCAL_APP_PASSWORD" },
 *       "client": { "url": "https://example.com", "user": "bot", "appPassword": "xxxx xxxx xxxx xxxx xxxx xxxx" }
 *     }
 *   }
 * Or a single site from env: DIVI_MCP_URL, DIVI_MCP_USER, DIVI_MCP_APP_PASSWORD.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface SiteConfig {
  name: string;
  url: string;
  user: string;
  appPassword: string;
  /** Permit plain http to a non-local host. Off by default. */
  allowInsecure?: boolean;
}

interface RawSite {
  url: string;
  user: string;
  appPassword?: string;
  appPasswordEnv?: string;
  /** argv run without a shell; stdout is the password. e.g. macOS Keychain lookup. */
  appPasswordCommand?: string[];
  allowInsecure?: boolean;
}

function runPasswordCommand(site: string, argv: string[]): string {
  if (!Array.isArray(argv) || !argv.length || !argv.every((a) => typeof a === 'string')) {
    throw new Error(`Site "${site}": appPasswordCommand must be an array of strings, e.g. ["security","find-generic-password","-s","divi-mcp-${site}","-w"]`);
  }
  try {
    return execFileSync(argv[0]!, argv.slice(1), { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    throw new Error(`Site "${site}": appPasswordCommand failed (${(e as Error).message.split('\n')[0]})`);
  }
}

export interface Config {
  defaultSite: string;
  sites: Map<string, SiteConfig>;
  toolsets: Set<string>;
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.(local|test|localhost))$/i;

export function setupGuide(): string {
  const file = join(homedir(), '.config', 'divi-mcp', 'sites.json');
  return [
    'Set up divi-mcp:',
    '1. On the WordPress site, install and activate the "MCP Bridge for Divi" plugin.',
    '2. In WP Admin → Users → Profile, create an Application Password.',
    '3. Save the password in the macOS Keychain:',
    '   security add-generic-password -a "$USER" -s divi-mcp-mysite -w',
    `4. Create ${file}:`,
    '   { "default": "mysite", "sites": { "mysite": { "url": "https://example.com", "user": "your-wp-username",',
    '     "appPasswordCommand": ["security", "find-generic-password", "-s", "divi-mcp-mysite", "-w"] } } }',
    '5. Restart the AI app.',
    'Or, for one site: set DIVI_MCP_URL, DIVI_MCP_USER and DIVI_MCP_APP_PASSWORD.',
  ].join('\n');
}

export function assertSafeUrl(site: SiteConfig): void {
  const u = new URL(site.url);
  if (u.protocol === 'https:') return;
  if (u.protocol === 'http:' && (LOCAL_HOST.test(u.hostname) || site.allowInsecure)) return;
  throw new Error(
    `Site "${site.name}" uses ${u.protocol}//${u.hostname}. Application passwords must not travel over plain http; use https or set allowInsecure for that site.`,
  );
}

export function loadConfig(env = process.env): Config {
  const sites = new Map<string, SiteConfig>();
  let defaultSite = '';

  const file = env.DIVI_MCP_CONFIG ?? join(homedir(), '.config', 'divi-mcp', 'sites.json');
  if (existsSync(file)) {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { default?: string; sites?: Record<string, RawSite> };
    for (const [name, s] of Object.entries(raw.sites ?? {})) {
      const appPassword = s.appPasswordCommand
        ? runPasswordCommand(name, s.appPasswordCommand)
        : s.appPasswordEnv
          ? env[s.appPasswordEnv]
          : s.appPassword;
      if (!appPassword) {
        throw new Error(`Site "${name}" in ${file} has no app password (appPasswordCommand, appPasswordEnv or appPassword)`);
      }
      sites.set(name, { name, url: s.url.replace(/\/+$/, ''), user: s.user, appPassword, allowInsecure: s.allowInsecure });
    }
    defaultSite = raw.default ?? sites.keys().next().value ?? '';
  }

  if (env.DIVI_MCP_URL && env.DIVI_MCP_USER && env.DIVI_MCP_APP_PASSWORD) {
    sites.set('env', {
      name: 'env',
      url: env.DIVI_MCP_URL.replace(/\/+$/, ''),
      user: env.DIVI_MCP_USER,
      appPassword: env.DIVI_MCP_APP_PASSWORD,
      allowInsecure: env.DIVI_MCP_ALLOW_INSECURE === '1',
    });
    defaultSite ||= 'env';
  }

  if (!sites.size) {
    throw new Error(`No sites configured. Create ${file} or set DIVI_MCP_URL, DIVI_MCP_USER and DIVI_MCP_APP_PASSWORD.`);
  }
  for (const s of sites.values()) assertSafeUrl(s);

  const toolsets = new Set(
    (env.DIVI_MCP_TOOLSETS ?? 'pages,design,library,theme-builder,seo,transfer,wordpress,fields').split(',').map((s) => s.trim()).filter(Boolean),
  );
  return { defaultSite, sites, toolsets };
}
