// SMTP bağdaştırıcısı: yalnız STARTTLS (veya 465'te doğrudan TLS), sertifika doğrulaması açık,
// zaman aşımları tanımlı; parola, bağlantı ve belirteç hiçbir hata iletisine veya günlüğe girmez.
// Gerçek e-posta gönderilmez: yalnız 127.0.0.1'deki sahte sunucu kullanılır.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { DisabledMailer, FileOutboxMailer, MailDeliveryError, SmtpMailer, mailerFromEnv, type Mail } from '../src/mail.ts';
import { SMTP_USER, startFakeSmtp, startSilentServer, testPki, type FakeSmtp, type TestPki } from './helpers/smtp.ts';

const PASSWORD = 'smtp-test-password-7f3a91';
const TOKEN = 'TOKEN_abcdefghijklmnopqrstuvwxyz012345';
const LINK = `http://web.accrora.test/en/reset-password#token=${TOKEN}`;
const mail: Mail = {
  to: 'someone@example.test',
  subject: 'Reset your password',
  text: `Open ${LINK}`,
  html: `<p><a href="${LINK}">${LINK}</a></p>`,
};

let pki: TestPki;
let smtp: FakeSmtp;

before(async () => {
  pki = await testPki({ ip: '127.0.0.1' });
  smtp = await startFakeSmtp({ pki, password: PASSWORD });
});
after(async () => {
  await smtp?.close();
});

function mailer(overrides: Partial<ConstructorParameters<typeof SmtpMailer>[0]> = {}) {
  return new SmtpMailer({
    host: '127.0.0.1', port: smtp.port, user: SMTP_USER, password: PASSWORD, from: 'Accrora <no-reply@accrora.test>',
    ca: pki.ca, connectionTimeoutMs: 3000, greetingTimeoutMs: 3000, socketTimeoutMs: 3000,
    ...overrides,
  });
}

/** Hata nesnesinin dışarı sızabilecek her biçimi. */
function everyForm(error: unknown): string {
  const e = error as Error;
  return [String(e), e.message, e.stack ?? '', JSON.stringify(e), inspect(e, { depth: 5 })].join('\n');
}

function assertClean(text: string) {
  for (const secret of [PASSWORD, TOKEN, LINK, mail.to]) assert.ok(!text.includes(secret), `leaked: ${secret}`);
}

