// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { llms } from 'fumadocs-core/source/llms';
import { source } from '@/lib/source';
import { absoluteUrl, docsPageUrl, repoUrl } from '@/lib/site';

export const revalidate = false;

/** llms.txt index (https://llmstxt.org): a summary plus every docs page as an absolute link. */
export async function GET() {
  const pages = (await llms(source).index())
    .split('\n')
    .slice(1)
    .join('\n')
    .trim()
    .replace(/\]\((\/docs[^)]*)\)/g, (_, path: string) => `](${docsPageUrl(path)})`);

  const body = `# MCP for Divi (divi-mcp)

> MCP for Divi (divi-mcp) is an MCP server plus a small WordPress plugin (MCP Bridge for Divi) that lets Claude, Codex, Gemini CLI or any MCP client read and edit Divi 5 pages as a tree. Every write is checksum-guarded, snapshotted, validated against Divi's own module catalog and read back. Source: ${repoUrl}

## Full text

- [llms-full.txt](${absoluteUrl('/llms-full.txt')}): every docs page as one markdown file.

## Docs

${pages}
`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
