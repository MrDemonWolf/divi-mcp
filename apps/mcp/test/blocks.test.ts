// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, test } from 'bun:test';
import { BlockParseError, ensurePlaceholder, parse, serialize, serializeAttrs } from '../src/blocks';
import { applyOps, find, mergePatch, outline, resolve } from '../src/tree';

const text = (label: string, html: string) =>
  `<!-- wp:divi/text {"module":{"meta":{"adminLabel":{"desktop":{"value":"${label}"}}}},"content":{"innerContent":{"desktop":{"value":"${html}"}}},"empty":{}} /-->`;

const PAGE = `<!-- wp:divi/placeholder -->
<!-- wp:divi/section {"module":{"meta":{"adminLabel":{"desktop":{"value":"Hero"}}}}} -->
<!-- wp:divi/row -->
<!-- wp:divi/column {"list":[]} -->
${text('Heading', '\\u003ch1\\u003eHello wolf\\u003c/h1\\u003e')}
${text('Body', 'Some \\u0026 body')}
<!-- /wp:divi/column -->
<!-- /wp:divi/row -->
<!-- /wp:divi/section -->
<!-- /wp:divi/placeholder -->`;

describe('parse/serialize', () => {
  test('round-trips byte for byte', () => {
    expect(serialize(parse(PAGE))).toBe(PAGE);
  });

  test('keeps {} and [] distinct', () => {
    const doc = parse(PAGE);
    const col = resolve(doc, '0.0.0.0');
    expect(col.attrs.list).toEqual([]);
    const t = resolve(doc, '0.0.0.0.0');
    expect(t.attrs.empty).toEqual({});
    t.dirty = true;
    expect(serialize(doc)).toContain('"empty":{}');
    expect(serialize(doc)).toContain('"list":[]');
  });

  test('encodes attrs like WordPress core', () => {
    expect(serializeAttrs({ a: '<b>&"x"--' })).toBe('{"a":"\\u003cb\\u003e\\u0026\\u0022x\\u0022\\u002d\\u002d"}');
    // a string ending in a backslash must not be read as an escaped quote
    expect(serializeAttrs({ a: 'x\\' })).toBe('{"a":"x\\\\"}');
    expect(JSON.parse(serializeAttrs({ a: 'x\\', b: '"' }))).toEqual({ a: 'x\\', b: '"' });
  });

  test('rejects unbalanced markup', () => {
    expect(() => parse('<!-- wp:divi/row -->')).toThrow(BlockParseError);
    expect(() => parse('<!-- wp:divi/row --><!-- /wp:divi/column -->')).toThrow(BlockParseError);
  });

  test('plain HTML comments stay text and round-trip', () => {
    const doc = `<!-- just a note -->${PAGE}<!-- wp:not-a-block`;
    expect(serialize(parse(doc))).toBe(doc);
  });

  test('adversarial unclosed openers parse in linear time', () => {
    const doc = '<!-- wp:x {'.repeat(64_000) + ' -->'; // ~700 KB, one huge comment at the end
    const t = performance.now();
    try { parse(doc); } catch {}
    const many = '<!-- wp:x { -->'.repeat(64_000); // 64k separate bad comments
    try { parse(many); } catch {}
    expect(performance.now() - t).toBeLessThan(2000);
  });

  test('ensurePlaceholder wraps once', () => {
    const inner = text('A', 'a');
    const wrapped = ensurePlaceholder(inner);
    expect(wrapped.startsWith('<!-- wp:divi/placeholder -->')).toBe(true);
    expect(ensurePlaceholder(wrapped)).toBe(wrapped);
  });
});

describe('tree', () => {
  test('outline shows paths, labels and text', () => {
    const o = outline(parse(PAGE));
    expect(o).toContain('0.0 section [Hero]');
    expect(o).toContain('0.0.0.0.0 text [Heading] "Hello wolf"');
  });

  test('find by text and module', () => {
    const doc = parse(PAGE);
    expect(find(doc, { text: 'body' }).map((h) => h.path)).toEqual(['0.0.0.0.1']);
    expect(find(doc, { module: 'text' })).toHaveLength(2);
  });

  test('set_attrs merges and only rewrites that block', () => {
    const doc = parse(PAGE);
    applyOps(doc, [{ op: 'set_attrs', path: '0.0.0.0.1', patch: { module: { meta: { adminLabel: { desktop: { value: 'Copy' } } } }, empty: null } }]);
    const out = serialize(doc);
    expect(out).toContain('"value":"Copy"');
    expect(out).not.toContain('"Body"');
    // untouched sibling keeps its exact bytes
    expect(out).toContain(text('Heading', '\\u003ch1\\u003eHello wolf\\u003c/h1\\u003e'));
    expect(() => parse(out)).not.toThrow();
  });

  test('insert, move, remove keep markup valid', () => {
    const doc = parse(PAGE);
    applyOps(doc, [
      { op: 'insert', parent: '0.0.0.0', index: 0, markup: text('New', 'first') },
      { op: 'move', path: '0.0.0.0.2', parent: '0.0.0.0', index: 0 },
      { op: 'remove', path: '0.0.0.0.2' },
    ]);
    const out = serialize(doc);
    const reparsed = parse(out);
    expect(find(reparsed, { module: 'text' }).map((h) => h.label)).toEqual(['Body', 'New']);
  });

  test('insert into a self-closing block opens it', () => {
    const doc = parse(text('Solo', 'x'));
    applyOps(doc, [{ op: 'insert', parent: '0', markup: text('Child', 'y') }]);
    const out = serialize(doc);
    expect(out).toContain('<!-- /wp:divi/text -->');
    expect(parse(out)[0]!.inner).toHaveLength(1);
  });

  test('bad path errors name the op', () => {
    expect(() => applyOps(parse(PAGE), [{ op: 'remove', path: '0.9' }])).toThrow(/op #0 \(remove\).*0\.9/);
  });

  test('mergePatch', () => {
    expect(mergePatch({ a: { b: 1, c: 2 }, d: [1] }, { a: { c: null, e: 3 }, d: [2] })).toEqual({ a: { b: 1, e: 3 }, d: [2] });
  });
});

import { stripScripts } from '../src/tools/pages';
describe('stripScripts', () => {
  test('removes script and style blocks, keeps text', () => {
    expect(stripScripts('a<script>x</script>b<STYLE type="t">y</style>c').replace(/\s/g, '')).toBe('abc');
  });
  test('unclosed tags do not hang', () => {
    const t = performance.now();
    stripScripts('<script'.repeat(200_000));
    expect(performance.now() - t).toBeLessThan(500);
  });
});
