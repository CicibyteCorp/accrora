// Web tarafının site içi "next" yolu API ile aynı tek kuralı kullanır (DECISIONS K52; packages/core/src/redirect.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BAD_REDIRECTS, GOOD_REDIRECTS } from '../../../packages/core/test/redirect-vectors.ts';

test('safeNext falls back to the locale default for every attack vector and keeps valid paths', async () => {
  const { safeNext } = await import('../lib/redirect.ts');
  for (const v of BAD_REDIRECTS) {
    for (const locale of ['tr', 'en'] as const) assert.equal(safeNext(v, locale), `/${locale}/organizations`, JSON.stringify(v));
  }
  assert.equal(safeNext(null, 'en'), '/en/organizations');
  for (const [v, out] of GOOD_REDIRECTS) {
    if (!v.startsWith('/')) continue; // web yalnız göreli yol alır
    const locale = out.startsWith('/en/') ? 'en' : 'tr';
    assert.equal(safeNext(v, locale), out, v);
    // Başka dilin yolu o dilde kabul edilmez.
    assert.equal(safeNext(v, locale === 'en' ? 'tr' : 'en'), `/${locale === 'en' ? 'tr' : 'en'}/organizations`, v);
  }
});

test('the sign-in form uses the shared rule, not its own', async () => {
  const src = await readFile(new URL('../components/sign-in-form.tsx', import.meta.url), 'utf8');
  assert.match(src, /from '\.\.\/lib\/redirect\.ts'/);
  assert.doesNotMatch(src, /function safeNext/);
  const lib = await readFile(new URL('../lib/redirect.ts', import.meta.url), 'utf8');
  assert.match(lib, /safeRedirectPath/);
});
