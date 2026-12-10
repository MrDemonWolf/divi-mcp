// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { source } from '@/lib/source';
import { createFromSource } from 'fumadocs-core/search/server';

// Static export: the index is built once at build time.
export const revalidate = false;

export const { staticGET: GET } = createFromSource(source, {
  // The client index is English, so the server must match.
  language: 'english',
});
