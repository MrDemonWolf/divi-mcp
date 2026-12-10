// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Base path the site is served under ("/mcp-for-divi" on GitHub Pages, "" locally). Mirrors next.config.mjs. */
export const basePath = (() => {
  const env = process.env.NEXT_PUBLIC_BASE_PATH;
  if (!env || env === '/') return '';
  let path = env;
  try {
    path = new URL(env).pathname;
  } catch {
    // not a URL; treat as a path
  }
  if (!path || path === '/') return '';
  const p = path.startsWith('/') ? path : `/${path}`;
  return p.endsWith('/') ? p.slice(0, -1) : p;
})();

export const siteOrigin = 'https://mrdemonwolf.github.io';
export const siteUrl = `${siteOrigin}${basePath}`;
export const repoUrl = 'https://github.com/MrDemonWolf/mcp-for-divi';
export const releasesUrl = `${repoUrl}/releases`;

/** A public asset path with the base path in front (for plain <img> and <link> tags). */
export function assetPath(path: string): string {
  return `${basePath}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Absolute URL for a site path, with the base path. */
export function absoluteUrl(path: string): string {
  return `${siteUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Absolute URL of a docs page, with the trailing slash the static export uses. */
export function docsPageUrl(path: string): string {
  const url = absoluteUrl(path);
  return url.endsWith('/') ? url : `${url}/`;
}
