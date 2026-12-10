// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { getLLMText, source } from '@/lib/source';

export const revalidate = false;

/** Every docs page as one markdown file. */
export async function GET() {
  const pages = await Promise.all(source.getPages().map(getLLMText));
  return new Response(pages.join('\n\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
