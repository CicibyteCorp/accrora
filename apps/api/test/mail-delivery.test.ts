// E-posta gönderim sınırları (alıcı, gönderen kullanıcı, organizasyon, genel), gönderim hatasında
// tutarlılık ve yeniden gönderme yolları, günlükte sır olmaması. Gerçek e-posta gönderilmez.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CreatedInvitation, Invitation } from '@accrora/api-client/contract';
import { SmtpMailer } from '../src/mail.ts';
import { defaultMailLimits } from '../src/mail-service.ts';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import {
  createOrganization, createTestApp, lastMailTo, mailsTo, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp, tokenFrom, verifyEmail, type TestApp,
} from './helpers/app.ts';
import { SMTP_USER, startFakeSmtp, testPki, type FakeSmtp } from './helpers/smtp.ts';

let db: TestDatabase;
let t: TestApp;

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
});

after(async () => {
  await t?.close();
  await db?.close();
});

const invite = (s: Session, org: string, email: string, role = 'member') => s.post(`/v1/organizations/${org}/invitations`, { email, role });
const resend = (s: Session, org: string, id: string) => s.post(`/v1/organizations/${org}/invitations/${id}/resend`);

async function deliveries(where = 'true', params: unknown[] = []) {
  return (await db.owner.query(`select * from mail_delivery where ${where} order by created_at`, params)).rows;
}

describe('default limits', () => {
  test('are conservative', () => {
    const l = defaultMailLimits;
    assert.ok(l.recipientPerHour <= 5 && l.recipientPerDay <= 10, 'recipient');
    assert.ok(l.invitationRecipientPerHour <= 5 && l.invitationRecipientPerDay <= 10, 'invitation recipient');
    assert.ok(l.senderPerHour <= 20 && l.senderPerDay <= 50, 'sender');
    assert.ok(l.organizationPerHour <= 20 && l.organizationPerDay <= 50, 'organization');
    assert.ok(l.globalPerHour <= 200 && l.globalPerDay <= 1000, 'global');
  });

  test('the delivery log keeps no address or content, and the application role cannot read or change it', async () => {
    await signUp(t, 'log@limits.test');
    const rows = await deliveries();
    assert.ok(rows.length >= 1);
    for (const r of rows) {
      assert.match(r.recipient_hash, /^[0-9a-f]{64}$/);
      assert.ok(!JSON.stringify(r).includes('@'), 'no address in the log');
    }
    for (const sql of ['select * from mail_delivery', `update mail_delivery set status = 'sent'`, 'delete from mail_delivery',
      `insert into mail_delivery (kind, recipient_hash, status) values ('verification', repeat('a', 64), 'sent')`]) {
      await assert.rejects(db.app.query(sql), /permission denied/, sql);
    }
  });
});

describe('per-recipient limit', () => {
  test('password reset mails to one address stop at the hourly limit; the response never changes', async () => {
    await signUp(t, 'flood@limits.test'); // 1: doğrulama
    const responses: Awaited<ReturnType<Session['post']>>[] = [];
    for (let i = 0; i < 6; i++) {
      responses.push((await new Session(t, nextIp()).post('/auth/request-password-reset', { email: 'flood@limits.test', redirectTo: '/en/reset-password' })));
    }
    assert.ok(responses.every((r) => r.statusCode === 200 && r.body === responses[0]!.body));
    assert.equal((await mailsTo(t, 'flood@limits.test')).length, defaultMailLimits.recipientPerHour);
  });

  test('invitation spam to one person across organizations stops at the recipient limit', async () => {
    const spammer = await signUp(t, 'spammer@limits.test');
    const codes: number[] = [];
    for (let i = 0; i < defaultMailLimits.invitationRecipientPerHour + 2; i++) {
      const org = await createOrganization(spammer, `Spam ${i}`);
      codes.push((await invite(spammer, org, 'target@limits.test')).statusCode);
    }
    assert.deepEqual(codes.slice(0, defaultMailLimits.invitationRecipientPerHour), Array(defaultMailLimits.invitationRecipientPerHour).fill(201));
    assert.ok(codes.slice(defaultMailLimits.invitationRecipientPerHour).every((c) => c === 429), codes.join(','));
    assert.equal((await mailsTo(t, 'target@limits.test')).length, defaultMailLimits.invitationRecipientPerHour);
    const pending = await db.owner.query(`select count(*)::int as n from invitation where email = 'target@limits.test'`);
    assert.equal(pending.rows[0].n, defaultMailLimits.invitationRecipientPerHour, 'a refused invitation is not created');
  });

  test('invitations from other organizations do not use up the person\'s own reset and verification quota', async () => {
    const victim = 'quota-victim@limits.test';
    await signUp(t, victim); // 1 doğrulama (kimlik kovası)
    const attacker = await signUp(t, 'quota-attacker@limits.test');
    const codes: number[] = [];
    for (let i = 0; i < defaultMailLimits.invitationRecipientPerHour + 2; i++) {
      const org = await createOrganization(attacker, `Quota ${i}`);
      const r = await invite(attacker, org, victim);
      codes.push(r.statusCode);
      if (r.statusCode === 201) codes.push((await resend(attacker, org, r.json().id)).statusCode);
    }
    assert.ok(codes.includes(429), 'the invitation bucket filled up');
    const invitations = (await mailsTo(t, victim)).filter((m) => m.text.includes('invitations/accept')).length;
    assert.equal(invitations, defaultMailLimits.invitationRecipientPerHour, 'invitations to one person are capped across organizations');
    // Kişinin kendi sıfırlama e-postası hâlâ gider.
    const r = await new Session(t, nextIp()).post('/auth/request-password-reset', { email: victim, redirectTo: '/en/reset-password' });
    assert.equal(r.statusCode, 200);
    assert.equal((await mailsTo(t, victim)).filter((m) => m.text.includes('reset-password#token=')).length, 1);
  });
});

