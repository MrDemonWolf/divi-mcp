// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchMedia, isPrivateAddress, readLocalMedia } from '../src/media-source';

describe('isPrivateAddress', () => {
  test('flags local and private ranges', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
  });
  test('allows public addresses', () => {
    for (const ip of ['1.1.1.1', '140.82.112.3', '2606:4700:4700::1111']) expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('fetchMedia', () => {
  const png = new Uint8Array([137, 80, 78, 71]);
  test('refuses a redirect to a private address', async () => {
    const fake = (async () => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/secret.png' } })) as unknown as typeof fetch;
    await expect(fetchMedia('https://1.1.1.1/a.png', fake)).rejects.toThrow(/private or local/);
  });
  test('refuses an http redirect', async () => {
    const fake = (async () => new Response(null, { status: 301, headers: { location: 'http://1.1.1.1/a.png' } })) as unknown as typeof fetch;
    await expect(fetchMedia('https://1.1.1.1/a.png', fake)).rejects.toThrow(/https/);
  });
  test('refuses non-media content types', async () => {
    const fake = (async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
    await expect(fetchMedia('https://1.1.1.1/a.png', fake)).rejects.toThrow(/Only media/);
  });
  test('refuses svg', async () => {
    const fake = (async () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } })) as unknown as typeof fetch;
    await expect(fetchMedia('https://1.1.1.1/a.svg', fake)).rejects.toThrow(/Only media/);
  });
  test('downloads an image after a public redirect', async () => {
    let n = 0;
    const fake = (async () =>
      n++ === 0
        ? new Response(null, { status: 302, headers: { location: '/b.png' } })
        : new Response(png, { headers: { 'content-type': 'image/png' } })) as unknown as typeof fetch;
    const got = await fetchMedia('https://1.1.1.1/a.png', fake);
    expect(got.name).toBe('b.png');
    expect(got.type).toBe('image/png');
    expect(got.bytes.byteLength).toBe(4);
  });
});

describe('readLocalMedia', () => {
  const root = mkdtempSync(join(tmpdir(), 'dmcp-media-'));
  const ok = join(root, 'ok');
  const other = join(root, 'other');
  mkdirSync(ok);
  mkdirSync(other);
  writeFileSync(join(ok, 'a.png'), 'x');
  writeFileSync(join(other, 'b.png'), 'x');
  writeFileSync(join(ok, 'c.svg'), '<svg/>');

  test('reads media from an approved folder', async () => {
    expect((await readLocalMedia(join(ok, 'a.png'), [ok])).type).toBe('image/png');
  });
  test('refuses files outside the approved folders', async () => {
    await expect(readLocalMedia(join(other, 'b.png'), [ok])).rejects.toThrow(/approved folder/);
  });
  test('refuses svg', async () => {
    await expect(readLocalMedia(join(ok, 'c.svg'), [ok])).rejects.toThrow(/Only media/);
  });
});