describe('SmtpMailer', () => {
  test('delivers over STARTTLS with certificate verification against the test CA only', async () => {
    const count = smtp.received.length;
    const m = mailer();
    await m.send(mail);
    m.close();
    assert.equal(smtp.received.length, count + 1);
    const got = smtp.received.at(-1)!;
    assert.equal(got.secure, true, 'message arrived over TLS');
    assert.deepEqual(got.to, [mail.to]);
    assert.equal(got.from, 'no-reply@accrora.test');
    assert.ok(smtp.auths.every((a) => a.secure), 'AUTH only after STARTTLS');
    assert.match(got.raw, /Content-Type: multipart\/alternative/i);
    assert.match(got.raw, /Content-Type: text\/plain/i);
    assert.match(got.raw, /Content-Type: text\/html/i);
  });

  test('refuses to send when the server does not offer STARTTLS, and never sends the password', async () => {
    const plain = await startFakeSmtp({ pki, password: PASSWORD, starttls: false });
    try {
      const m = mailer({ port: plain.port });
      const error = await m.send(mail).then(() => null, (e: unknown) => e);
      m.close();
      assert.ok(error instanceof MailDeliveryError, `expected MailDeliveryError, got ${String(error)}`);
      assert.equal(plain.received.length, 0);
      assert.equal(plain.auths.length, 0, 'no AUTH over plain text');
      assertClean(everyForm(error));
    } finally {
      await plain.close();
    }
  });

  test('refuses a certificate that is not signed by a trusted CA (verification stays on)', async () => {
    const count = smtp.received.length;
    const authCount = smtp.auths.length;
    // `ca` verilmedi: yalnız sistemin güvendiği kökler geçerli, test CA'sı değil.
    const m = new SmtpMailer({
      host: '127.0.0.1', port: smtp.port, user: SMTP_USER, password: PASSWORD, from: 'no-reply@accrora.test',
      connectionTimeoutMs: 3000, greetingTimeoutMs: 3000, socketTimeoutMs: 3000,
    });
    const error = await m.send(mail).then(() => null, (e: unknown) => e);
    m.close();
    assert.ok(error instanceof MailDeliveryError);
    assert.equal(smtp.received.length, count);
    assert.equal(smtp.auths.length, authCount, 'no AUTH to an untrusted server');
    assertClean(everyForm(error));
  });

  test('refuses a trusted certificate issued for another host name', async () => {
    const otherPki = await testPki({ dns: 'other.accrora.test' });
    const other = await startFakeSmtp({ pki: otherPki, password: PASSWORD });
    try {
      const m = mailer({ port: other.port, ca: otherPki.ca });
      const error = await m.send(mail).then(() => null, (e: unknown) => e);
      m.close();
      assert.ok(error instanceof MailDeliveryError);
      assert.equal(other.received.length, 0);
      assert.equal(other.auths.length, 0);
    } finally {
      await other.close();
    }
  });

  test('a wrong password fails without leaking the password, the link or the recipient', async () => {
    const m = mailer({ password: `${PASSWORD}-wrong` });
    const error = await m.send(mail).then(() => null, (e: unknown) => e);
    m.close();
    assert.ok(error instanceof MailDeliveryError);
    assert.equal((error as MailDeliveryError).code, 'EAUTH');
    const text = everyForm(error);
    assertClean(text);
    assert.ok(!text.includes(`${PASSWORD}-wrong`));
  });

  test('a server that never greets times out (greeting timeout)', async () => {
    const silent = await startSilentServer('no-greeting');
    try {
      const m = mailer({ port: silent.port, greetingTimeoutMs: 300, socketTimeoutMs: 5000 });
      const started = Date.now();
      const error = await m.send(mail).then(() => null, (e: unknown) => e);
      m.close();
      assert.ok(error instanceof MailDeliveryError);
      assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
    } finally {
      await silent.close();
    }
  });

  test('a server that stops answering after the greeting times out (socket timeout)', async () => {
    const silent = await startSilentServer('greeting-then-silence');
    try {
      const m = mailer({ port: silent.port, greetingTimeoutMs: 5000, socketTimeoutMs: 300 });
      const started = Date.now();
      const error = await m.send(mail).then(() => null, (e: unknown) => e);
      m.close();
      assert.ok(error instanceof MailDeliveryError);
      assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
    } finally {
      await silent.close();
    }
  });

  test('the transport settings are strict and the password is not observable', () => {
    const m = mailer();
    const s = m.settings;
    assert.equal(s.requireTLS, true);
    assert.equal(s.secure, false);
    assert.equal(s.rejectUnauthorized, true);
    assert.equal(s.minTlsVersion, 'TLSv1.2');
    assert.equal(s.connectionTimeoutMs, 3000);
    assert.equal(s.greetingTimeoutMs, 3000);
    assert.equal(s.socketTimeoutMs, 3000);
    for (const view of [JSON.stringify(m), inspect(m, { depth: 10, showHidden: true }), JSON.stringify(s)]) {
      assert.ok(!view.includes(PASSWORD), 'password visible');
    }
    m.close();
    const implicit = mailer({ port: 465 });
    assert.equal(implicit.settings.secure, true, 'port 465 uses TLS from the start');
    implicit.close();
    const defaults = new SmtpMailer({ host: 'mail.example.test', port: 587, user: 'u', password: 'p', from: 'a@b.test' });
    assert.ok(defaults.settings.connectionTimeoutMs > 0 && defaults.settings.connectionTimeoutMs <= 15_000);
    assert.ok(defaults.settings.greetingTimeoutMs > 0 && defaults.settings.greetingTimeoutMs <= 15_000);
    assert.ok(defaults.settings.socketTimeoutMs > 0 && defaults.settings.socketTimeoutMs <= 60_000);
    defaults.close();
  });

  test('header injection and malformed recipients are refused before anything is sent', async () => {
    const count = smtp.received.length;
    const m = mailer();
    const bad: Mail[] = [
      { ...mail, subject: 'Hi\r\nBcc: victim@example.test' },
      { ...mail, subject: 'Hi\nBcc: victim@example.test' },
      { ...mail, subject: 'Hi\u2028Bcc: victim@example.test' },
      { ...mail, to: 'a@example.test\r\nBcc: victim@example.test' },
      { ...mail, to: 'a@example.test, victim@example.test' },
      { ...mail, to: 'Victim <victim@example.test>' },
      { ...mail, to: `${'a'.repeat(250)}@example.test` },
      { ...mail, to: 'аdmin@example.test' }, // Kiril "а"
    ];
    for (const b of bad) {
      const error = await m.send(b).then(() => null, (e: unknown) => e);
      assert.ok(error instanceof MailDeliveryError, `accepted: ${JSON.stringify(b.to)} / ${JSON.stringify(b.subject)}`);
      assert.equal((error as MailDeliveryError).code, 'invalid_message');
    }
    m.close();
    assert.equal(smtp.received.length, count);
  });

  test('the from address must be a single safe address', () => {
    for (const from of ['a@b.test\r\nBcc: x@y.test', 'a@b.test, c@d.test', 'nobody', '"Evil\r\n" <a@b.test>']) {
      assert.throws(() => new SmtpMailer({ host: 'h.test', port: 587, user: 'u', password: 'p', from }), /MAIL_FROM/);
    }
  });
});

