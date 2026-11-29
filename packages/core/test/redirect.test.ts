// Tek yönlendirme kuralı (DECISIONS K52): API'nin her yönlendirme alanı ve web'in site içi "next" yolları bunu kullanır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeRedirectPath } from '../src/redirect.ts';
import { BAD_REDIRECTS, GOOD_REDIRECTS, ORIGIN } from './redirect-vectors.ts';

test('every attack vector is refused', () => {
  for (const v of BAD_REDIRECTS) assert.equal(safeRedirectPath(v, ORIGIN), null, JSON.stringify(v));
});

test('same-origin paths under /tr/ or /en/ are accepted and returned relative', () => {
  for (const [v, out] of GOOD_REDIRECTS) assert.equal(safeRedirectPath(v, ORIGIN), out, v);
});

test('non-strings and overlong values are refused', () => {
  for (const v of [undefined, null, 1, {}, ['/en/x'], `/en/${'a'.repeat(2100)}`]) assert.equal(safeRedirectPath(v, ORIGIN), null);
});

test('a result never resolves to another origin or a path starting with //', () => {
  for (const v of [...BAD_REDIRECTS, ...GOOD_REDIRECTS.map(([g]) => g)]) {
    const r = safeRedirectPath(v, ORIGIN);
    if (r === null) continue;
    const u = new URL(r, ORIGIN);
    assert.equal(u.origin, ORIGIN);
    assert.ok(!u.pathname.startsWith('//'));
    assert.ok(/^\/(tr|en)\//.test(u.pathname));
  }
});
