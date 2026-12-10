// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Where wp_media may read bytes from. A page's text can try to talk an agent
 * into fetching something it should not, so both paths are narrow:
 * - URLs: https only, every redirect hop re-checked, no private or loopback
 *   addresses, media content types only, size capped while streaming.
 * - Local files: media extensions only, inside an approved folder only.
 */
import { lookup } from 'node:dns/promises';
import { readFile, realpath } from 'node:fs/promises';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { basename, delimiter, extname, join, sep } from 'node:path';

export const MAX_BYTES = 64 * 1024 * 1024;

/** SVG is left out on purpose: it can carry script, and WordPress refuses it by default. */
export const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg',
};
const ALLOWED_TYPES = new Set(Object.values(MIME));

export interface MediaBytes {
  bytes: ArrayBuffer;
  name: string;
  type: string;
}

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]!);
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith('ff');
}

async function assertPublicHost(url: URL): Promise<void> {
  if (url.protocol !== 'https:') throw new Error('Media URLs must use https');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) {
    throw new Error(`Refusing to download from ${url.hostname}: it points at a private or local address`);
  }
}

async function readCapped(res: Response): Promise<ArrayBuffer> {
  if (!res.body) return new ArrayBuffer(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error('File is larger than 64 MB');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out.buffer;
}

export async function fetchMedia(source: string, fetcher: typeof fetch = fetch): Promise<MediaBytes> {
  let url = new URL(source);
  for (let hop = 0; hop <= 5; hop++) {
    await assertPublicHost(url);
    const res = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(60_000) });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) throw new Error(`Download failed (HTTP ${res.status} without a Location)`);
      url = new URL(next, url);
      continue;
    }
    if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('File is larger than 64 MB');
    const name = basename(url.pathname) || 'upload';
    const sent = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const type = ALLOWED_TYPES.has(sent) ? sent : MIME[extname(name).toLowerCase()];
    if (!type || (sent && sent !== 'application/octet-stream' && !ALLOWED_TYPES.has(sent))) {
      throw new Error(`Only media can be uploaded (got ${sent || 'no content type'}). Allowed: ${[...ALLOWED_TYPES].join(', ')}`);
    }
    return { bytes: await readCapped(res), name, type };
  }
  throw new Error('Too many redirects');
}

/** Folders local uploads may come from: $DIVI_MCP_UPLOAD_DIRS, else Pictures, Downloads, Desktop, Movies, Music. */
export function uploadDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const fromEnv = env.DIVI_MCP_UPLOAD_DIRS?.split(delimiter).map((d) => d.trim()).filter(Boolean);
  if (fromEnv?.length) return fromEnv;
  const home = homedir();
  return ['Pictures', 'Downloads', 'Desktop', 'Movies', 'Music'].map((d) => join(home, d));
}

export async function readLocalMedia(path: string, dirs: string[] = uploadDirs()): Promise<MediaBytes> {
  const real = await realpath(path);
  const name = basename(real);
  const type = MIME[extname(real).toLowerCase()];
  if (!type || name.startsWith('.') || real.split(sep).some((p) => p.startsWith('.') && p.length > 1)) {
    throw new Error(`Only media files can be uploaded from disk (${Object.keys(MIME).join(', ')}), and not from hidden folders`);
  }
  const roots = await Promise.all(dirs.map((d) => realpath(d).catch(() => null)));
  if (!roots.some((r) => r && (real === r || real.startsWith(r.endsWith(sep) ? r : r + sep)))) {
    throw new Error(`Local uploads must come from an approved folder: ${dirs.join(', ')}. Set DIVI_MCP_UPLOAD_DIRS to change the list.`);
  }
  const buf = await readFile(real);
  if (buf.byteLength > MAX_BYTES) throw new Error('File is larger than 64 MB');
  return { bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, name, type };
}
