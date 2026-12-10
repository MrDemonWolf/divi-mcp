// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ensurePlaceholder, parse } from '../blocks.js';
import { guard } from './guard.js';
import { type Ctx, json, siteArg, tool } from './util.js';

const area = z
  .object({
    markup: z.string().optional().describe('Divi markup for a NEW layout'),
    layout_id: z.number().int().min(0).optional().describe('Reuse an existing layout of this area; 0 removes it (Divi default shows)'),
    title: z.string().optional(),
    enabled: z.boolean().optional().describe('false hides this area (e.g. no header on a landing page)'),
  })
  .optional();

export function registerThemeBuilderTools(server: McpServer, ctx: Ctx): void {
  tool(server, ctx, 'divi_theme_builder', {
    description:
      'Theme Builder templates (header, body, footer). action=list shows templates, their conditions and layout ids. action=save creates or updates a template: default=true targets the site-wide Default Website Template; otherwise pass use_on conditions such as "singular:post_type:page:all", "singular:post_type:page:id:12", "homepage", "archive:taxonomy:category:all", "404". Each area takes new markup, an existing layout_id, or enabled:false. To change an existing header/footer design, edit its layout id with divi_page_edit instead (snapshotted).',
    inputSchema: {
      ...siteArg,
      action: z.enum(['list', 'save']),
      template_id: z.number().int().optional(),
      default: z.boolean().optional(),
      title: z.string().optional(),
      use_on: z.array(z.string()).optional(),
      exclude_from: z.array(z.string()).optional(),
      header: area,
      body: area,
      footer: area,
    },
    run: async (c, a) => {
      if (a.action === 'list') return json(await c.themeBuilder());
      const body: Record<string, unknown> = {};
      for (const k of ['template_id', 'default', 'title', 'use_on', 'exclude_from'] as const) if (a[k] !== undefined) body[k] = a[k];
      for (const k of ['header', 'body', 'footer'] as const) {
        const spec = a[k];
        if (!spec) continue;
        if (spec.markup !== undefined) {
          const markup = ensurePlaceholder(spec.markup);
          await guard(c, null, parse(markup));
          body[k] = { ...spec, markup };
        } else body[k] = spec;
      }
      return json(await c.saveTemplate(body));
    },
  });
}
