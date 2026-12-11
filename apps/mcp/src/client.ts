// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
/** REST client for the MCP Bridge for Divi plugin (namespace mdw-divi-mcp/v1). */
import { lookup } from 'node:dns/promises';
import type { SiteConfig } from './config.js';
import type { Catalog } from './validate.js';

export const REST_NS = 'mdw-divi-mcp/v1';

export class WpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

export interface PostSummary {
  id: number;
  title: string;
  type: string;
  status: string;
  modified: string;
  link: string;
  divi5: boolean;
}

export interface PostContent extends PostSummary {
  content: string;
  checksum: string;
}

export interface WriteResult {
  id: number;
  checksum: string;
  snapshot_id: number | null;
  modified: string;
  link: string;
}

export interface SeoState {
  id: number;
  provider: string | null;
  label?: string;
  fields: Partial<Record<SeoField, string | boolean>>;
  unsupported?: SeoField[];
  snapshot_id?: number;
}
export type SeoField = 'title' | 'description' | 'focus_keyword' | 'canonical' | 'noindex';

export interface Snapshot {
  id: number;
  kind?: 'content' | 'meta' | 'design' | 'fields';
  post_id: number;
  date: string;
  reason: string;
  user: string;
  checksum: string;
  bytes: number;
}

export interface LibraryItem {
  id: number;
  title: string;
  type: 'layout' | 'section' | 'row' | 'module' | '';
  global: boolean;
  width: string;
  categories: string[];
  modified: string;
  bytes: number;
  divi5: boolean;
}

export class WpClient {
  private readonly auth: string;
  private catalogPromise?: Promise<Catalog | null>;
  private transportChecked?: Promise<void>;

  constructor(readonly site: SiteConfig) {
    this.auth = 'Basic ' + Buffer.from(`${site.user}:${site.appPassword.replace(/\s+/g, '')}`).toString('base64');
  }

  /**
   * Plain http is only acceptable when the host is this machine: a ".local"
   * name can be another device on the LAN, which would see the password.
   */
  private checkTransport(): Promise<void> {
    this.transportChecked ??= (async () => {
      const u = new URL(this.site.url);
      if (u.protocol === 'https:' || this.site.allowInsecure) return;
      const host = u.hostname.replace(/^\[|\]$/g, '');
      const addrs = await lookup(host, { all: true }).catch(() => []);
      const loopback = addrs.length > 0 && addrs.every((a) => a.address === '::1' || a.address.startsWith('127.'));
      if (!loopback) {
        throw new WpError(`Refusing plain http to ${host}: it does not resolve only to this machine. Use https, or set allowInsecure for site "${this.site.name}" if you accept sending the password unencrypted.`, 0);
      }
    })();
    return this.transportChecked;
  }

  request<T>(method: string, route: string, body?: unknown, query?: Record<string, unknown>): Promise<T> {
    return this.send<T>(method, `/${REST_NS}${route}`, body, query, true);
  }

  /** Core WordPress REST (e.g. "/wp/v2/posts"); needs no plugin. */
  core<T>(method: string, route: string, body?: unknown, query?: Record<string, unknown>): Promise<T> {
    return this.send<T>(method, route, body, query, false);
  }

  private async send<T>(method: string, route: string, body: unknown, query: Record<string, unknown> | undefined, bridge: boolean): Promise<T> {
    await this.checkTransport();
    // ?rest_route= works with and without pretty permalinks.
    // Keep the route's slashes literal: Divi only registers its modules (needed
    // to render) when the request URI contains "?rest_route=/", not "%2F".
    const url = new URL(this.site.url + '/');
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== '') params.set(k, String(v));
    url.search = `?rest_route=${route}${params.size ? '&' + params.toString() : ''}`;

