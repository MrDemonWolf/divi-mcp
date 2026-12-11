// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Secure Custom Fields (SCF, or ACF): field groups, custom post types,
 * taxonomies and field values, through the bridge plugin and SCF's own API.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { type Ctx, json, siteArg, tool } from './util.js';

export function registerFieldTools(server: McpServer, ctx: Ctx): void {
  tool(server, ctx, 'scf_fields', {
    description:
      'Secure Custom Fields (SCF/ACF) data model and values. list: field groups with their fields, SCF post types and taxonomies. export: full definitions (keys, or all) as SCF\'s Tools screen exports them. import: create or update definitions (items in the export shape; field group keys start group_, fields field_, post types post_type_, taxonomies taxonomy_). import previews by default (dry_run: false to apply) and takes a site-wide snapshot first: undo with divi_snapshots id=0. values: a post\'s applicable fields with raw values and a checksum. set: change values by field name (single-value field types only) with that checksum; SCF validates each value, the change is snapshotted (undo with divi_snapshots id=<post>) and read back.',
    inputSchema: {
      ...siteArg,
      action: z.enum(['list', 'export', 'import', 'values', 'set']),
      keys: z.array(z.string()).optional().describe('For export: definition keys; omit for all'),
      items: z.array(z.record(z.string(), z.unknown())).max(50).optional().describe('For import: definitions in the export shape'),
      dry_run: z.boolean().optional().describe('For import: false applies; default true previews'),
      id: z.number().int().optional().describe('For values/set: post id'),
      values: z.record(z.string(), z.unknown()).optional().describe('For set: field name => value'),
      checksum: z.string().optional().describe('For set: checksum from action=values'),
      reason: z.string().optional(),
    },
    run: async (c, a) => {
      switch (a.action) {
        case 'list':
          return json(await c.fields());
        case 'export':
          return json(await c.fieldsExport(a.keys ?? []));
        case 'import':
          if (!a.items?.length) throw new Error('import needs items (the shape export returns)');
          return json(await c.fieldsImport(a.items, a.dry_run !== false, a.reason));
        case 'values':
          if (a.id === undefined) throw new Error('values needs id');
          return json(await c.fieldValues(a.id));
        case 'set':
          if (a.id === undefined || !a.values || !a.checksum) throw new Error('set needs id, values and checksum (from action=values)');
          return json(await c.fieldsSet(a.id, a.values, a.checksum, a.reason));
      }
    },
  });
}
