// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Divi Library: list saved layouts, sections, rows and modules; save part of a
 * page (or new markup) to the library; insert a library item into a page.
 * A global item goes into pages as a divi/global-layout reference, so editing
 * the item (divi_page_edit with its id) updates every page that uses it.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { type Block, ensurePlaceholder, parse, serialize, serializeBlock } from '../blocks.js';
import { applyOps, resolve, topLevel } from '../tree.js';
import { guard } from './guard.js';
import { type Ctx, json, siteArg, tool } from './util.js';

type LayoutType = 'layout' | 'section' | 'row' | 'module';

/** What kind of library item a block becomes. */
export function layoutTypeOf(b: Block): LayoutType {
  if (b.name === 'divi/placeholder') return 'layout';
  if (b.name === 'divi/section') return 'section';
  if (b.name === 'divi/row' || b.name === 'divi/row-inner') return 'row';
  return 'module';
}

/** Divi's fullwidth flag: fullwidth sections and fullwidth-* modules. */
export function widthOf(b: Block): 'fullwidth' | 'regular' {
  const type = (b.attrs.module as { advanced?: { type?: { desktop?: { value?: string } } } } | undefined)?.advanced?.type?.desktop?.value;
  return type === 'fullwidth' || /^divi\/fullwidth-/.test(b.name ?? '') ? 'fullwidth' : 'regular';
}

/** The reference block Divi uses for a global library item. */
export function referenceMarkup(id: number): string {
  return `<!-- wp:divi/global-layout {"globalModule":"${id}"} /-->`;
}

/** Library content without its placeholder wrapper, ready to insert into a page. */
export function libraryBlocks(content: string): string {
  const top = topLevel(parse(content));
  if (top.length === 1 && top[0]!.name === 'divi/placeholder') return top[0]!.inner.map(serializeBlock).join('');
  return serialize(top);
}

export function registerLibraryTools(server: McpServer, ctx: Ctx): void {
  tool(server, ctx, 'divi_library', {
    description:
      'Divi Library. list: saved layouts, sections, rows and modules (filter by type, scope, search). save: put a block from a page (id + path + checksum) or new markup into the library; global: true makes it a global item and, for a page block, swaps that block for a live reference so later edits to the item show everywhere. insert: add a library item to a page under parent at index (global items go in as a reference; others are copied). Edit an item itself with divi_page_get / divi_page_edit using its library id.',
    inputSchema: {
      ...siteArg,
      action: z.enum(['list', 'save', 'insert']),
      type: z.enum(['layout', 'section', 'row', 'module']).optional().describe('list filter, or the type of new markup for save'),
      scope: z.enum(['global', 'non_global']).optional().describe('list filter'),
      search: z.string().optional(),
      name: z.string().optional().describe('save: library item name'),
      global: z.boolean().optional().describe('save: make a global item (default false)'),
      categories: z.array(z.string()).max(10).optional().describe('save: library category names (created if missing)'),
      id: z.number().int().optional().describe('save: source page id; insert: target page id'),
      path: z.string().optional().describe('save: block path on the source page'),
      checksum: z.string().optional().describe('Page checksum from your last read (save from a page, insert)'),
      markup: z.string().optional().describe('save: Divi markup instead of a page block'),
      item: z.number().int().optional().describe('insert: library item id'),
      parent: z.string().optional().describe('insert: parent path ("0" = top of the page, inside the placeholder)'),
      index: z.number().int().min(0).optional(),
    },
    run: async (c, a) => {
      if (a.action === 'list') return json(await c.library({ type: a.type, scope: a.scope, search: a.search }));

      if (a.action === 'save') {
        if (!a.name) throw new Error('save needs name');
        const scope = a.global ? 'global' : 'non_global';
        if (a.markup !== undefined) {
          if (a.id !== undefined || a.path !== undefined) throw new Error('Pass markup or id + path, not both');
          const top = topLevel(parse(ensurePlaceholder(a.markup)));
          const first = top[0]?.inner[0];
          if (!first) throw new Error('markup holds no blocks');
          const content = ensurePlaceholder(a.markup);
          const validation = await guard(c, null, parse(content));
          const type = a.type ?? (top[0]!.inner.length > 1 ? 'layout' : layoutTypeOf(first));
          const res = await c.librarySave({ name: a.name, content, layout_type: type, scope, width: widthOf(first), module: type === 'module' ? first.name ?? '' : undefined, categories: a.categories });
          return json({ ...res, validation });
        }
        if (a.id === undefined || a.path === undefined || !a.checksum) throw new Error('save from a page needs id, path and checksum (or pass markup)');
        const page = await c.getPost(a.id);
        if (page.checksum !== a.checksum) throw new Error(`Page #${a.id} changed since you read it (checksum is now ${page.checksum}). Re-read before saving.`);
        const doc = parse(page.content);
        const node = resolve(doc, a.path);
        if (node.name === 'divi/global-layout') throw new Error('That block is already a reference to library item ' + String(node.attrs.globalModule));
        const type = layoutTypeOf(node);
        const content = type === 'layout' ? serializeBlock(node) : ensurePlaceholder(serializeBlock(node));
        const saved = await c.librarySave({ name: a.name, content, layout_type: type, scope, width: widthOf(node), module: type === 'module' ? node.name ?? '' : undefined, categories: a.categories });
        if (!a.global || type === 'layout') return json({ ...saved, page_unchanged: true });
        // Link the page to the new global item, the way Divi's own "save as global" does.
        applyOps(doc, [{ op: 'replace', path: a.path, markup: referenceMarkup(saved.id) }]);
        const next = serialize(doc);
        await guard(c, parse(page.content), parse(next));
        const write = await c.writePost(a.id, next, a.checksum, `linked ${a.path} to global library item #${saved.id}`);
        return json({ ...saved, page: write });
      }

      // insert
      if (a.id === undefined || a.item === undefined || a.parent === undefined || !a.checksum) throw new Error('insert needs id, item, parent and checksum');
      const items = await c.library({});
      const meta = items.find((i) => i.id === a.item);
      if (!meta) throw new Error(`Library item #${a.item} not found`);
      const markup = meta.global ? referenceMarkup(meta.id) : libraryBlocks((await c.getPost(meta.id)).content);
      if (!markup) throw new Error(`Library item #${a.item} is empty`);
      const page = await c.getPost(a.id);
      if (page.checksum !== a.checksum) throw new Error(`Page #${a.id} changed since you read it (checksum is now ${page.checksum}). Re-read before inserting.`);
      const doc = parse(page.content);
      const log = applyOps(doc, [{ op: 'insert', parent: a.parent, index: a.index, markup }]);
      const next = serialize(doc);
      const validation = await guard(c, parse(page.content), parse(next));
      const res = await c.writePost(a.id, next, a.checksum, `inserted library item #${meta.id} (${meta.title})`);
      return json({ log, linked: meta.global, ...res, validation });
    },
  });
}
