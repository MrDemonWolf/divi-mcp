// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { SeoField, SeoState, WpClient } from '../client.js';
import { type Ctx, json, siteArg, tool } from './util.js';

const fieldsSchema = z
  .object({
    title: z.string().optional(),
    description: z.string().optional(),
    focus_keyword: z.string().optional(),
    canonical: z.string().optional(),
    noindex: z.boolean().optional(),
  })
  .strict()
  .describe('Only the fields to change; "" clears a field');

type Fields = z.infer<typeof fieldsSchema>;
interface Item { id: number; fields: Fields }

/** Length and sanity hints; advisory only. */
export function seoHints(f: Fields, current: SeoState['fields']): string[] {
  const hints: string[] = [];
  const title = f.title ?? (current.title as string | undefined);
  const desc = f.description ?? (current.description as string | undefined);
  if (f.title !== undefined && f.title.length > 60) hints.push(`title is ${f.title.length} chars; Google usually cuts off around 60`);
  if (f.description !== undefined && f.description && (f.description.length < 70 || f.description.length > 160)) {
    hints.push(`description is ${f.description.length} chars; aim for 70–160`);
  }
  if (f.noindex === true) hints.push('noindex hides this page from search engines');
  if (f.canonical && !/^https?:\/\//.test(f.canonical)) hints.push('canonical should be a full https:// URL');
  if (title !== undefined && desc !== undefined && title && title === desc) hints.push('title and description are identical');
  return hints;
}

/** Fingerprint of what the plan saw: current values of the touched fields + the proposal. */
export function planHash(rows: { id: number; current: SeoState['fields']; fields: Fields }[]): string {
  const canon = rows
    .map((r) => ({ id: r.id, current: Object.fromEntries(Object.keys(r.fields).sort().map((k) => [k, r.current[k as SeoField] ?? ''])), fields: Object.fromEntries(Object.entries(r.fields).sort()) }))
    .sort((a, b) => a.id - b.id);
  return createHash('sha256').update(JSON.stringify(canon)).digest('hex');
}

async function plan(c: WpClient, items: Item[]) {
  const rows = [];
  for (const item of items) {
    const state = await c.seoGet(item.id);
    if (!state.provider) throw new Error('No supported SEO plugin is active (Rank Math, Yoast SEO, The SEO Framework or SEOPress).');
    const changes = Object.entries(item.fields)
      .filter(([k, v]) => (state.fields[k as SeoField] ?? (k === 'noindex' ? false : '')) !== v)
      .map(([k, v]) => ({ field: k, from: state.fields[k as SeoField] ?? (k === 'noindex' ? false : ''), to: v }));
    rows.push({ id: item.id, provider: state.label, current: state.fields, fields: item.fields, changes, hints: seoHints(item.fields, state.fields) });
  }
  return { rows, plan_hash: planHash(rows) };
}

export function registerSeoTools(server: McpServer, ctx: Ctx): void {
  tool(server, ctx, 'divi_seo', {
    description:
      'SEO title, description, focus keyword, canonical and noindex, for whichever SEO plugin is active (Rank Math, Yoast SEO, The SEO Framework, SEOPress). action=get reads one or more pages; set changes one page; for several pages use plan (shows current vs new, hints, and a plan_hash) then apply with the same items and plan_hash, which is refused if anything changed in between. Every change is snapshotted; undo with divi_snapshots restore (no checksum needed).',
    inputSchema: {
      ...siteArg,
      action: z.enum(['get', 'set', 'plan', 'apply']),
      id: z.number().int().optional().describe('Page id for get/set'),
      ids: z.array(z.number().int()).max(50).optional().describe('Several page ids for get'),
      fields: fieldsSchema.optional().describe('For set'),
      items: z.array(z.object({ id: z.number().int(), fields: fieldsSchema })).min(1).max(50).optional().describe('For plan/apply'),
      plan_hash: z.string().optional().describe('From plan; required for apply'),
      reason: z.string().optional(),
    },
    run: async (c, a) => {
      switch (a.action) {
        case 'get': {
          const ids = a.ids ?? (a.id !== undefined ? [a.id] : []);
          if (!ids.length) throw new Error('get needs id or ids');
          return json(await Promise.all(ids.map((id) => c.seoGet(id))));
        }
        case 'set': {
          if (a.id === undefined || !a.fields || !Object.keys(a.fields).length) throw new Error('set needs id and fields');
          const before = await c.seoGet(a.id);
          const res = await c.seoSet(a.id, a.fields as Partial<Record<SeoField, string | boolean>>, a.reason ?? 'seo set');
          return json({ ...res, previous: before.fields, hints: seoHints(a.fields, before.fields) });
        }
        case 'plan': {
          if (!a.items) throw new Error('plan needs items');
          const p = await plan(c, a.items as Item[]);
          const changed = p.rows.filter((r) => r.changes.length).length;
          return json({ ...p, summary: `${changed} of ${p.rows.length} page(s) would change. Run apply with the same items and this plan_hash.` });
        }
        case 'apply': {
          if (!a.items || !a.plan_hash) throw new Error('apply needs the items and plan_hash from plan');
          const fresh = await plan(c, a.items as Item[]);
          if (fresh.plan_hash !== a.plan_hash) {
            throw new Error('Refused: SEO values changed since the plan (or the items differ). Run plan again and review the new diff.');
          }
          const results = [];
          for (const row of fresh.rows) {
            if (!row.changes.length) {
              results.push({ id: row.id, skipped: 'no change' });
              continue;
            }
            const fields = Object.fromEntries(row.changes.map((ch) => [ch.field, ch.to])) as Partial<Record<SeoField, string | boolean>>;
            try {
              const res = await c.seoSet(row.id, fields, a.reason ?? 'seo bulk apply');
              results.push({ id: row.id, applied: row.changes.map((ch) => ch.field), snapshot_id: res.snapshot_id });
            } catch (e) {
              results.push({ id: row.id, error: (e as Error).message });
              return json({ stopped: true, results, undo: 'Restore each applied snapshot_id with divi_snapshots to roll back.' });
            }
          }
          return json({ applied: results.filter((r) => 'applied' in r).length, results, undo: 'divi_snapshots restore <snapshot_id> per page' });
        }
      }
    },
  });
}
