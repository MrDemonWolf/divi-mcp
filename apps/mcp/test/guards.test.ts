// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, test } from 'bun:test';
import { parse, serialize } from '../src/blocks';
import { rewritePresets } from '../src/tools/transfer';
import { applyOps } from '../src/tree';
import { type Issue, newErrors } from '../src/validate';

const REF = '<!-- wp:divi/global-layout {"globalModule":"42"} /-->';
const PAGE = `<!-- wp:divi/placeholder -->${REF}<!-- /wp:divi/placeholder -->`;

describe('global Library links', () => {
  test('set_attrs on a link is refused', () => {
    expect(() => applyOps(parse(PAGE), [{ op: 'set_attrs', path: '0.0', patch: { globalModule: '7' } }])).toThrow(/global Divi Library item/);
  });
  test('insert into a link is refused', () => {
    expect(() => applyOps(parse(PAGE), [{ op: 'insert', parent: '0.0', markup: '<!-- wp:divi/text /-->' }])).toThrow(/global Divi Library item/);
  });
  test('removing a link (detaching) is allowed', () => {
    const doc = parse(PAGE);
    applyOps(doc, [{ op: 'remove', path: '0.0' }]);
    expect(serialize(doc)).not.toContain('global-layout');
  });
});

describe('rewritePresets', () => {
  test('rewrites only preset attrs', () => {
    const m = '<!-- wp:divi/text {"modulePreset":["abc"],"content":{"innerContent":{"desktop":{"value":"abc"}}}} /-->';
    const out = rewritePresets(m, { abc: 'xyz' });
    expect(out).toContain('"modulePreset":["xyz"]');
    expect(out).toContain('"value":"abc"');
  });
  test('leaves untouched blocks byte for byte', () => {
    const m = '<!-- wp:divi/text {"a":1,  "b":2} /-->';
    expect(rewritePresets(m, { abc: 'xyz' })).toBe(m);
  });
});

describe('newErrors', () => {
  const e = (path: string, message = 'bad'): Issue => ({ level: 'error', code: 'x', path, module: 'text', message });
  test('a moved error is not new', () => {
    expect(newErrors([e('0.1')], [e('0.2')])).toEqual([]);
  });
  test('a second error of the same kind is new', () => {
    expect(newErrors([e('0.1')], [e('0.1'), e('0.3')])).toEqual([e('0.3')]);
  });
  test('a different message is new', () => {
    expect(newErrors([e('0.1', 'a')], [e('0.1', 'b')])).toEqual([e('0.1', 'b')]);
  });
});
