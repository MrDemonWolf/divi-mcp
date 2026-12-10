// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { docs } from 'fumadocs-mdx:collections/server';
import { type InferPageType, loader } from 'fumadocs-core/source';
import { docsPageUrl } from './site';

export const source = loader({
  baseUrl: '/docs',
  source: docs.toFumadocsSource(),
});

/** One docs page as markdown: title, canonical URL, description, processed body. */
export async function getLLMText(page: InferPageType<typeof source>) {
  const processed = await page.data.getText('processed');
  const description = page.data.description ? `\n\n> ${page.data.description}` : '';
  return `# ${page.data.title}

URL: ${docsPageUrl(page.url)}${description}

${processed}`;
}
