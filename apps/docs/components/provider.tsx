'use client';
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import SearchDialog from '@/components/search';
import { RootProvider } from 'fumadocs-ui/provider/next';
import type { ReactNode } from 'react';

/** Root provider with the static search dialog. */
export function Provider({ children }: { children: ReactNode }) {
  return <RootProvider search={{ SearchDialog }} theme={{ defaultTheme: 'dark' }}>{children}</RootProvider>;
}