describe('per-sender and per-organization limits', () => {
  test('one user cannot send more invitations than the sender limit', async () => {
    const owner = await signUp(t, 'bulk@limits.test');
    const org = await createOrganization(owner, 'Bulk Co');
    const codes: number[] = [];
    for (let i = 0; i < defaultMailLimits.senderPerHour + 1; i++) codes.push((await invite(owner, org, `bulk-${i}@limits.test`)).statusCode);
    assert.equal(codes.filter((c) => c === 201).length, defaultMailLimits.senderPerHour);
    const last = await invite(owner, org, 'bulk-last@limits.test');
    assert.equal(last.statusCode, 429);
    assert.equal(last.json().error.code, 'mail_rate_limited');
  });

  test('several admins of one organization share the organization limit', async () => {
    const small = await createTestApp(db, { mailLimits: { organizationPerHour: 3, senderPerHour: 100 } });
    try {
      const a = await signUp(small, 'admin-a@limits.test');
      const org = await createOrganization(a, 'Shared Co');
      assert.equal((await invite(a, org, 'admin-b@limits.test', 'admin')).statusCode, 201);
      const b = await signUp(small, 'admin-b@limits.test');
      const inviteMail = (await mailsTo(small, 'admin-b@limits.test')).find((m) => m.text.includes('invitations/accept'));
      assert.ok(inviteMail);
      const token = tokenFrom(inviteMail);
      assert.equal((await b.post('/v1/invitations/accept', { token })).statusCode, 200);
      assert.equal((await invite(a, org, 'shared-1@limits.test')).statusCode, 201);
      assert.equal((await invite(b, org, 'shared-2@limits.test')).statusCode, 201);
      assert.equal((await invite(b, org, 'shared-3@limits.test')).statusCode, 429, 'organization limit reached across admins');
      assert.equal((await invite(a, org, 'shared-4@limits.test')).statusCode, 429);
    } finally {
      await small.close();
    }
  });

  test('anonymous sign-ups cannot use up the password reset capacity (each kind has its own pool)', async () => {
    // Genel havuz veritabanı geneli sayıldığı için bu test kendi boş veritabanını kullanır.
    const own = await createTestDatabase();
    const pool = await createTestApp(own, { mailLimits: { globalPerHour: 6 } });
    try {
      const owner = await signUp(pool, 'pool-user@limits.test');
      const org = await createOrganization(owner, 'Pool Co');
      for (let i = 0; i < 8; i++) {
        await new Session(pool, nextIp()).post('/auth/sign-up/email', { email: `pool-anon-${i}@limits.test`, password: PASSWORD, name: 'A' });
      }
      for (let i = 0; i < 7; i++) await invite(owner, org, `pool-invitee-${i}@limits.test`);
      await pool.mailIdle();
      const verificationSent = pool.mailer.sent.filter((m) => m.text.includes('verify-email')).length;
      assert.ok(verificationSent <= 6, `verification pool ${verificationSent}`);
      const r = await new Session(pool, nextIp()).post('/auth/request-password-reset', { email: 'pool-user@limits.test', redirectTo: '/en/reset-password' });
      assert.equal(r.statusCode, 200);
      assert.equal((await mailsTo(pool, 'pool-user@limits.test')).filter((m) => m.text.includes('reset-password#token=')).length, 1,
        'the reset mail still goes out');
    } finally {
      await pool.close();
      await own.close();
    }
  });

  test('the global limit caps everything', async () => {
    const tiny = await createTestApp(db, { mailLimits: { globalPerHour: 0 } });
    try {
      const s = new Session(tiny, nextIp());
      assert.equal((await s.post('/auth/sign-up/email', { email: 'global@limits.test', password: PASSWORD, name: 'G' })).statusCode, 200);
      assert.equal((await mailsTo(tiny, 'global@limits.test')).length, 0);
    } finally {
      await tiny.close();
    }
  });
});

