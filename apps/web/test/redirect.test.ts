// Web'in site içi "next" yolları (giriş formu safeNext, Google düğmesi, kayıt formu) API ile aynı tek kuralı kullanır
// (DECISIONS K52, @accrora/core safeRedirectPath). Savunma derinliği: tarayıcı tarafında bugün açık yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BAD_REDIRECTS, GOOD_REDIRECTS } from '../../../packages/core/test/redirect-vectors.ts';

test('safeNext falls back to the locale default for every attack vector and keeps valid paths', async () => {
  const { safeNext } = await import('../lib/redirect.ts');
  for (const v of BAD_REDIRECTS) {
    for (const locale of ['tr', 'en'] as const) assert.equal(safeNext(v, locale), `/${locale}/organizations`, JSON.stringify(v));
  }
  for (const v of ['/en/..//evil.example', '/en/%2e%2e//evil.example', '/en/%252e%252e//evil.example']) assert.equal(safeNext(v, 'en'), '/en/organizations', v);
  assert.equal(safeNext(null, 'en'), '/en/organizations');
  assert.equal(safeNext(undefined, 'tr'), '/tr/organizations');
  for (const [v, out] of GOOD_REDIRECTS) {
    if (!v.startsWith('/')) continue; // web yalnız göreli yol alır
    const locale = out.startsWith('/en/') ? 'en' : 'tr';
    assert.equal(safeNext(v, locale), out, v);
    const other = locale === 'en' ? 'tr' : 'en';
    assert.equal(safeNext(v, other), `/${other}/organizations`, `${v} in ${other}`);
  }
});

test('the sign-in form, the Google button and the sign-up form use the shared rule, not their own', async () => {
  for (const f of ['sign-in-form.tsx', 'google-button.tsx', 'sign-up-form.tsx']) {
    const src = await readFile(new URL(`../components/${f}`, import.meta.url), 'utf8');
    assert.match(src, /from '\.\.\/lib\/redirect\.ts'/, f);
    assert.doesNotMatch(src, /function (safeNext|sitePath)\b/, f);
    assert.doesNotMatch(src, /startsWith\(`\/\$\{locale\}\/`\)/, `${f}: no hand-written prefix check`);
  }
  const lib = await readFile(new URL('../lib/redirect.ts', import.meta.url), 'utf8');
  assert.match(lib, /safeRedirectPath/);
});
