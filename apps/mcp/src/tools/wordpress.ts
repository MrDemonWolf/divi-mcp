// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Basic WordPress tools over core REST (no plugin needed for these).
 * WordPress 6.9+ ships the Abilities API but no MCP transport, so these cover
 * the everyday jobs around a Divi site: posts and pages, categories and tags,
 * media, menus and the site title. Divi layouts stay with the divi_page_*
 * tools, which validate and snapshot every change.
 */
import { readFile, realpath } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { WpClient } from '../client.js';
import { type Ctx, json, siteArg, tool } from './util.js';

type Obj = Record<string, unknown>;

const DIVI_MARKUP = /<!--\s*wp:divi\//;

/** Resolve a post type or taxonomy slug to its REST base, e.g. "post" -> "posts". */
const baseCache = new WeakMap<WpClient, Map<string, string>>();
async function restBase(c: WpClient, kind: 'types' | 'taxonomies', slug: string): Promise<string> {
  let cache = baseCache.get(c);
  if (!cache) baseCache.set(c, (cache = new Map()));
  const key = `${kind}:${slug}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const all = await c.core<Record<string, { rest_base?: string; rest_namespace?: string }>>('GET', `/wp/v2/${kind}`, undefined, { context: 'edit' });
  for (const [s, v] of Object.entries(all)) if (v.rest_base && (v.rest_namespace ?? 'wp/v2') === 'wp/v2') cache.set(`${kind}:${s}`, v.rest_base);
  const found = cache.get(key) ?? (Object.values(all).some((v) => v.rest_base === slug) ? slug : undefined);
  if (!found) throw new Error(`Unknown ${kind === 'types' ? 'post type' : 'taxonomy'} "${slug}". Available: ${Object.keys(all).join(', ')}`);
  return found;
}

const raw = (v: unknown): unknown => (v && typeof v === 'object' && 'raw' in v ? (v as { raw: unknown }).raw : v && typeof v === 'object' && 'rendered' in v ? (v as { rendered: unknown }).rendered : v);

function summarizePost(p: Obj): Obj {
  return { id: p.id, type: p.type, status: p.status, title: raw(p.title), slug: p.slug, link: p.link, modified: p.modified, parent: p.parent || undefined };
}

const postFields = z
  .object({
    title: z.string(),
    status: z.enum(['draft', 'pending', 'publish', 'private', 'future']),
    slug: z.string(),
    excerpt: z.string(),
    content: z.string().describe('Plain block/HTML content. Not for Divi layouts: use divi_page_write'),
    parent: z.number().int(),
    menu_order: z.number().int(),
    featured_media: z.number().int().describe('Media id; 0 removes'),
    categories: z.array(z.number().int()),
    tags: z.array(z.number().int()),
    date: z.string().describe('ISO date; with status=future schedules the post'),
    comment_status: z.enum(['open', 'closed']),
    template: z.string(),
  })
  .partial()
  .strict();

export function registerWordPressTools(server: McpServer, ctx: Ctx): void {
  tool(server, ctx, 'wp_site', {
    description:
      'The WordPress site itself. action=info: name, tagline, URL, timezone, WordPress features, and who you are connected as. settings: reading settings (title, tagline, homepage, posts page). settings_set: change those (needs an administrator).',
    inputSchema: {
      ...siteArg,
      action: z.enum(['info', 'settings', 'settings_set']),
      settings: z
        .object({
          title: z.string(),
          description: z.string().describe('Tagline'),
          show_on_front: z.enum(['posts', 'page']),
          page_on_front: z.number().int(),
          page_for_posts: z.number().int(),
          posts_per_page: z.number().int().min(1).max(100),
        })
        .partial()
        .strict()
        .optional(),
    },
    annotations: { idempotentHint: true },
    run: async (c, a) => {
      if (a.action === 'info') {
        const [root, me] = await Promise.all([
          c.core<Obj>('GET', '/'),
          c.core<Obj>('GET', '/wp/v2/users/me', undefined, { context: 'edit' }),
        ]);
        return json({
          name: root.name,
          tagline: root.description,
          url: root.url,
          home: root.home,
          timezone: root.timezone_string || `UTC${Number(root.gmt_offset) >= 0 ? '+' : ''}${root.gmt_offset}`,
          namespaces: root.namespaces,
          user: { id: me.id, name: me.name, roles: me.roles },
        });
      }
      const keys = ['title', 'description', 'show_on_front', 'page_on_front', 'page_for_posts', 'posts_per_page'];
      const pick = (s: Obj) => Object.fromEntries(keys.map((k) => [k, s[k]]));
      if (a.action === 'settings') return json(pick(await c.core<Obj>('GET', '/wp/v2/settings')));
      if (!a.settings || !Object.keys(a.settings).length) throw new Error('settings_set needs settings');
      const before = pick(await c.core<Obj>('GET', '/wp/v2/settings'));
      const after = pick(await c.core<Obj>('POST', '/wp/v2/settings', a.settings));
      return json({ before, after });
    },
  });

  tool(server, ctx, 'wp_content', {
    description:
      'Posts, pages and other post types through core WordPress. list/get/create/update/trash. Use it for titles, slugs, status, excerpts, parents, categories, tags, featured images and plain (non-Divi) content. Content that holds Divi layout markup is refused here: read and write it with divi_page_get / divi_page_write so it is validated and snapshotted. trash moves to the Trash (restorable); nothing is permanently deleted.',
    inputSchema: {
      ...siteArg,
      action: z.enum(['list', 'get', 'create', 'update', 'trash']),
      type: z.string().default('post').describe('Post type slug: post, page, project, or any custom type with REST support'),
      id: z.number().int().optional(),
      search: z.string().optional(),
      status: z.string().optional().describe('For list: publish, draft, pending, private, future, trash or any'),
      category: z.number().int().optional().describe('For list: posts in this category'),
      page: z.number().int().min(1).default(1),
      per_page: z.number().int().min(1).max(100).default(20),
      fields: postFields.optional(),
    },
    run: async (c, a) => {
      const base = await restBase(c, 'types', a.type);
      const route = `/wp/v2/${base}`;
      const need = () => {
        if (a.id === undefined) throw new Error(`${a.action} needs id`);
        return a.id;
      };
      switch (a.action) {
        case 'list': {
          const rows = await c.core<Obj[]>('GET', route, undefined, {
            context: 'edit', search: a.search, status: a.status ?? 'any', categories: a.category, page: a.page, per_page: a.per_page, orderby: 'modified',
          });
          return json(rows.map(summarizePost));
        }
        case 'get': {
          const p = await c.core<Obj>('GET', `${route}/${need()}`, undefined, { context: 'edit' });
          const content = String(raw(p.content) ?? '');
          return json({
            ...summarizePost(p),
            excerpt: raw(p.excerpt), date: p.date, menu_order: p.menu_order, featured_media: p.featured_media,
            categories: p.categories, tags: p.tags, template: p.template, comment_status: p.comment_status,
            ...(DIVI_MARKUP.test(content)
              ? { content: null, divi: true, note: 'Divi layout: read it with divi_page_get' }
              : { content: content.length > 20000 ? content.slice(0, 20000) + '\n[truncated]' : content }),
          });
        }
        case 'create':
        case 'update': {
          const f = a.fields ?? {};
          if (!Object.keys(f).length) throw new Error(`${a.action} needs fields`);
          if (f.content !== undefined && DIVI_MARKUP.test(f.content)) throw new Error('This content is Divi layout markup; use divi_page_create or divi_page_write.');
          if (a.action === 'update') {
            const id = need();
            if (f.content !== undefined) {
              const cur = await c.core<Obj>('GET', `${route}/${id}`, undefined, { context: 'edit' });
              if (DIVI_MARKUP.test(String(raw(cur.content) ?? ''))) throw new Error('This page is a Divi layout; change its content with divi_page_edit or divi_page_write.');
            }
            return json(summarizePost(await c.core<Obj>('POST', `${route}/${id}`, f)));
          }
          return json(summarizePost(await c.core<Obj>('POST', route, { status: 'draft', ...f })));
        }
        case 'trash':
          return json(summarizePost(await c.core<Obj>('DELETE', `${route}/${need()}`)));
      }
    },
  });

  tool(server, ctx, 'wp_terms', {
    description: 'Categories, tags and other taxonomies. list (with search), create, update (name, slug, description, parent).',
    inputSchema: {
      ...siteArg,
      action: z.enum(['list', 'create', 'update']),
      taxonomy: z.string().default('category').describe('category, post_tag, project_category, …'),
      id: z.number().int().optional(),
      search: z.string().optional(),
      fields: z.object({ name: z.string(), slug: z.string(), description: z.string(), parent: z.number().int() }).partial().strict().optional(),
    },
    run: async (c, a) => {
      const route = `/wp/v2/${await restBase(c, 'taxonomies', a.taxonomy)}`;
      const slim = (t: Obj) => ({ id: t.id, name: t.name, slug: t.slug, parent: t.parent || undefined, count: t.count, description: t.description || undefined });
      if (a.action === 'list') return json((await c.core<Obj[]>('GET', route, undefined, { search: a.search, per_page: 100, hide_empty: false })).map(slim));
      if (!a.fields || !Object.keys(a.fields).length) throw new Error(`${a.action} needs fields`);
      if (a.action === 'create') {
        if (!a.fields.name) throw new Error('create needs fields.name');
        return json(slim(await c.core<Obj>('POST', route, a.fields)));
      }
      if (a.id === undefined) throw new Error('update needs id');
      return json(slim(await c.core<Obj>('POST', `${route}/${a.id}`, a.fields)));
    },
  });

  const MIME: Record<string, string> = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
    '.avif': 'image/avif', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg',
  };
  tool(server, ctx, 'wp_media', {
    description:
      'Media library. list (search, type), get, upload (from an https URL or a local file path on this computer; returns the id and URL to use in Divi image modules or as featured_media), update (alt text, title, caption).',
    inputSchema: {
      ...siteArg,
      action: z.enum(['list', 'get', 'upload', 'update']),
      id: z.number().int().optional(),
      search: z.string().optional(),
      media_type: z.enum(['image', 'video', 'audio', 'application']).optional(),
      source: z.string().optional().describe('For upload: https URL or absolute local path'),
      fields: z.object({ alt_text: z.string(), title: z.string(), caption: z.string() }).partial().strict().optional(),
    },
    run: async (c, a) => {
      const slim = (m: Obj) => ({ id: m.id, title: raw(m.title), url: m.source_url, mime: m.mime_type, alt: m.alt_text, width: (m.media_details as Obj | undefined)?.width, height: (m.media_details as Obj | undefined)?.height });
      switch (a.action) {
        case 'list':
          return json((await c.core<Obj[]>('GET', '/wp/v2/media', undefined, { search: a.search, media_type: a.media_type, per_page: 50 })).map(slim));
        case 'get':
          if (a.id === undefined) throw new Error('get needs id');
          return json(slim(await c.core<Obj>('GET', `/wp/v2/media/${a.id}`, undefined, { context: 'edit' })));
        case 'upload': {
          if (!a.source) throw new Error('upload needs source');
          let bytes: ArrayBuffer;
          let name: string;
          let type: string;
          if (/^https:\/\//i.test(a.source)) {
            const res = await fetch(a.source, { signal: AbortSignal.timeout(60_000) });
            if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
            const len = Number(res.headers.get('content-length') ?? 0);
            if (len > 64 * 1024 * 1024) throw new Error('File is larger than 64 MB');
            bytes = await res.arrayBuffer();
            name = basename(new URL(res.url).pathname) || 'upload';
            type = (res.headers.get('content-type') ?? '').split(';')[0] || MIME[extname(name).toLowerCase()] || 'application/octet-stream';
          } else if (a.source.startsWith('/')) {
            // Only media files: never let a page's text talk an agent into
            // uploading a key or config file from this computer.
            const real = await realpath(a.source);
            const mime = MIME[extname(real).toLowerCase()];
            if (!mime || basename(real).startsWith('.')) throw new Error(`Only media files can be uploaded from disk (${Object.keys(MIME).join(', ')})`);
            const buf = await readFile(real);
            bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
            name = basename(real);
            type = mime;
          } else {
            throw new Error('source must be an https:// URL or an absolute file path');
          }
          if (bytes.byteLength > 64 * 1024 * 1024) throw new Error('File is larger than 64 MB');
          const up = await c.uploadMedia(bytes, name, type);
          if (a.fields && Object.keys(a.fields).length) await c.core('POST', `/wp/v2/media/${up.id}`, a.fields);
          return json({ id: up.id, url: up.source_url });
        }
        case 'update':
          if (a.id === undefined || !a.fields) throw new Error('update needs id and fields');
          return json(slim(await c.core<Obj>('POST', `/wp/v2/media/${a.id}`, a.fields)));
      }
    },
  });

  tool(server, ctx, 'wp_menus', {
    description:
      'Navigation menus (the classic menus Divi headers use). list: menus and theme locations. items: one menu\'s items in order. create: a new menu, optionally assigned to locations. add_item / update_item: link a page, post, category or custom URL (parent for submenus, menu_order for position). remove_item deletes one item (the page itself is untouched).',
    inputSchema: {
      ...siteArg,
      action: z.enum(['list', 'items', 'create', 'add_item', 'update_item', 'remove_item']),
      menu: z.number().int().optional().describe('Menu id'),
      item: z.number().int().optional().describe('Menu item id for update_item/remove_item'),
      name: z.string().optional().describe('For create'),
      locations: z.array(z.string()).optional().describe('For create: theme location slugs, e.g. primary-menu'),
      fields: z
        .object({
          title: z.string(),
          url: z.string().describe('Custom link URL'),
          object: z.string().describe('page, post, category, project, …'),
          object_id: z.number().int(),
          parent: z.number().int().describe('Parent menu item id; 0 for top level'),
          menu_order: z.number().int().min(1),
          target: z.enum(['', '_blank']),
        })
        .partial()
        .strict()
        .optional(),
    },
    run: async (c, a) => {
      const slimItem = (i: Obj) => ({ id: i.id, title: raw(i.title), url: i.url, type: i.type, object: i.object, object_id: i.object_id, parent: i.parent || undefined, order: i.menu_order, target: i.target || undefined });
      switch (a.action) {
        case 'list': {
          const [menus, locations] = await Promise.all([
            c.core<Obj[]>('GET', '/wp/v2/menus', undefined, { context: 'edit', per_page: 100 }),
            c.core<Record<string, Obj>>('GET', '/wp/v2/menu-locations'),
          ]);
          return json({
            menus: menus.map((m) => ({ id: m.id, name: m.name, slug: m.slug, locations: m.locations })),
            locations: Object.values(locations).map((l) => ({ slug: l.name, label: l.description, menu: l.menu || null })),
          });
        }
        case 'items': {
          if (a.menu === undefined) throw new Error('items needs menu');
          const items = await c.core<Obj[]>('GET', '/wp/v2/menu-items', undefined, { menus: a.menu, per_page: 100, context: 'edit', orderby: 'menu_order', order: 'asc' });
          return json(items.map(slimItem));
        }
        case 'create': {
          if (!a.name) throw new Error('create needs name');
          const m = await c.core<Obj>('POST', '/wp/v2/menus', { name: a.name, locations: a.locations ?? [] });
          return json({ id: m.id, name: m.name, locations: m.locations });
        }
        case 'add_item': {
          if (a.menu === undefined || !a.fields) throw new Error('add_item needs menu and fields');
          const f = a.fields;
          const body: Obj = { menus: a.menu, status: 'publish', ...f };
          if (f.object_id !== undefined) {
            const obj = f.object ?? 'page';
            body.object = obj;
            body.type = ['category', 'post_tag', 'project_category', 'project_tag'].includes(obj) ? 'taxonomy' : 'post_type';
          } else if (f.url) {
            body.type = 'custom';
            if (!f.title) throw new Error('A custom link needs a title');
          } else {
            throw new Error('add_item needs fields.object_id (a page, post or term) or fields.url');
          }
          return json(slimItem(await c.core<Obj>('POST', '/wp/v2/menu-items', body)));
        }
        case 'update_item':
          if (a.item === undefined || !a.fields) throw new Error('update_item needs item and fields');
          return json(slimItem(await c.core<Obj>('POST', `/wp/v2/menu-items/${a.item}`, a.fields)));
        case 'remove_item':
          if (a.item === undefined) throw new Error('remove_item needs item');
          await c.core('DELETE', `/wp/v2/menu-items/${a.item}`, undefined, { force: true });
          return json({ removed: a.item });
      }
    },
  });
}
