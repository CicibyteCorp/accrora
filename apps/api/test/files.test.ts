import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectFileType, safeDisplayName, contentDisposition } from '../src/files.ts';

test('file types are detected from content, not from the name', () => {
  assert.equal(detectFileType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])), 'image/png');
  assert.equal(detectFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), 'image/jpeg');
  assert.equal(detectFileType(Buffer.from('%PDF-1.7\n')), 'application/pdf');
  assert.equal(detectFileType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])), 'image/webp');
  assert.equal(detectFileType(Buffer.from('RIFF\0\0\0\0WAVEfmt ')), null);
  assert.equal(detectFileType(Buffer.from('<svg/>')), null);
  assert.equal(detectFileType(Buffer.from('MZ')), null);
  assert.equal(detectFileType(Buffer.alloc(0)), null);
  assert.equal(detectFileType(Buffer.from([0x89, 0x50])), null);
});

test('display names lose path parts, control and bidi characters, and get the detected extension', () => {
  assert.equal(safeDisplayName('../../etc/passwd.png', 'image/png'), 'passwd.png');
  assert.equal(safeDisplayName('C:\\Users\\x\\fiş.PDF', 'application/pdf'), 'fiş.pdf');
  assert.equal(safeDisplayName('a\u0000b\u202Ec.exe', 'image/jpeg'), 'abc.exe.jpg');
  assert.equal(safeDisplayName('', 'image/png'), 'receipt.png');
  assert.equal(safeDisplayName('...', 'image/png'), 'receipt.png');
  assert.equal(safeDisplayName('x'.repeat(500), 'image/png').length, 200);
});

test('content disposition is always attachment and RFC 5987 encoded', () => {
  assert.equal(contentDisposition('Fiş "1".png'), `attachment; filename="Fi_ _1_.png"; filename*=UTF-8''Fi%C5%9F%20%221%22.png`);
});
