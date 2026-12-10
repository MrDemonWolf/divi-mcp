// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, test } from 'bun:test';
import { planHash, seoHints } from '../src/tools/seo';

describe('seoHints', () => {
  test('flags long titles, odd description lengths, noindex and relative canonicals', () => {
    const hints = seoHints({ title: 'x'.repeat(70), description: 'too short', noindex: true, canonical: '/page' }, {});
    expect(hints.join(' | ')).toMatch(/70 chars.*60/);
    expect(hints.join(' | ')).toMatch(/description is 9 chars/);
    expect(hints.join(' | ')).toMatch(/noindex/);
    expect(hints.join(' | ')).toMatch(/canonical/);
  });

  test('good values produce no hints', () => {
    expect(seoHints({ title: 'PixelPaw: cozy games on Twitch', description: 'Cozy indie games, speedrun attempts and a very nice chat. Schedule, highlights and Discord.' }, {})).toEqual([]);
  });

  test('identical title and description is flagged using current values', () => {
    expect(seoHints({ description: 'Same' }, { title: 'Same' })).toContain('title and description are identical');
  });
});

describe('planHash', () => {
  const rows = [
    { id: 2, current: { title: 'A', description: 'd' }, fields: { title: 'B' } },
    { id: 1, current: { title: 'X' }, fields: { description: 'New', title: 'Y' } },
  ];

  test('does not depend on item or field order', () => {
    const shuffled = [
      { id: 1, current: { title: 'X' }, fields: { title: 'Y', description: 'New' } },
      { id: 2, current: { description: 'd', title: 'A' }, fields: { title: 'B' } },
    ];
    expect(planHash(shuffled)).toBe(planHash(rows));
  });

  test('changes when a touched field changed since the plan', () => {
    expect(planHash([{ ...rows[0]!, current: { title: 'edited elsewhere' } }, rows[1]!])).not.toBe(planHash(rows));
  });

  test('ignores changes to fields the plan does not touch', () => {
    expect(planHash([{ ...rows[0]!, current: { title: 'A', description: 'other' } }, rows[1]!])).toBe(planHash(rows));
  });
});
