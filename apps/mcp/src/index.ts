#!/usr/bin/env node
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { type Config, loadConfig, setupGuide } from './config.js';
import { registerDesignTools } from './tools/design.js';
import { registerFieldTools } from './tools/fields.js';
import { registerLibraryTools } from './tools/library.js';
import { registerPageTools } from './tools/pages.js';
import { registerSeoTools } from './tools/seo.js';
import { registerThemeBuilderTools } from './tools/theme-builder.js';
import { registerTransferTools } from './tools/transfer.js';
import { registerWordPressTools } from './tools/wordpress.js';
import { json, makeCtx } from './tools/util.js';

export const VERSION = '0.5.0';

let config: Config;
try {
  config = loadConfig();
} catch (e) {
  await serveSetupOnly((e as Error).message);
  process.exit(0);
}
const ctx = makeCtx(config);
const server = new McpServer(
  { name: 'divi-mcp', version: VERSION },
  {
    instructions:
      'Edit Divi 5 pages as a tree. Read with divi_page_get (outline first, then view=node for detail), edit with divi_page_edit using the checksum from that read. Every write is snapshotted; undo with divi_snapshots. Use design tokens from divi_design_get instead of hard-coded colors. For plain WordPress jobs (post titles, categories, media, menus, site title) use the wp_* tools.',
  },
);

server.registerTool(
  'divi_sites',
  { description: 'List configured sites and check each one\'s plugin, WordPress and Divi versions.', annotations: { readOnlyHint: true } },
  async () => {
    const out = await Promise.all(
      [...config.sites.keys()].map(async (name) => {
        try {
          return { name, default: name === config.defaultSite, ...(await ctx.client(name).handshake()) };
        } catch (e) {
          return { name, default: name === config.defaultSite, error: (e as Error).message };
        }
      }),
    );
    return json(out);
  },
);

if (config.toolsets.has('pages')) registerPageTools(server, ctx);
if (config.toolsets.has('design')) registerDesignTools(server, ctx);
if (config.toolsets.has('library')) registerLibraryTools(server, ctx);
if (config.toolsets.has('theme-builder')) registerThemeBuilderTools(server, ctx);
if (config.toolsets.has('seo')) registerSeoTools(server, ctx);
if (config.toolsets.has('transfer') && config.sites.size > 1) registerTransferTools(server, ctx);
if (config.toolsets.has('wordpress')) registerWordPressTools(server, ctx);
if (config.toolsets.has('fields')) registerFieldTools(server, ctx);

await server.connect(new StdioServerTransport());

/**
 * No usable site config: still start, with one tool that explains setup, so a
 * fresh plugin install says what to do instead of failing to connect.
 */
async function serveSetupOnly(problem: string): Promise<void> {
  process.stderr.write(`divi-mcp: ${problem}\n`);
  const s = new McpServer({ name: 'divi-mcp', version: VERSION });
  s.registerTool(
    'divi_setup',
    { description: 'divi-mcp is not configured yet. Call this to get the setup steps to show the user.', annotations: { readOnlyHint: true } },
    async () => ({ content: [{ type: 'text', text: `${problem}\n\n${setupGuide()}` }] }),
  );
  await s.connect(new StdioServerTransport());
  await new Promise<void>((resolve) => process.stdin.on('close', resolve));
}