describe('mailer from the environment', () => {
  const log = () => {};
  const full = { SMTP_HOST: 'mail.example.test', SMTP_PORT: '587', SMTP_USER: 'u@example.test', SMTP_PASSWORD: 'env-secret-93ab', MAIL_FROM: 'Accrora <no-reply@example.test>' };

  test('no SMTP settings outside production: sending is disabled', () => {
    assert.ok(mailerFromEnv({ NODE_ENV: 'test' }, log) instanceof DisabledMailer);
    assert.ok(mailerFromEnv({}, log) instanceof DisabledMailer, 'NODE_ENV unset');
  });

  test('no SMTP settings in production: refuses to start unless disabling is explicit', () => {
    assert.throws(() => mailerFromEnv({ NODE_ENV: 'production' }, log), /SMTP/);
    assert.ok(mailerFromEnv({ NODE_ENV: 'production', ACCRORA_MAIL_DISABLED: '1' }, log) instanceof DisabledMailer);
  });

  test('partial SMTP settings refuse to start and name only the missing variables', () => {
    const { SMTP_USER: _u, MAIL_FROM: _f, ...partial } = full;
    void _u; void _f;
    const error = (() => { try { mailerFromEnv({ NODE_ENV: 'test', ...partial }, log); return null; } catch (e) { return e as Error; } })();
    assert.ok(error, 'must throw');
    assert.match(error.message, /SMTP_USER/);
    assert.match(error.message, /MAIL_FROM/);
    assert.ok(!error.message.includes(full.SMTP_PASSWORD), 'password value in message');
    assert.ok(!error.message.includes(full.SMTP_HOST), 'values are not echoed');
  });

  test('invalid values refuse to start without echoing them', () => {
    for (const bad of [{ SMTP_PORT: '0' }, { SMTP_PORT: '99999' }, { SMTP_PORT: '25x' }, { MAIL_FROM: 'a@b.test\r\nBcc: c@d.test' }, { SMTP_HOST: 'mail host' }]) {
      const error = (() => { try { mailerFromEnv({ NODE_ENV: 'test', ...full, ...bad }, log); return null; } catch (e) { return e as Error; } })();
      assert.ok(error, `accepted ${JSON.stringify(bad)}`);
      assert.ok(!error.message.includes(full.SMTP_PASSWORD));
    }
  });

  test('a complete configuration gives an SMTP mailer, also in production', () => {
    const m = mailerFromEnv({ NODE_ENV: 'production', ...full }, log);
    assert.ok(m instanceof SmtpMailer);
    (m as SmtpMailer).close();
  });

  test('the file outbox stays refused in production and cannot be combined with SMTP', () => {
    assert.throws(() => mailerFromEnv({ NODE_ENV: 'production', ACCRORA_TEST_MAILBOX: '1', ACCRORA_MAIL_OUTBOX_DIR: '/tmp/x' }, log), /not allowed/);
    assert.throws(() => mailerFromEnv({ NODE_ENV: 'test', ACCRORA_TEST_MAILBOX: '1', ACCRORA_MAIL_OUTBOX_DIR: '/tmp/x', ...full }, log), /both/);
    assert.ok(mailerFromEnv({ NODE_ENV: 'test', ACCRORA_TEST_MAILBOX: '1', ACCRORA_MAIL_OUTBOX_DIR: '/tmp/x' }, log) instanceof FileOutboxMailer);
  });
});
