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

  tool(server, ctx, 'divi_design_set', {
    description:
      'Change global colors and design variables through Divi\'s own APIs. colors: {"gcid-brand-navy": {"color": "#0A1633", "label": "Brand Navy"}} (null deletes a custom color and archives a variable, since Divi never drops variable ids; Customizer colors can be changed, not deleted). variables: {"numbers": {"gvid-gap": {"value": "32px", "label": "Gap"}}, "fonts": {"--et_global_heading_font": {"value": "Montserrat"}}} (types: numbers, strings, images, links, colors, fonts, gradients). Takes a site-wide snapshot first; undo with divi_snapshots id=0. Rebuilds Divi CSS for the whole site, so batch changes into one call.',
    inputSchema: {
      ...siteArg,
      colors: z.record(z.string(), z.object({ color: z.string(), label: z.string().optional(), status: z.enum(['active', 'inactive']).optional() }).nullable()).optional(),
      variables: z.partialRecord(z.enum(['numbers', 'strings', 'images', 'links', 'colors', 'fonts', 'gradients']), z.record(z.string(), z.object({ value: z.unknown(), label: z.string().optional() }).nullable())).optional(),
      reason: z.string().optional(),
    },
    run: async (c, a) => {
      if (!a.colors && !a.variables) throw new Error('Pass colors and/or variables.');
      const res = await c.designSet({ colors: a.colors, variables: a.variables, reason: a.reason });
      return json({ snapshot_id: res.snapshot_id, undo: `divi_snapshots id=0 restore=${res.snapshot_id}`, colors: res.colors, variables: res.variables });
    },
  });

  tool(server, ctx, 'divi_cache_flush', {
    description: 'Clear Divi\'s generated CSS (and known page-cache plugins) for one page, or site-wide when id is omitted (admin only).',
    inputSchema: { ...siteArg, id: z.number().int().optional() },
    run: async (c, a) => json(await c.flushCache(a.id)),
  });
}
