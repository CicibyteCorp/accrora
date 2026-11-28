// Şema (src/db/schema.ts) ile depodaki SQL migrasyonları birbirinden kopamaz:
// şemada yapılan her değişiklik gözden geçirilmiş bir migrasyon dosyası gerektirir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const apiDir = fileURLToPath(new URL('..', import.meta.url));

test('the Drizzle schema has no changes missing from the SQL migrations', async () => {
  // drizzle-kit çıktı yolunu göreli bekler; geçici kopya apps/api altında açılır ve silinir.
  const rel = `.drift-${randomBytes(4).toString('hex')}`;
  const out = join(apiDir, rel);
  try {
    await cp(join(apiDir, 'drizzle'), out, { recursive: true });
    const before = (await readdir(out)).sort();
    const { stdout, stderr } = await run(
      join(apiDir, 'node_modules/.bin/drizzle-kit'),
      ['generate', '--dialect', 'postgresql', '--schema', './src/db/schema.ts', '--out', `./${rel}`],
      { cwd: apiDir, env: { ...process.env, NO_COLOR: '1' } },
    );
    assert.match(`${stdout}\n${stderr}`, /No schema changes/);
    assert.deepEqual((await readdir(out)).sort(), before);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test('migration files are numbered without gaps and listed in the journal', async () => {
  const files = (await readdir(join(apiDir, 'drizzle'))).filter((f) => f.endsWith('.sql')).sort();
  const { default: journal } = await import(join(apiDir, 'drizzle/meta/_journal.json'), { with: { type: 'json' } });
  const tags = (journal as { entries: { idx: number; tag: string }[] }).entries.map((e) => `${e.tag}.sql`);
  assert.deepEqual(files, tags);
  files.forEach((f, i) => assert.ok(f.startsWith(String(i).padStart(4, '0')), f));
});
