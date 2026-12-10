// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ensurePlaceholder, parse, serialize, serializeBlock } from '../blocks.js';
import { type EditOp, applyOps, find, outline, resolve } from '../tree.js';
import { formatIssues, validate } from '../validate.js';
import { guard } from './guard.js';
import { type Ctx, json, siteArg, text, tool } from './util.js';

const opSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('set_attrs'),
    path: z.string(),
    patch: z.record(z.string(), z.unknown()).describe('JSON Merge Patch: nested objects merge, null deletes a key'),
  }),
  z.object({
    op: z.literal('insert'),
    parent: z.string().describe('Container path; "" is the document root'),
    index: z.number().int().min(0).optional().describe('Child position; omit to append'),
    markup: z.string().describe('Divi block markup for the new block(s)'),
  }),
  z.object({ op: z.literal('replace'), path: z.string(), markup: z.string() }),
  z.object({ op: z.literal('remove'), path: z.string() }),
  z.object({ op: z.literal('move'), path: z.string(), parent: z.string(), index: z.number().int().min(0).optional() }),
]);

/** Remove <script>/<style> blocks with indexOf scans (a lazy regex here is quadratic on unclosed tags). */
export function stripScripts(html: string): string {
  const lower = html.toLowerCase();
  let out = '';
  let pos = 0;
  for (;;) {
    const s = lower.indexOf('<script', pos);
    const t = lower.indexOf('<style', pos);
    const start = s === -1 ? t : t === -1 ? s : Math.min(s, t);
    if (start === -1) break;
    const tag = start === s ? '</script' : '</style';
    const close = lower.indexOf(tag, start);
    out += html.slice(pos, start) + ' ';
    if (close === -1) return out; // unclosed: drop the rest, it is not visible text
    const gt = lower.indexOf('>', close);
    pos = gt === -1 ? html.length : gt + 1;
  }
  return out + html.slice(pos);
}