describe('concurrent requests over two real connections', () => {
  async function listen(app: TestApp) {
    await app.app.listen({ port: 0, host: '127.0.0.1' });
    return (app.app.server.address() as AddressInfo).port;
  }
  /** Her istek kendi TCP bağlantısında (agent: false). */
  function post(port: number, path: string, cookie: string, body: unknown): Promise<{ status: number; body: string }> {
    const data = JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = httpRequest({
        host: '127.0.0.1', port, path, method: 'POST', agent: false,
        headers: { origin: PUBLIC_WEB_URL, cookie, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) },
      }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => { text += c; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
      });
      req.on('error', reject);
      req.end(data);
    });
  }

  test('two simultaneous invitations against a limit of one: exactly one is sent', async () => {
    const one = await createTestApp(db, { mailLimits: { senderPerHour: 1 } });
    try {
      const owner = await signUp(one, 'race-owner@limits.test');
      const org = await createOrganization(owner, 'Race Co');
      const port = await listen(one);
      const results = await Promise.all([
        post(port, `/v1/organizations/${org}/invitations`, owner.cookie, { email: 'race-1@limits.test', role: 'member' }),
        post(port, `/v1/organizations/${org}/invitations`, owner.cookie, { email: 'race-2@limits.test', role: 'member' }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [201, 429], JSON.stringify(results));
      const rows = await db.owner.query(`select count(*)::int as n from invitation where tenant_id = $1`, [org]);
      assert.equal(rows.rows[0].n, 1);
      await one.mailIdle();
      assert.equal(one.mailer.sent.filter((m) => /^race-\d@/.test(m.to)).length, 1);
    } finally {
      await one.close();
    }
  });

  test('two simultaneous reset requests for one address against a recipient limit of two (one used by sign-up)', async () => {
    const two = await createTestApp(db, { mailLimits: { recipientPerHour: 2 } });
    try {
      await signUp(two, 'race-reset@limits.test');
      const port = await listen(two);
      const results = await Promise.all([0, 1, 2].map(() =>
        post(port, '/auth/request-password-reset', '', { email: 'race-reset@limits.test', redirectTo: '/en/reset-password' })));
      assert.ok(results.every((r) => r.status === 200 || r.status === 429), JSON.stringify(results));
      assert.equal((await mailsTo(two, 'race-reset@limits.test')).length, 2, 'verification + one reset');
    } finally {
      await two.close();
    }
  });
});

