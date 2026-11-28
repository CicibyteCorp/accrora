// E-posta içerikleri (doğrulama, davet, parola sıfırlama; TR ve EN): kullanıcının yazdığı metin
// (organizasyon adı, görünen ad) başlık enjeksiyonuna (CR/LF), bağlantı sahteciliğine (adın içindeki
// adresin tıklanabilir görünmesi) veya HTML enjeksiyonuna yol açamaz. Her iletide düz metin ve kaçışlı HTML bölümü vardır.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeMail } from '../src/mail.ts';
import { invitationMail, neutralizeUserText, resetMail, verificationMail } from '../src/mail-content.ts';

const URL_ = 'http://web.accrora.test/en/invitations/accept?token=AbC_123-xyz';

/** E-posta istemcilerinin kendiliğinden bağlantıya çevirebileceği her şey. */
const LINKISH = /(?:[a-z][a-z0-9+.-]*:\/\/|\bwww\.|mailto:|[\p{L}\p{N}_-]+\.[\p{L}\p{N}_-]{2,}|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+)/giu;

/** HTML bölümündeki her etiket yalnız şablonun kendi etiketlerinden olabilir; kullanıcı metni etiket üretemez. */
function assertOnlyTemplateTags(html: string) {
  const tags = [...html.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g)];
  for (const [whole, name, attrs] of tags) {
    assert.ok(['html', 'head', 'meta', 'title', 'body', 'p', 'br', 'a'].includes(name!.toLowerCase()), `unexpected tag ${whole}`);
    if (name!.toLowerCase() !== 'a' && name!.toLowerCase() !== 'meta' && name!.toLowerCase() !== 'html') assert.equal(attrs!.trim(), '', whole);
  }
  assert.ok(!/<(?![a-zA-Z/!])/.test(html.replace(/<!doctype html>/i, '')), 'raw < in html');
}

function linksIn(text: string, ours: string): string[] {
  return [...text.split(ours).join(' ').matchAll(LINKISH)].map((m) => m[0]);
}

const hostile = [
  'Acme\r\nBcc: victim@example.test',
  'Acme\nX-Injected: yes',
  'Acme\u2028Bcc: victim@example.test',
  'Pay now at https://evil.example/login',
  'Visit www.evil.example today',
  'evil.example',
  'Support: help@evil.example',
  'evil\u3002example\u3002com',
  'evil\uff0eexample\uff0ecom',
  '\uff48\uff54\uff54\uff50\uff53\uff1a\uff0f\uff0fevil\uff0eexample',
  '<script>alert(1)</script><a href="https://evil.example">click</a>',
  '\u202eelpmaxe.live\u202c',
  'Zero\u200bwidth\u200d.evil\u2060.com',
  'javascript:alert(1)',
  '"><img src=x onerror=alert(1)>',
];

describe('user-supplied text in emails', () => {
  test('neutralized text has no line breaks, controls, bidi or zero-width characters', () => {
    for (const value of hostile) {
      const out = neutralizeUserText(value);
      assert.ok(!/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u.test(out), JSON.stringify(out));
    }
  });

  test('neutralized text cannot become a link', () => {
    for (const value of hostile) {
      const out = neutralizeUserText(value);
      assert.deepEqual([...out.matchAll(LINKISH)].map((m) => m[0]), [], `${JSON.stringify(value)} → ${JSON.stringify(out)}`);
    }
  });

  test('ordinary names stay readable', () => {
    assert.equal(neutralizeUserText('Acme Ltd.'), 'Acme Ltd.');
    assert.equal(neutralizeUserText('  Çiçek   Gıda  A.Ş. '), 'Çiçek Gıda A.Ş.');
    assert.equal(neutralizeUserText('Ayşe Yılmaz'), 'Ayşe Yılmaz');
    assert.equal(neutralizeUserText('x'.repeat(500)).length <= 201, true);
  });

  for (const locale of ['tr', 'en'] as const) {
    test(`invitation (${locale}): no header injection, no spoofed links, escaped HTML`, () => {
      for (const org of hostile) {
        for (const inviter of hostile) {
          const mail = invitationMail(locale, { to: 'invitee@example.test', inviter, org, role: 'member', url: URL_ });
          assertSafeMail(mail);
          assert.ok(!/[\r\n]/.test(mail.subject));
          assert.deepEqual(linksIn(mail.text, URL_), [], `text: ${mail.text}`);
          assert.ok(mail.html, 'html part');
          assert.deepEqual(linksIn(mail.html.replace(/<[^>]+>/g, ' '), URL_.replace(/&/g, '&amp;')), [], `html: ${mail.html}`);
          assertOnlyTemplateTags(mail.html);
          const anchors = [...mail.html.matchAll(/<a\b[^>]*href="([^"]*)"/g)].map((m) => m[1]);
          assert.deepEqual(anchors, [URL_], 'the only link is ours');
          assert.ok(mail.text.includes(URL_));
        }
      }
    });

    test(`verification and reset (${locale}): display name is neutralized, both parts present`, () => {
      for (const name of hostile) {
        for (const mail of [
          verificationMail(locale, { to: 'u@example.test', name, url: URL_ }),
          resetMail(locale, { to: 'u@example.test', name, url: URL_ }),
        ]) {
          assertSafeMail(mail);
          assert.deepEqual(linksIn(mail.text, URL_), []);
          assert.ok(mail.html);
          assertOnlyTemplateTags(mail.html);
          assert.deepEqual([...mail.html.matchAll(/<a\b[^>]*href="([^"]*)"/g)].map((m) => m[1]), [URL_]);
          assert.match(mail.html, new RegExp(`<html lang="${locale}"`));
        }
      }
    });
  }

  test('subjects are localized', () => {
    const tr = resetMail('tr', { to: 'u@example.test', name: 'U', url: URL_ });
    const en = resetMail('en', { to: 'u@example.test', name: 'U', url: URL_ });
    assert.notEqual(tr.subject, en.subject);
    assert.match(en.text, /30 minutes/);
    assert.match(tr.text, /30 dakika/);
  });
});
