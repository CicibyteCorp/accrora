import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileOutboxMailer } from '../src/mail.ts';

test('the file outbox refuses to run in production', () => {
  assert.throws(() => new FileOutboxMailer('/tmp/x', 'production'), /not allowed in production/);
});

test('the file outbox writes private files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'accrora-outbox-'));
  try {
    const box = new FileOutboxMailer(join(dir, 'box'), 'test');
    await box.send({ to: 'a@b.test', subject: 's', text: 't' });
    const files = await readdir(join(dir, 'box'));
    assert.equal(files.length, 1);
    assert.equal((await stat(join(dir, 'box'))).mode & 0o777, 0o700);
    assert.equal((await stat(join(dir, 'box', files[0]!))).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'box', files[0]!), 'utf8')), { to: 'a@b.test', subject: 's', text: 't' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
