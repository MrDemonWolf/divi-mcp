// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { WpClient } from '../client.js';
import type { Config } from '../config.js';

export interface Ctx {
  config: Config;
  client(site?: string): WpClient;
}

export function makeCtx(config: Config): Ctx {
  const cache = new Map<string, WpClient>();
  return {
    config,
    client(site) {
      const name = site ?? config.defaultSite;
      const s = config.sites.get(name);
      if (!s) throw new Error(`Unknown site "${name}". Configured: ${[...config.sites.keys()].join(', ')}`);
      let c = cache.get(name);
      if (!c) cache.set(name, (c = new WpClient(s)));
      return c;
    },
  };
}

export const siteArg = { site: z.string().optional().describe('Site profile name; omit for the default') };

export const text = (s: string): CallToolResult => ({ content: [{ type: 'text', text: s }] });
export const json = (v: unknown): CallToolResult => text(JSON.stringify(v, null, 1));

type Shape = Record<string, z.ZodType>;

/** registerTool with uniform error reporting and site resolution. */
export function tool<S extends Shape>(
  server: McpServer,
  ctx: Ctx,
  name: string,
  def: {
    description: string;
    inputSchema: S;
    annotations?: ToolAnnotations;
    run: (c: WpClient, args: z.infer<z.ZodObject<S>>) => Promise<CallToolResult>;
  },
): void {
  server.registerTool(
    name,
    { description: def.description, inputSchema: def.inputSchema, annotations: def.annotations },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (async (args: any) => {
      try {
        return await def.run(ctx.client(args.site), args);
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: (e as Error).message }] };
      }
    }) as never,
  );
}
