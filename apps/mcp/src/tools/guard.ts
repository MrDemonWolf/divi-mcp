// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import type { Block } from '../blocks.js';
import type { WpClient } from '../client.js';
import { formatIssues, type Issue, newErrors, validate } from '../validate.js';

export interface GuardResult {
  checked: boolean;
  new_errors: number;
  warnings: number;
  report?: string;
}

/**
 * Validate `after` against Divi's catalog. Throws when the change adds errors
 * that `before` did not have; otherwise returns a short summary for the reply.
 */
export async function guard(c: WpClient, before: Block[] | null, after: Block[]): Promise<GuardResult> {
  const catalog = await c.catalog();
  if (!catalog || !Object.keys(catalog.modules).length) return { checked: false, new_errors: 0, warnings: 0 };
  const prev: Issue[] = before ? validate(before, catalog) : [];
  const next = validate(after, catalog);
  const added = newErrors(prev, next);
  if (added.length) {
    throw new Error(
      `Refused: this change would break the Divi structure (nothing was saved).\n${formatIssues(added)}\n` +
        'Fix the markup (section → row → column → module; child modules inside their parent) and retry.',
    );
  }
  const prevWarn = new Set(prev.filter((i) => i.level === 'warning').map((i) => `${i.code}|${i.path}`));
  const warnings = next.filter((i) => i.level === 'warning' && !prevWarn.has(`${i.code}|${i.path}`));
  return { checked: true, new_errors: 0, warnings: warnings.length, ...(warnings.length ? { report: formatIssues(warnings, 10) } : {}) };
}
