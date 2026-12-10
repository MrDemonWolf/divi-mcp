// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Copy a page or a Theme Builder header/body/footer from one configured site
 * to another, carrying the design tokens and images it depends on.
 *
 * plan  -> lists every global color (gcid-*), design variable (gvid-*),
 *          preset id and source-hosted image the layout uses, and whether the
 *          target has it: same | conflict | missing. Returns a plan_hash.
 *          Global Divi Library references are expanded into plain blocks
 *          first (as Divi's own export does), since library ids differ
 *          between sites.
 * apply -> refuses if the source layout or any target token changed since the
 *          plan; creates missing colors/variables on the target (snapshotted
 *          by divi_design_set), copies images into the target media library
 *          and rewrites their URLs, then creates the page or sets the layout.
 */
import { createHash } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { type Block, ensurePlaceholder, parse, serialize } from '../blocks.js';
import { applyOps, topLevel } from '../tree.js';
import { libraryBlocks } from './library.js';
import type { WpClient } from '../client.js';
import { guard } from './guard.js';
import { type Ctx, json, tool } from './util.js';

type Status = 'same' | 'conflict' | 'missing';
interface TokenRow { id: string; kind: 'color' | 'variable' | 'preset' | 'image' | 'library'; status: Status; source?: unknown; target?: unknown; type?: string }

interface Design { colors: Record<string, { color?: string; label?: string; status?: string }>; variables: Record<string, Record<string, { value?: unknown; label?: string; status?: string }>>; presets: unknown }

const uniq = (xs: string[]) => [...new Set(xs)].sort();

/** Rewrite preset ids only inside modulePreset/groupPreset attrs, never elsewhere in the markup. */
export function rewritePresets(markup: string, map: Record<string, string>): string {
  const doc = parse(markup);
  const swap = (x: unknown): unknown =>
    typeof x === 'string' ? (Object.hasOwn(map, x) ? map[x] : x) : Array.isArray(x) ? x.map(swap) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, swap(v)])) : x;
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      for (const key of ['modulePreset', 'groupPreset']) {
        if (!(key in b.attrs)) continue;
        const next = swap(b.attrs[key]);
        if (JSON.stringify(next) !== JSON.stringify(b.attrs[key])) {
          b.attrs[key] = next;
          b.dirty = true;
        }
      }
      walk(b.inner);
    }
  };
  walk(doc);
  return serialize(doc);
}

function presetIds(blocks: Block[], out: string[] = []): string[] {
  for (const b of blocks) {
    for (const key of ['modulePreset', 'groupPreset']) {
      const v = b.attrs[key];
      const collect = (x: unknown) => {
        if (typeof x === 'string' && x && !['default', '_initial'].includes(x)) out.push(x);
        else if (Array.isArray(x)) x.forEach(collect);
        else if (x && typeof x === 'object') Object.values(x).forEach(collect);
      };
      collect(v);
    }
    presetIds(b.inner, out);
  }
  return out;
}

function findVariable(design: Design, id: string): { type: string; v: { value?: unknown; label?: string; status?: string } } | undefined {
  for (const [type, items] of Object.entries(design.variables ?? {})) {
    if (items && typeof items === 'object' && id in items) return { type, v: (items as Record<string, { value?: unknown }>)[id]! };
  }
  return undefined;
}

/** Paths of divi/global-layout reference blocks, in document order. */
function referencePaths(list: Block[], prefix = ''): { path: string; id: number }[] {
  const out: { path: string; id: number }[] = [];
  list.filter((b) => b.name !== null).forEach((b, i) => {
    const path = prefix ? `${prefix}.${i}` : String(i);
    if (b.name === 'divi/global-layout') out.push({ path, id: Number(b.attrs.globalModule) });
    else out.push(...referencePaths(b.inner, path));
  });
  return out;
}

/** Replace global library references with the item's blocks (nested ones too, up to 5 levels). */
export async function expandReferences(src: WpClient, markup: string): Promise<{ markup: string; used: { id: number; title: string; checksum: string }[] }> {
  const used = new Map<number, { id: number; title: string; checksum: string; blocks: string }>();
  for (let depth = 0; depth < 5; depth++) {
    const doc = parse(markup);
    const refs = referencePaths(topLevel(doc));
    if (!refs.length) break;
    for (const r of refs) {
      if (!used.has(r.id)) {
        const item = await src.getPost(r.id).catch(() => null);
        if (!item || item.type !== 'et_pb_layout') throw new Error(`The page uses library item #${r.id}, which cannot be read on ${src.site.url}.`);
        used.set(r.id, { id: r.id, title: item.title, checksum: item.checksum, blocks: libraryBlocks(item.content) });
      }
    }
    // Last first, so earlier paths stay valid while later ones grow.
    applyOps(doc, [...refs].reverse().map((r) => ({ op: 'replace' as const, path: r.path, markup: used.get(r.id)!.blocks })));
    markup = serialize(doc);
    if (depth === 4 && referencePaths(topLevel(parse(markup))).length) throw new Error('Library references nest more than 5 levels deep (or loop).');
  }
  return { markup, used: [...used.values()].map(({ id, title, checksum }) => ({ id, title, checksum })) };
}

