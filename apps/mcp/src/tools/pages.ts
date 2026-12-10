import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ensurePlaceholder, parse, serialize, serializeBlock } from '../blocks.js';
import { type EditOp, applyOps, find, outline, resolve } from '../tree.js';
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
      'Read a Divi page. view=outline (default) gives one line per block with its path; view=node gives one block\'s full attrs and markup; view=markup gives the whole page. Always returns the checksum that edits must pass back.',
    inputSchema: {
      ...siteArg,
      id: z.number().int(),
      view: z.enum(['outline', 'node', 'markup']).optional(),
      path: z.string().optional().describe('Block path for view=node, or subtree root for view=outline'),
      depth: z.number().int().min(0).optional().describe('Outline depth limit'),
    },
    annotations: { readOnlyHint: true },
    run: async (c, a) => {
      const post = await c.getPost(a.id);
      const head = `#${post.id} "${post.title}" (${post.type}, ${post.status}) checksum=${post.checksum}`;
      const view = a.view ?? 'outline';
      if (view === 'markup') return text(`${head}\n\n${post.content}`);
      const doc = parse(post.content);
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
      parse(next); // the result must itself be valid block markup
      if (a.dry_run) return json({ dry_run: true, log, bytes_before: post.content.length, bytes_after: next.length });
      if (next === post.content) return json({ unchanged: true, log, checksum: post.checksum });
      const res = await c.writePost(a.id, next, a.checksum, a.reason ?? log.join('; ').slice(0, 200));
      return json({ log, ...res });
    },
  });

  tool(server, ctx, 'divi_page_write', {
    description: 'Replace a page\'s whole Divi markup. Prefer divi_page_edit for partial changes. Needs the checksum from your last read; snapshots first.',
    inputSchema: { ...siteArg, id: z.number().int(), checksum: z.string(), markup: z.string(), reason: z.string().optional() },
    run: async (c, a) => {
      const markup = ensurePlaceholder(a.markup);
      parse(markup);
      return json(await c.writePost(a.id, markup, a.checksum, a.reason ?? 'full write'));
    },
  });

  tool(server, ctx, 'divi_page_create', {
    description: 'Create a page (draft by default) from Divi block markup. The page-level divi/placeholder wrapper is added if missing.',
    inputSchema: {
      ...siteArg,
      title: z.string().min(1),
      markup: z.string(),
      type: z.enum(['page', 'post', 'project']).optional(),
      status: z.enum(['draft', 'publish', 'private', 'pending']).optional(),
    },
    run: async (c, a) => {
      const markup = ensurePlaceholder(a.markup);
      parse(markup);
      return json(await c.createPost({ title: a.title, type: a.type ?? 'page', status: a.status ?? 'draft', content: markup }));
    },
  });

  tool(server, ctx, 'divi_snapshots', {
    description: 'List a page\'s automatic snapshots, or restore one (pass restore + the page\'s current checksum). A restore is itself snapshotted, so it can be undone.',
    inputSchema: {
      ...siteArg,
      id: z.number().int().describe('Page id'),
      restore: z.number().int().optional().describe('Snapshot id to restore'),
      checksum: z.string().optional().describe('Current page checksum, required with restore'),
    },
    run: async (c, a) => {
      if (a.restore === undefined) return json(await c.listSnapshots(a.id));
      if (!a.checksum) throw new Error('restore needs the page\'s current checksum (from divi_page_get)');
      return json(await c.restoreSnapshot(a.restore, a.checksum));
    },
  });
}