    const res = await fetch(url, {
      method,
      headers: { Authorization: this.auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
      redirect: 'error', // never replay the Authorization header to another location
    });
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      throw new WpError(`${method} ${route}: non-JSON response (HTTP ${res.status}): ${text.slice(0, 200)}`, res.status);
    }
    if (!res.ok) {
      const e = json as { code?: string; message?: string; data?: unknown } | null;
      if (bridge && res.status === 404 && e?.code === 'rest_no_route') {
        throw new WpError(`The MCP Bridge for Divi plugin is not active on ${this.site.url}.`, 404, e.code);
      }
      throw new WpError(`${e?.message ?? `HTTP ${res.status}`}`, res.status, e?.code, e?.data);
    }
    return json as T;
  }

  /** Upload a file to the WordPress media library (core REST route). */
  async uploadMedia(bytes: ArrayBuffer, filename: string, contentType: string): Promise<{ id: number; source_url: string }> {
    await this.checkTransport();
    const url = new URL(this.site.url + '/');
    url.search = '?rest_route=/wp/v2/media';
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: this.auth,
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
      },
      body: bytes,
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    });
    const json = (await res.json().catch(() => null)) as { id?: number; source_url?: string; message?: string } | null;
    if (!res.ok || !json?.id || !json.source_url) throw new WpError(`Media upload failed (HTTP ${res.status}): ${json?.message ?? 'no details'}`, res.status);
    return { id: json.id, source_url: json.source_url };
  }

  handshake() {
    return this.request<Record<string, unknown>>('GET', '/handshake');
  }
  listPosts(q: { type?: string; search?: string; status?: string; page?: number; per_page?: number }) {
    return this.request<{ items: PostSummary[]; total: number; pages: number }>('GET', '/posts', undefined, q);
  }
  getPost(id: number) {
    return this.request<PostContent>('GET', `/posts/${id}`);
  }
  writePost(id: number, content: string, expectedChecksum: string, reason: string) {
    return this.request<WriteResult>('PUT', `/posts/${id}`, { content, expected_checksum: expectedChecksum, reason });
  }
  createPost(body: { title: string; type: string; status: string; content: string }) {
    return this.request<WriteResult>('POST', '/posts', body);
  }
  listSnapshots(postId: number) {
    return this.request<Snapshot[]>('GET', '/snapshots', undefined, { post_id: postId });
  }
  previewSnapshot(id: number) {
    return this.request<Record<string, unknown>>('GET', `/snapshots/${id}/preview`);
  }
  restoreSnapshot(id: number, expectedChecksum?: string) {
    return this.request<WriteResult>('POST', `/snapshots/${id}/restore`, { expected_checksum: expectedChecksum });
  }
  design() {
    return this.request<{ colors: unknown; variables: unknown; presets: unknown }>('GET', '/design');
  }
  /** Divi's module catalog, fetched once per server run; null if the plugin predates /schema. */
  catalog(): Promise<Catalog | null> {
    this.catalogPromise ??= this.request<Catalog>('GET', '/schema').catch(() => null);
    return this.catalogPromise;
  }
  seoGet(id: number) {
    return this.request<SeoState>('GET', `/posts/${id}/seo`);
  }
  seoSet(id: number, fields: Partial<Record<SeoField, string | boolean>>, reason: string) {
    return this.request<SeoState>('PUT', `/posts/${id}/seo`, { fields, reason });
  }
  render(id: number) {
    return this.request<{ id: number; bytes: number; html: string }>('GET', `/posts/${id}/render`);
  }
  duplicate(id: number, body: { title?: string; status?: string }) {
    return this.request<WriteResult & { source_id: number }>('POST', `/posts/${id}/duplicate`, body);
  }
  themeBuilder() {
    return this.request<{ available: boolean; templates: unknown[] }>('GET', '/theme-builder');
  }
  saveTemplate(body: Record<string, unknown>) {
    return this.request<Record<string, unknown>>('POST', '/theme-builder/templates', body);
  }
  designSet(body: { colors?: Record<string, unknown>; variables?: Record<string, unknown>; reason?: string }) {
    return this.request<{ snapshot_id: number; colors: unknown; variables: unknown }>('PUT', '/design', body);
  }
  presets(module?: string) {
    return this.request<Record<string, Record<string, { id: string; name: string; sets: string[]; isDefault: boolean }[]>>>('GET', '/presets', undefined, { module });
  }
  presetsUsed(id: number) {
    return this.request<Record<string, unknown>>('GET', `/posts/${id}/presets`);
  }
  presetsImport(presets: Record<string, unknown>, reason: string) {
    return this.request<{ snapshot_id: number; preset_id_mappings: { module?: Record<string, string>; group?: Record<string, string> } }>('POST', '/presets/import', { presets, reason });
  }
  presetsUpdate(body: { kind: string; name: string; id: string; attrs?: Record<string, unknown>; label?: string; make_default?: boolean; reason?: string }) {
    return this.request<{ snapshot_id: number; preset: unknown }>('POST', '/presets/update', body);
  }
  library(q: { type?: string; scope?: string; search?: string }) {
    return this.request<LibraryItem[]>('GET', '/library', undefined, q);
  }
  librarySave(body: { name: string; content: string; layout_type: string; scope: string; width: string; module?: string; categories?: string[] }) {
    return this.request<WriteResult & { item: LibraryItem }>('POST', '/library', body);
  }
  fields() {
    return this.request<Record<string, unknown>>('GET', '/fields');
  }
  fieldsExport(keys: string[]) {
    return this.request<{ items: Record<string, unknown>[]; unknown: string[] }>('GET', '/fields/export', undefined, keys.length ? { keys: keys.join(',') } : undefined);
  }
  fieldsImport(items: unknown[], dryRun: boolean, reason?: string) {
    return this.request<Record<string, unknown>>('POST', '/fields/import', { items, dry_run: dryRun, reason });
  }
  fieldValues(id: number) {
    return this.request<{ id: number; fields: Record<string, unknown>[]; checksum: string }>('GET', `/posts/${id}/fields`);
  }
  fieldsSet(id: number, values: Record<string, unknown>, expectedChecksum: string, reason?: string) {
    return this.request<Record<string, unknown>>('PUT', `/posts/${id}/fields`, { values, expected_checksum: expectedChecksum, reason });
  }
  flushCache(postId?: number) {
    return this.request<{ flushed: string }>('POST', '/cache/flush', postId ? { post_id: postId } : {});
  }
}