export async function planTransfer(src: WpClient, dst: WpClient, fromId: number) {
  const post = await src.getPost(fromId);
  const expanded = await expandReferences(src, post.content);
  const markup = expanded.markup;
  const doc = parse(markup);
  const [sd, td] = (await Promise.all([src.design(), dst.design()])) as [Design, Design];
  const targetPresets = JSON.stringify(td.presets ?? {});
  const rows: TokenRow[] = [];
  // Library items are copied in as plain blocks; their checksum keeps the plan honest.
  for (const u of expanded.used) rows.push({ id: String(u.id), kind: 'library', status: 'missing', source: u.title, target: u.checksum });

  for (const id of uniq(markup.match(/gcid-[a-z0-9-]+/g) ?? [])) {
    const s = sd.colors?.[id];
    const t = td.colors?.[id];
    rows.push({ id, kind: 'color', source: s?.color, target: t?.color, status: !t ? 'missing' : t.color === s?.color ? 'same' : 'conflict' });
  }
  for (const id of uniq(markup.match(/gvid-[a-z0-9-]+/g) ?? [])) {
    const s = findVariable(sd, id);
    const t = findVariable(td, id);
    const active = t && t.v.status !== 'archived';
    rows.push({ id, kind: 'variable', type: s?.type, source: s?.v.value, target: t?.v.value, status: !active ? 'missing' : JSON.stringify(t!.v.value) === JSON.stringify(s?.v.value) ? 'same' : 'conflict' });
  }
  for (const id of uniq(presetIds(doc))) {
    rows.push({ id, kind: 'preset', status: targetPresets.includes(`"${id}"`) ? 'same' : 'missing' });
  }
  const host = new URL(src.site.url).host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const imgRe = new RegExp(`https?:(?:\\\\?/){2}${host}(?:\\\\?/)wp-content(?:\\\\?/)uploads(?:\\\\?/)[^"'\\s)\\\\]+`, 'g');
  for (const url of uniq(markup.match(imgRe) ?? [])) rows.push({ id: url, kind: 'image', status: 'missing' });

  const plan_hash = createHash('sha256')
    .update(JSON.stringify({ from: src.site.url, to: dst.site.url, fromId, checksum: post.checksum, rows: rows.map((r) => [r.kind, r.id, r.status, r.target]) }))
    .digest('hex');
  return { source: { id: post.id, title: post.title, type: post.type, checksum: post.checksum }, rows, plan_hash, markup };
}