describe('when sending fails', () => {
  test('sign-up stays consistent and the user can ask for a new verification email', async () => {
    t.mailer.fail = true;
    const s = new Session(t, nextIp());
    let r;
    try {
      r = await s.post('/auth/sign-up/email', { email: 'down@limits.test', password: PASSWORD, name: 'Down' });
      await t.mailIdle();
    } finally {
      t.mailer.fail = false;
    }
    assert.equal(r.statusCode, 200);
    const user = await db.owner.query(`select email_verified from auth_user where email = 'down@limits.test'`);
    assert.equal(user.rows[0].email_verified, false);
    assert.equal((await mailsTo(t, 'down@limits.test')).length, 0);
    const failed = await db.owner.query(`select status, error_code from mail_delivery where kind = 'verification' and status = 'failed'`);
    assert.ok(failed.rows.some((x) => x.error_code === 'ECONNECTION'));
    assert.equal((await s.post('/auth/sign-in/email', { email: 'down@limits.test', password: PASSWORD })).statusCode, 403);

    const again = await new Session(t, nextIp()).post('/auth/send-verification-email', { email: 'down@limits.test', callbackURL: '/en/sign-in?verified=1' });
    assert.equal(again.statusCode, 200);
    const mail = await lastMailTo(t, 'down@limits.test');
    assert.equal((await verifyEmail(s, mail)).statusCode, 200);
    assert.equal((await s.post('/auth/sign-in/email', { email: 'down@limits.test', password: PASSWORD })).statusCode, 200);
  });

  test('resending the verification email is limited per recipient and answers the same', async () => {
    const s = new Session(t, nextIp());
    await s.post('/auth/sign-up/email', { email: 'resend@limits.test', password: PASSWORD, name: 'R' });
    const bodies = new Set<string>();
    for (let i = 0; i < defaultMailLimits.recipientPerHour + 2; i++) {
      const r = await new Session(t, nextIp()).post('/auth/send-verification-email', { email: 'resend@limits.test', callbackURL: '/en/sign-in?verified=1' });
      assert.equal(r.statusCode, 200);
      bodies.add(r.body);
    }
    assert.equal(bodies.size, 1);
    assert.equal((await mailsTo(t, 'resend@limits.test')).length, defaultMailLimits.recipientPerHour);
  });

  test('an invitation whose email failed is kept, flagged, and can be resent; the new link replaces the old', async () => {
    const owner = await signUp(t, 'inviter@limits.test');
    const org = await createOrganization(owner, 'Flaky Co');
    t.mailer.fail = true;
    let created;
    try {
      created = await invite(owner, org, 'invitee@limits.test');
    } finally {
      t.mailer.fail = false;
    }
    assert.equal(created.statusCode, 201, created.body);
    const view = CreatedInvitation.parse(created.json());
    assert.equal(view.emailSent, false);
    assert.equal(view.status, 'pending');
    assert.ok(!/token|http/.test(created.body), 'no link or token in the response');
    assert.equal((await mailsTo(t, 'invitee@limits.test')).length, 0);

    const again = await resend(owner, org, view.id);
    assert.equal(again.statusCode, 201, again.body);
    const resent = CreatedInvitation.parse(again.json());
    assert.equal(resent.emailSent, true);
    assert.notEqual(resent.id, view.id);
    const list = Invitation.array().parse((await owner.get(`/v1/organizations/${org}/invitations`)).json());
    assert.deepEqual(list.filter((i) => i.status === 'pending').map((i) => i.id), [resent.id]);
    assert.equal(list.find((i) => i.id === view.id)?.status, 'revoked');

    const invitee = await signUp(t, 'invitee@limits.test');
    const inviteMail = (await mailsTo(t, 'invitee@limits.test')).find((m) => m.text.includes('invitations/accept'));
    assert.ok(inviteMail, 'the resent invitation arrived');
    const token = tokenFrom(inviteMail);
    assert.equal((await invitee.post('/v1/invitations/accept', { token })).statusCode, 200);
    const audit = await db.owner.query(`select action from audit_log where tenant_id = $1 and action = 'invitation.resent'`, [org]);
    assert.equal(audit.rows.length, 1);
    assert.equal((await resend(owner, org, resent.id)).statusCode, 409, 'an accepted invitation cannot be resent');
  });

  test('two simultaneous resends of one invitation: one wins, the other gets 409, no 5xx', async () => {
    const owner = await signUp(t, 'double@limits.test');
    const org = await createOrganization(owner, 'Double Co');
    const view = CreatedInvitation.parse((await invite(owner, org, 'double-invitee@limits.test')).json());
    const [a, b] = await Promise.all([resend(owner, org, view.id), resend(owner, org, view.id)]);
    assert.deepEqual([a.statusCode, b.statusCode].sort(), [201, 409], `${a.body} / ${b.body}`);
    const pending = Invitation.array().parse((await owner.get(`/v1/organizations/${org}/invitations`)).json()).filter((i) => i.status === 'pending');
    assert.equal(pending.length, 1);
  });

  test('resend is limited, needs the right role and stays inside the organization', async () => {
    const limited = await createTestApp(db, { mailLimits: { senderPerHour: 2 } });
    try {
      const owner = await signUp(limited, 'resender@limits.test');
      const org = await createOrganization(owner, 'Resend Co');
      const view = CreatedInvitation.parse((await invite(owner, org, 'r1@limits.test', 'viewer')).json());
      const second = await resend(owner, org, view.id);
      assert.equal(second.statusCode, 201);
      const third = await resend(owner, org, CreatedInvitation.parse(second.json()).id);
      assert.equal(third.statusCode, 429);
      assert.equal(third.json().error.code, 'mail_rate_limited');
      const pending = Invitation.array().parse((await owner.get(`/v1/organizations/${org}/invitations`)).json()).filter((i) => i.status === 'pending');
      assert.equal(pending.length, 1, 'a refused resend leaves the current invitation pending');

      const stranger = await signUp(limited, 'stranger@limits.test');
      assert.equal((await resend(stranger, org, pending[0]!.id)).statusCode, 404);
      const strangerOrg = await createOrganization(stranger, 'Other Co');
      assert.equal((await resend(stranger, strangerOrg, pending[0]!.id)).statusCode, 404);
      await owner.request({ method: 'DELETE', url: `/v1/organizations/${org}/invitations/${pending[0]!.id}` });
      assert.equal((await resend(owner, org, pending[0]!.id)).statusCode, 409, 'a revoked invitation cannot be resent');
    } finally {
      await limited.close();
    }
  });
});

