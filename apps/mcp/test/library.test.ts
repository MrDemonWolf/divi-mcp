// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, test } from 'bun:test';
import { parse } from '../src/blocks';
import { layoutTypeOf, libraryBlocks, referenceMarkup, widthOf } from '../src/tools/library';
import { resolve } from '../src/tree';

const SECTION = '<!-- wp:divi/section {"builderVersion":"5.18.2"} --><!-- wp:divi/row --><!-- wp:divi/column --><!-- wp:divi/text {"content":{"innerContent":{"desktop":{"value":"<p>Hi</p>"}}}} /--><!-- /wp:divi/column --><!-- /wp:divi/row --><!-- /wp:divi/section -->';
const PAGE = `<!-- wp:divi/placeholder -->${SECTION}<!-- /wp:divi/placeholder -->`;

describe('library helpers', () => {
  test('layout type follows the block', () => {
    const doc = parse(PAGE);
    expect(layoutTypeOf(resolve(doc, '0'))).toBe('layout');
    expect(layoutTypeOf(resolve(doc, '0.0'))).toBe('section');
    expect(layoutTypeOf(resolve(doc, '0.0.0'))).toBe('row');
    expect(layoutTypeOf(resolve(doc, '0.0.0.0.0'))).toBe('module');
  });

  test('fullwidth sections and modules are flagged', () => {
    const fw = parse('<!-- wp:divi/section {"module":{"advanced":{"type":{"desktop":{"value":"fullwidth"}}}}} --><!-- /wp:divi/section -->')[0]!;
    expect(widthOf(fw)).toBe('fullwidth');
    expect(widthOf(parse('<!-- wp:divi/fullwidth-header /-->')[0]!)).toBe('fullwidth');
    expect(widthOf(parse(SECTION)[0]!)).toBe('regular');
  });

  test('library content loses its placeholder, byte for byte', () => {
    expect(libraryBlocks(PAGE)).toBe(SECTION);
    expect(libraryBlocks(SECTION)).toBe(SECTION);
  });

  test('reference block is what Divi expands', () => {
    const ref = parse(referenceMarkup(42))[0]!;
    expect(ref.name).toBe('divi/global-layout');
    expect(ref.attrs).toEqual({ globalModule: '42' });
    expect(ref.selfClosing).toBe(true);
  });
});
