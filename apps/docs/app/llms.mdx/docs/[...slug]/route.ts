// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { getLLMText, source } from '@/lib/source';
import { notFound } from 'next/navigation';

export const revalidate = false;

/**
 * One docs page as markdown, written to a static `.md` file at build time
 * (`/llms.mdx/docs/tools.md`). The "Copy Markdown" button fetches it.
 */
export async function GET(_request: Request, { params }: RouteContext<'/llms.mdx/docs/[...slug]'>) {
  const { slug } = await params;
  const last = slug.at(-1);
  if (!last?.endsWith('.md')) notFound();
  const page = source.getPage([...slug.slice(0, -1), last.slice(0, -'.md'.length)]);
  if (!page) notFound();
  return new Response(await getLLMText(page), { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
}

export function generateStaticParams() {
  return source
    .generateParams()
    .filter((p) => p.slug.length > 0)
    .map(({ slug }) => ({ slug: [...slug.slice(0, -1), `${slug.at(-1)}.md`] }));
}
