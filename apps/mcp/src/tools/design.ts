import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { type Ctx, json, siteArg, tool } from './util.js';

export function registerDesignTools(server: McpServer, ctx: Ctx): void {
  tool(server, ctx, 'divi_design_get', {
    description:
      'Read the site design system: global colors (gcid-*), design variables (gvid-*) and presets. Use the returned ids/tokens in markup instead of hard-coded values.',
    inputSchema: {
      ...siteArg,
      section: z.enum(['all', 'colors', 'variables', 'presets']).optional(),
    },
    annotations: { readOnlyHint: true },
    run: async (c, a) => {
      const d = await c.design();
      const s = a.section ?? 'all';
      return json(s === 'all' ? d : { [s]: d[s] });
    },
  });

  tool(server, ctx, 'divi_cache_flush', {
    description: 'Clear Divi\'s generated CSS (and known page-cache plugins) for one page, or site-wide when id is omitted (admin only).',
    inputSchema: { ...siteArg, id: z.number().int().optional() },
    run: async (c, a) => json(await c.flushCache(a.id)),
  });
}