describe('logs and responses never carry secrets', () => {
  let pki: Awaited<ReturnType<typeof testPki>>;
  let smtp: FakeSmtp;
  const SMTP_PASSWORD = 'smtp-app-password-c41d';

  before(async () => {
    pki = await testPki({ ip: '127.0.0.1' });
    smtp = await startFakeSmtp({ pki, password: SMTP_PASSWORD });
  });
  after(async () => {
    await smtp?.close();
  });

  function smtpApp(password: string) {
    const mailer = new SmtpMailer({
      host: '127.0.0.1', port: smtp.port, user: SMTP_USER, password, from: 'Accrora <no-reply@accrora.test>', ca: pki.ca,
      connectionTimeoutMs: 3000, greetingTimeoutMs: 3000, socketTimeoutMs: 3000,
    });
    return createTestApp(db, { mailer, captureLogs: true });
  }

  test('with a working SMTP server: mails arrive over TLS, logs hold no link, token or address', async () => {
    const app = await smtpApp(SMTP_PASSWORD);
    try {
      const s = new Session(app, nextIp());
      assert.equal((await s.post('/auth/sign-up/email', { email: 'smtp-ok@limits.test', password: PASSWORD, name: 'S' })).statusCode, 200);
      await app.mailIdle();
      const got = smtp.received.filter((m) => m.to.includes('smtp-ok@limits.test'));
      assert.equal(got.length, 1);
      assert.equal(got[0]!.secure, true);
      // Gövde quoted-printable kodlanır: yumuşak satır sonları ve =XX kaçışları çözülür.
      const decoded = got[0]!.raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
      const token = /verify-email#token=([A-Za-z0-9._-]+)/.exec(decoded)?.[1];
      assert.ok(token, 'verification token in the mail');
      const logs = app.logs.join('\n');
      assert.ok(app.logs.length > 0, 'logs captured');
      for (const secret of [SMTP_PASSWORD, token!, 'smtp-ok@limits.test', 'verify-email#token']) assert.ok(!logs.includes(secret), `leaked ${secret}`);
    } finally {
      await app.close();
    }
  });

  test('with a failing SMTP server: flows stay usable, logs and responses hold no password, link, token or address', async () => {
    const app = await smtpApp(`${SMTP_PASSWORD}-wrong`);
    try {
      const owner = await signUp(t, 'smtp-owner@limits.test');
      const org = await createOrganization(owner, 'SMTP Co');
      const viaFailing = new Session(app, nextIp());
      viaFailing.cookie = owner.cookie;
      const s = new Session(app, nextIp());
      const signUpResponse = await s.post('/auth/sign-up/email', { email: 'smtp-fail@limits.test', password: PASSWORD, name: 'F' });
      const reset = await new Session(app, nextIp()).post('/auth/request-password-reset', { email: 'smtp-owner@limits.test', redirectTo: '/en/reset-password' });
      const inv = await invite(viaFailing, org, 'smtp-invitee@limits.test');
      await app.mailIdle();
      assert.equal(signUpResponse.statusCode, 200);
      assert.equal(reset.statusCode, 200);
      assert.equal(inv.statusCode, 201);
      assert.equal(inv.json().emailSent, false);
      const logs = app.logs.join('\n');
      assert.match(logs, /mail delivery failed/);
      assert.match(logs, /EAUTH/);
      const reset1 = await db.owner.query(`select identifier from auth_verification where identifier like 'reset-password:%'`);
      const secrets = [SMTP_PASSWORD, 'reset-password#token', 'invitations/accept?token', 'verify-email#token',
        ...reset1.rows.map((r) => String(r.identifier).slice('reset-password:'.length))];
      for (const secret of [...secrets, 'smtp-fail@limits.test', 'smtp-owner@limits.test', 'smtp-invitee@limits.test']) {
        assert.ok(!logs.includes(secret), `log leaked ${secret}`);
      }
      // Yanıtlarda sır yok (kayıt yanıtı kullanıcının kendi adresini taşır; o bir sızıntı değildir).
      for (const secret of secrets) {
        for (const body of [signUpResponse.body, reset.body, inv.body]) assert.ok(!body.includes(secret), `response leaked ${secret}`);
      }
      assert.ok(!reset.body.includes('smtp-owner@limits.test') && !inv.body.includes('token'));
    } finally {
      await app.close();
    }
  });
});