export function registerTransferTools(server: McpServer, ctx: Ctx): void {
  tool(server, ctx, 'divi_transfer', {
    description:
      'Copy a page or a Theme Builder header/body/footer from one configured site to another. action=plan lists the colors, variables, presets and images it depends on and whether the target has them (same/conflict/missing) and returns plan_hash. action=apply (same args + plan_hash) creates missing colors and variables on the target, copies images into its media library, rewrites their URLs, then creates the page or sets the area on the target\'s default (or given) Theme Builder template. Conflicting tokens keep the target value unless on_conflict="use_source". Presets the target lacks are imported (Divi may remap their ids; references are rewritten) unless drop_missing_presets is true. Global Divi Library items the layout references are copied in as plain blocks, since library ids differ between sites.',
    inputSchema: {
      action: z.enum(['plan', 'apply']),
      from_site: z.string(),
      from_id: z.number().int().describe('Page, post, project, or header/body/footer layout id on the source site'),
      to_site: z.string(),
      as: z.enum(['page', 'header', 'body', 'footer']).describe('What to create on the target'),
      title: z.string().optional(),
      template_id: z.number().int().optional().describe('Target Theme Builder template; default template when omitted'),
      plan_hash: z.string().optional(),
      on_conflict: z.enum(['keep_target', 'use_source']).optional(),
      drop_missing_presets: z.boolean().optional(),
    },
    run: async (_c, a) => {
      if (a.from_site === a.to_site) throw new Error('from_site and to_site must differ (use divi_page_create from_id to copy within a site).');
      const src = ctx.client(a.from_site);
      const dst = ctx.client(a.to_site);
      const plan = await planTransfer(src, dst, a.from_id);
      const summary = plan.rows.reduce<Record<string, number>>((m, r) => ((m[`${r.kind}:${r.status}`] = (m[`${r.kind}:${r.status}`] ?? 0) + 1), m), {});
      const missingPresets = plan.rows.filter((r) => r.kind === 'preset' && r.status === 'missing');

      if (a.action === 'plan') {
        return json({
          source: plan.source, as: a.as, to: dst.site.url, summary, rows: plan.rows, plan_hash: plan.plan_hash,
          presets: missingPresets.length ? `${missingPresets.length} preset(s) will be imported into the target (or removed with drop_missing_presets: true).` : null,
        });
      }

      if (!a.plan_hash || a.plan_hash !== plan.plan_hash) throw new Error('Refused: the source layout or the target\'s tokens changed since the plan (or plan_hash is missing). Run plan again.');

      let markup = plan.markup;
      // 1. Design tokens the target lacks (or should take from the source).
      const colors: Record<string, { color: string; label?: string }> = {};
      const variables: Record<string, Record<string, { value: unknown; label?: string }>> = {};
      const sd = (await src.design()) as Design;
      for (const r of plan.rows) {
        const take = r.status === 'missing' || (r.status === 'conflict' && a.on_conflict === 'use_source');
        if (!take) continue;
        if (r.kind === 'color' && typeof r.source === 'string') colors[r.id] = { color: r.source, label: sd.colors?.[r.id]?.label };
        if (r.kind === 'variable' && r.type && r.source !== undefined) (variables[r.type] ??= {})[r.id] = { value: r.source, label: findVariable(sd, r.id)?.v.label };
      }
      let designSnapshot: number | null = null;
      if (Object.keys(colors).length || Object.keys(variables).length) {
        const res = await dst.designSet({ colors: Object.keys(colors).length ? colors : undefined, variables: Object.keys(variables).length ? variables : undefined, reason: `transfer from ${src.site.name}` });
        designSnapshot = res.snapshot_id;
      }
      // 2. Images: copy into the target media library, rewrite URLs.
      const images: Record<string, string> = {};
      for (const r of plan.rows.filter((x) => x.kind === 'image')) {
        const plain = r.id.replace(/\\\//g, '/');
        const resp = await fetch(plain, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
        if (!resp.ok) throw new Error(`Could not download ${plain} (HTTP ${resp.status}); nothing was created on the target except design tokens (undo: divi_snapshots id=0 restore=${designSnapshot}).`);
        const up = await dst.uploadMedia(await resp.arrayBuffer(), plain.split('/').pop() ?? 'image', resp.headers.get('content-type') ?? 'application/octet-stream');
        images[plain] = up.source_url;
        markup = markup.split(r.id).join(r.id.includes('\\/') ? up.source_url.replace(/\//g, '\\/') : up.source_url);
      }
      // 3. Presets the target lacks: carry them through Divi's import path and
      //    rewrite ids it remapped, or drop the references when asked to.
      let presetMappings: Record<string, string> = {};
      if (missingPresets.length && a.drop_missing_presets) {
        markup = rewritePresets(markup, Object.fromEntries(missingPresets.map((p) => [p.id, ''])));
      } else if (missingPresets.length) {
        const used = await src.presetsUsed(a.from_id);
        const res = await dst.presetsImport(used, `transfer from ${src.site.name}`);
        presetMappings = { ...(res.preset_id_mappings.module ?? {}), ...(res.preset_id_mappings.group ?? {}) };
        markup = rewritePresets(markup, presetMappings);
      }
      // 4. Create on the target through the validated paths.
      const doc = parse(ensurePlaceholder(markup));
      await guard(dst, null, doc);
      let created: unknown;
      if (a.as === 'page') {
        created = await dst.createPost({ title: a.title ?? `${plan.source.title}`, type: 'page', status: 'draft', content: ensurePlaceholder(markup) });
      } else {
        created = await dst.saveTemplate({
          ...(a.template_id ? { template_id: a.template_id } : { default: true }),
          [a.as]: { markup: ensurePlaceholder(markup), title: a.title ?? `${plan.source.title} (from ${src.site.name})` },
        });
      }
      return json({ applied: true, summary, design_snapshot: designSnapshot, images, preset_mappings: presetMappings, created });
    },
  });
}