export function registerPageTools(server: McpServer, ctx: Ctx): void {
  tool(server, ctx, 'divi_page_list', {
    description: 'List pages, posts, Divi projects or Theme Builder layouts (header/body/footer). Returns id, title, status and whether Divi 5 built it.',
    inputSchema: {
      ...siteArg,
      type: z.enum(['page', 'post', 'project', 'et_header_layout', 'et_body_layout', 'et_footer_layout', 'et_pb_layout']).optional(),
      search: z.string().optional(),
      status: z.enum(['any', 'publish', 'draft', 'private', 'pending', 'future']).optional(),
      page: z.number().int().min(1).optional(),
    },
    annotations: { readOnlyHint: true },
    run: async (c, a) => json(await c.listPosts({ type: a.type, search: a.search, status: a.status, page: a.page, per_page: 50 })),
  });

  tool(server, ctx, 'divi_page_get', {
    description:
      'Read a Divi page. view=outline (default) gives one line per block with its path; view=node gives one block\'s full attrs and markup; view=markup gives the whole page; view=rendered gives the visible text Divi renders (use it to check a module did not render empty); view=validate checks the structure against Divi\'s module catalog. Always returns the checksum that edits must pass back.',
    inputSchema: {
      ...siteArg,
      id: z.number().int(),
      view: z.enum(['outline', 'node', 'markup', 'rendered', 'validate']).optional(),
      path: z.string().optional().describe('Block path for view=node, or subtree root for view=outline'),
      depth: z.number().int().min(0).optional().describe('Outline depth limit'),
    },
    annotations: { readOnlyHint: true },
    run: async (c, a) => {
      const post = await c.getPost(a.id);
      const head = `#${post.id} "${post.title}" (${post.type}, ${post.status}) checksum=${post.checksum}`;
      const view = a.view ?? 'outline';
      if (view === 'markup') return text(`${head}\n\n${post.content}`);
      if (view === 'rendered') {
        const r = await c.render(a.id);
        const visible = stripScripts(r.html)
          .replace(/<\/(p|h[1-6]|li|div|section|a)>/gi, '\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/g, ' ')
          .replace(/[ \t]+/g, ' ')
          .replace(/\n\s*\n+/g, '\n')
          .trim();
        return text(`${head}\nrendered ${r.bytes} bytes of HTML; visible text:\n\n${visible.slice(0, 6000)}${visible.length > 6000 ? '\n…' : ''}`);
      }
      const doc = parse(post.content);
      if (view === 'validate') {
        const catalog = await c.catalog();
        if (!catalog) return text(`${head}\nValidation unavailable: update the MCP Bridge for Divi plugin (needs 0.3.0+).`);
        const issues = validate(doc, catalog);
        const errors = issues.filter((i) => i.level === 'error').length;
        return text(`${head}\nDivi ${catalog.divi}: ${errors} error(s), ${issues.length - errors} warning(s)\n\n${formatIssues(issues, 60) || 'No problems found.'}`);
      }
      if (view === 'node') {
        if (!a.path) throw new Error('view=node needs a path');
        const b = resolve(doc, a.path);
        return text(`${head}\npath=${a.path} module=${b.name}\nattrs=${JSON.stringify(b.attrs, null, 1)}\n\nmarkup:\n${serializeBlock(b)}`);
      }
      return text(`${head}\n\n${outline(doc, { maxDepth: a.depth, root: a.path }) || '(empty page)'}`);
    },
  });

  tool(server, ctx, 'divi_page_find', {
    description: 'Find blocks by module name (e.g. "text", "button"), admin label, or visible text. Returns paths.',
    inputSchema: {
      ...siteArg,
      id: z.number().int(),
      module: z.string().optional(),
      label: z.string().optional(),
      text: z.string().optional(),
    },
    annotations: { readOnlyHint: true },
    run: async (c, a) => {
      const post = await c.getPost(a.id);
      return json({ checksum: post.checksum, hits: find(parse(post.content), a) });
    },
  });

  tool(server, ctx, 'divi_page_edit', {
    description:
      'Edit a page with ordered operations: set_attrs (merge patch), insert, replace, remove, move. Paths are re-resolved after each op. Needs the checksum from your last read; if the page changed since, the edit is refused. Every write snapshots the old version first.',
    inputSchema: {
      ...siteArg,
      id: z.number().int(),
      checksum: z.string(),
      ops: z.array(opSchema).min(1),
      dry_run: z.boolean().optional(),
      reason: z.string().optional().describe('Short note saved with the snapshot'),
    },
    run: async (c, a) => {
      const post = await c.getPost(a.id);
      if (post.checksum !== a.checksum) {
        throw new Error(`Page #${a.id} changed since you read it (checksum is now ${post.checksum}). Re-read before editing.`);
      }
      const doc = parse(post.content);
      const log = applyOps(doc, a.ops as EditOp[]);
      const next = serialize(doc);
      const validation = await guard(c, parse(post.content), parse(next)); // throws if the edit adds structure errors
      if (a.dry_run) return json({ dry_run: true, log, validation, bytes_before: post.content.length, bytes_after: next.length });
      if (next === post.content) return json({ unchanged: true, log, checksum: post.checksum });
      const res = await c.writePost(a.id, next, a.checksum, a.reason ?? log.join('; ').slice(0, 200));
      return json({ log, ...res, validation });
    },
  });

  tool(server, ctx, 'divi_page_write', {
    description: 'Replace a page\'s whole Divi markup. Prefer divi_page_edit for partial changes. Needs the checksum from your last read; snapshots first.',
    inputSchema: { ...siteArg, id: z.number().int(), checksum: z.string(), markup: z.string(), reason: z.string().optional() },
    run: async (c, a) => {
      const markup = ensurePlaceholder(a.markup);
      const current = await c.getPost(a.id);
      const validation = await guard(c, parse(current.content), parse(markup));
      return json({ ...(await c.writePost(a.id, markup, a.checksum, a.reason ?? 'full write')), validation });
    },
  });

  tool(server, ctx, 'divi_page_create', {
    description:
      'Create a page (draft by default) from Divi block markup, or duplicate an existing one with from_id (a byte-for-byte copy with its template, featured image and terms; SEO fields are not copied). The divi/placeholder wrapper is added to new markup if missing.',
    inputSchema: {
      ...siteArg,
      title: z.string().min(1).optional().describe('Required with markup; defaults to "<source> (copy)" with from_id'),
      markup: z.string().optional(),
      from_id: z.number().int().optional().describe('Duplicate this page/post/project instead of using markup'),
      type: z.enum(['page', 'post', 'project']).optional(),
      status: z.enum(['draft', 'publish', 'private', 'pending']).optional(),
    },
    run: async (c, a) => {
      if (a.from_id !== undefined) {
        if (a.markup !== undefined) throw new Error('Pass either markup or from_id, not both');
        return json(await c.duplicate(a.from_id, { title: a.title, status: a.status ?? 'draft' }));
      }
      if (a.markup === undefined || !a.title) throw new Error('New pages need title and markup (or use from_id to duplicate)');
      const markup = ensurePlaceholder(a.markup);
      const validation = await guard(c, null, parse(markup));
      return json({ validation, ...await c.createPost({ title: a.title, type: a.type ?? 'page', status: a.status ?? 'draft', content: markup }) });
    },
  });

  tool(server, ctx, 'divi_snapshots', {
    description: 'List a page\'s automatic snapshots (kind "content" for page edits, "meta" for SEO changes), preview a restore, or restore one. preview=<snapshot id> changes nothing: it shows the blocks a restore would remove and add, structure errors before and after, and restore_with (the args for the restore, including the checksum, so the restore fails if the page changes after review). Content restores need the page\'s current checksum; SEO restores do not. A restore is itself snapshotted, so it can be undone.',
    inputSchema: {
      ...siteArg,
      id: z.number().int().describe('Page id, or 0 for site-wide design snapshots'),
      preview: z.number().int().optional().describe('Snapshot id to preview a restore of (changes nothing)'),
      restore: z.number().int().optional().describe('Snapshot id to restore'),
      checksum: z.string().optional().describe('Current page checksum, required with restore'),
    },
    run: async (c, a) => {
      if (a.preview !== undefined) {
        const own = (await c.listSnapshots(a.id)).some((s) => s.id === a.preview);
        if (!own) throw new Error(`Snapshot ${a.preview} does not belong to post ${a.id}`);
        return json(await c.previewSnapshot(a.preview));
      }
      if (a.restore === undefined) return json(await c.listSnapshots(a.id));
      const snap = (await c.listSnapshots(a.id)).find((s) => s.id === a.restore);
      if (!snap) throw new Error(`Snapshot ${a.restore} does not belong to post ${a.id}`);
      // SEO (meta) snapshots restore fields only; content snapshots need the page checksum.
      if (snap.kind === 'content' && !a.checksum) throw new Error('restore needs the page\'s current checksum (from divi_page_get)');
      return json(await c.restoreSnapshot(a.restore, a.checksum));
    },
  });
}
