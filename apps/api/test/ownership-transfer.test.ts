// Sahiplik devri (K171, K162 önerisinin uygulaması): yalnız mevcut sahip, aynı organizasyonun kabul edilmiş ve
// e-postası doğrulanmış bir üyesine, açık onay + yeniden kimlik doğrulamayla (parola, 2FA açıksa kod) devreder.
// Eski sahip "admin" olur. Tek sahip kuralı veritabanında: hiçbir anda 0 veya 2 sahip yok (eşzamanlı iki devir dahil).
// Denetim kaydı ve iki tarafa yalnız bağlantı içeren bilgi e-postası. Yerel (bearer) yol aynı kurallara tabi (K153).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { InjectOptions } from 'fastify';
import type pg from 'pg';
import { t as tr } from '@accrora/i18n';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import {
  createOrganization, createTestApp, lastMailTo, mailsTo, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp, tokenFrom, type TestApp,
} from './helpers/app.ts';
import { freshTotp } from './helpers/totp.ts';

let db: TestDatabase;
let t: TestApp;

before(async () => {
  db = await createTestDatabase();
  // Dosya ~60 hesap açar: genel e-posta havuzu (K50, 60/sa) test kurulumunu durdurmasın; devrin kendi kuralları değişmez.
  t = await createTestApp(db, { mailLimits: { globalPerHour: 100_000, globalPerDay: 100_000 } });
});

after(async () => {
  await t?.close();
  await db?.close();
});

const idOf = async (email: string) => (await db.owner.query(`select id from auth_user where email = $1`, [email])).rows[0].id as string;
const roleOf = async (org: string, user: string) =>
  (await db.owner.query(`select role from membership where tenant_id = $1 and user_id = $2`, [org, user])).rows[0]?.role as string | undefined;
const owners = async (org: string) =>
  (await db.owner.query(`select count(*)::int as n from membership where tenant_id = $1 and role = 'owner'`, [org])).rows[0].n as number;
const url = (org: string) => `/v1/organizations/${org}/ownership-transfer`;

/** Sahibin daveti + üyenin kabulü (gerçek API yolu). */
async function join(owner: Session, org: string, email: string, role: string): Promise<{ s: Session; id: string }> {
  const s = await signUp(t, email);
  const inv = await owner.post(`/v1/organizations/${org}/invitations`, { email, role });
  assert.equal(inv.statusCode, 201, inv.body);
  const accepted = await s.post('/v1/invitations/accept', { token: tokenFrom(await lastMailTo(t, email)) });
  assert.equal(accepted.statusCode, 200, accepted.body);
  return { s, id: await idOf(email) };
}

/** Sahip + admin + izleyici + üye ile bir organizasyon. */
async function team(label: string, locale = 'en') {
  const ownerEmail = `owner-${label}@own.test`;
  const owner = await signUp(t, ownerEmail);
  const r = await owner.post('/v1/organizations', { displayName: `Org ${label}`, baseCurrency: 'USD', locale, timezone: 'UTC' });
  assert.equal(r.statusCode, 201, r.body);
  const org = r.json().id as string;
  const admin = await join(owner, org, `admin-${label}@own.test`, 'admin');
  const viewer = await join(owner, org, `viewer-${label}@own.test`, 'viewer');
  const member = await join(owner, org, `member-${label}@own.test`, 'member');
  return { org, owner, ownerEmail, ownerId: await idOf(ownerEmail), admin, viewer, member };
}

async function enable2fa(s: Session): Promise<string> {
  const enable = await s.post('/auth/two-factor/enable', { password: PASSWORD });
  assert.equal(enable.statusCode, 200, enable.body);
  const secret = new URL(enable.json().totpURI).searchParams.get('secret')!;
  assert.equal((await s.post('/auth/two-factor/verify-totp', { code: await freshTotp(secret, -1) })).statusCode, 200);
  return secret;
}

describe('ownership transfer: happy path', () => {
  test('the owner transfers to a verified member; the old owner becomes admin; one owner remains', async () => {
    const x = await team('happy');
    const r = await x.owner.post(url(x.org), { targetUserId: x.member.id, password: PASSWORD, confirm: true });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(await roleOf(x.org, x.member.id), 'owner');
    assert.equal(await roleOf(x.org, x.ownerId), 'admin');
    assert.equal(await owners(x.org), 1);
    // Yeni sahip artık devredebilir, eski sahip (admin) devredemez.
    assert.equal((await x.owner.post(url(x.org), { targetUserId: x.viewer.id, password: PASSWORD, confirm: true })).statusCode, 403);
    const back = await x.member.s.post(url(x.org), { targetUserId: x.ownerId, password: PASSWORD, confirm: true });
    assert.equal(back.statusCode, 200, back.body);
    assert.equal(await roleOf(x.org, x.ownerId), 'owner');
    assert.equal(await roleOf(x.org, x.member.id), 'admin');
    assert.equal(await owners(x.org), 1);
  });

  test('writes one audit entry with from/to and sends a link-only notice to both parties', async () => {
    const x = await team('audit', 'tr');
    const before = { old: (await mailsTo(t, x.ownerEmail)).length, next: (await mailsTo(t, 'admin-audit@own.test')).length };
    const r = await x.owner.post(url(x.org), { targetUserId: x.admin.id, password: PASSWORD, confirm: true });
    assert.equal(r.statusCode, 200, r.body);
    const rows = (await db.owner.query(
      `select actor_user_id, target_type, target_id, metadata from audit_log where tenant_id = $1 and action = 'organization.ownership_transferred'`, [x.org])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actor_user_id, x.ownerId);
    assert.equal(rows[0].target_id, x.admin.id);
    assert.deepEqual(rows[0].metadata, { from: x.ownerId, to: x.admin.id, previousRole: 'admin' });
    // Parola/kod denetim kaydına yazılmaz.
    assert.doesNotMatch(JSON.stringify(rows[0]), new RegExp(PASSWORD));
    const oldMails = await mailsTo(t, x.ownerEmail);
    const newMails = await mailsTo(t, 'admin-audit@own.test');
    assert.equal(oldMails.length, before.old + 1);
    assert.equal(newMails.length, before.next + 1);
    for (const m of [oldMails.at(-1)!, newMails.at(-1)!]) {
      assert.equal(m.subject, tr('tr', 'mail.ownership.subject'));
      const links = m.text.match(/https?:\/\/\S+/g) ?? [];
      assert.deepEqual(links, [`${PUBLIC_WEB_URL}/tr/organizations/${x.org}/team`]);
      // Yalnız bağlantı: organizasyon adı ve kişi adresleri iletide yok.
      assert.doesNotMatch(m.text, /Org audit/);
      assert.doesNotMatch(m.text, /@own\.test/);
    }
  });

  test('a direct role change can no longer grant or take ownership', async () => {
    const x = await team('patch');
    const grant = await x.owner.patch(`/v1/organizations/${x.org}/members/${x.member.id}`, { role: 'owner' });
    assert.equal(grant.statusCode, 409, grant.body);
    assert.equal(grant.json().error.code, 'ownership_transfer_required');
    assert.equal(await owners(x.org), 1);
    assert.equal(await roleOf(x.org, x.member.id), 'member');
  });
});

describe('ownership transfer: who may transfer', () => {
  test('admin, viewer and member are refused (403) and nothing changes', async () => {
    const x = await team('roles');
    for (const who of [x.admin, x.viewer, x.member]) {
      const r = await who.s.post(url(x.org), { targetUserId: who.id, password: PASSWORD, confirm: true });
      assert.equal(r.statusCode, 403, r.body);
    }
    assert.equal(await roleOf(x.org, x.ownerId), 'owner');
    assert.equal(await owners(x.org), 1);
  });

  test('a platform admin who is not the owner is refused', async () => {
    const x = await team('platform');
    const t2 = await createTestApp(db, { platformAdminIds: [x.admin.id] });
    try {
      const s = new Session(t2, nextIp());
      assert.equal((await s.post('/auth/sign-in/email', { email: 'admin-platform@own.test', password: PASSWORD })).statusCode, 200);
      const r = await s.post(url(x.org), { targetUserId: x.admin.id, password: PASSWORD, confirm: true });
      assert.equal(r.statusCode, 403, r.body);
      assert.equal(await roleOf(x.org, x.ownerId), 'owner');
    } finally {
      await t2.close();
    }
  });

  test('a user outside the organization gets 404', async () => {
    const x = await team('outsider');
    const outsider = await signUp(t, 'outsider-x@own.test');
    const r = await outsider.post(url(x.org), { targetUserId: await idOf('outsider-x@own.test'), password: PASSWORD, confirm: true });
    assert.equal(r.statusCode, 404, r.body);
  });
});

describe('ownership transfer: target rules', () => {
  test('a member of another organization is not a valid target', async () => {
    const x = await team('cross-a');
    const y = await team('cross-b');
    const r = await x.owner.post(url(x.org), { targetUserId: y.member.id, password: PASSWORD, confirm: true });
    assert.equal(r.statusCode, 400, r.body);
    assert.equal(r.json().error.code, 'invalid_target');
    assert.equal(await roleOf(y.org, y.member.id), 'member');
    assert.equal(await owners(x.org), 1);
  });

  test('an invited (pending) user is not a valid target', async () => {
    const x = await team('pending');
    await signUp(t, 'pending-p@own.test');
    assert.equal((await x.owner.post(`/v1/organizations/${x.org}/invitations`, { email: 'pending-p@own.test', role: 'member' })).statusCode, 201);
    const r = await x.owner.post(url(x.org), { targetUserId: await idOf('pending-p@own.test'), password: PASSWORD, confirm: true });
    assert.equal(r.statusCode, 400, r.body);
    assert.equal(r.json().error.code, 'invalid_target');
  });

  test('a member whose email is not verified is refused', async () => {
    const x = await team('unverified');
    await db.owner.query(`update auth_user set email_verified = false where id = $1`, [x.member.id]);
    const r = await x.owner.post(url(x.org), { targetUserId: x.member.id, password: PASSWORD, confirm: true });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'target_not_verified');
    assert.equal(await roleOf(x.org, x.ownerId), 'owner');
  });

  test('the owner cannot target themselves; confirmation and a strict body are required', async () => {
    const x = await team('body');
    const self = await x.owner.post(url(x.org), { targetUserId: x.ownerId, password: PASSWORD, confirm: true });
    assert.equal(self.statusCode, 400, self.body);
    for (const body of [
      { targetUserId: x.member.id, password: PASSWORD },
      { targetUserId: x.member.id, password: PASSWORD, confirm: false },
      { targetUserId: x.member.id, password: PASSWORD, confirm: 'yes' },
      { targetUserId: x.member.id, password: PASSWORD, confirm: true, role: 'owner' },
      { targetUserId: x.member.id, confirm: true },
    ]) {
      assert.equal((await x.owner.post(url(x.org), body)).statusCode, 400, JSON.stringify(body));
    }
    assert.equal(await roleOf(x.org, x.ownerId), 'owner');
  });
});

describe('ownership transfer: re-authentication', () => {
  test('a wrong password is refused with 401 and changes nothing', async () => {
    const x = await team('wrongpw');
    const r = await x.owner.post(url(x.org), { targetUserId: x.member.id, password: 'not the password at all', confirm: true });
    assert.equal(r.statusCode, 401, r.body);
    assert.equal(r.json().error.code, 'INVALID_PASSWORD');
    assert.equal(await roleOf(x.org, x.ownerId), 'owner');
  });

  test('with 2FA on: a missing or wrong code is refused, the right code transfers', async () => {
    const x = await team('twofa');
    const secret = await enable2fa(x.owner);
    const missing = await x.owner.post(url(x.org), { targetUserId: x.member.id, password: PASSWORD, confirm: true });
    assert.equal(missing.statusCode, 401, missing.body);
    assert.equal(missing.json().error.code, 'two_factor_required');
    const wrong = await x.owner.post(url(x.org), { targetUserId: x.member.id, password: PASSWORD, code: '000000', confirm: true });
    assert.equal(wrong.statusCode, 401, wrong.body);
    assert.equal(wrong.json().error.code, 'INVALID_CODE');
    // Doğru kod + yanlış parola da reddedilir.
    const badPw = await x.owner.post(url(x.org), { targetUserId: x.member.id, password: 'wrong wrong wrong', code: await freshTotp(secret), confirm: true });
    assert.equal(badPw.statusCode, 401, badPw.body);
    assert.equal(await roleOf(x.org, x.ownerId), 'owner');
    const ok = await x.owner.post(url(x.org), { targetUserId: x.member.id, password: PASSWORD, code: await freshTotp(secret), confirm: true });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(await roleOf(x.org, x.member.id), 'owner');
  });

  test('a Google-only owner (no password) is blocked with a clear message', async () => {
    const x = await team('google');
    // Parola hesabını Google bağlantısına çevir: kullanıcının parolası yok (K91), oturumu sürer.
    await db.owner.query(
      `update auth_account set provider_id = 'google', account_id = 'google-sub-' || user_id, password = null
        where user_id = $1 and provider_id = 'credential'`, [x.ownerId]);
    const r = await x.owner.post(url(x.org), { targetUserId: x.member.id, password: 'anything at all here', confirm: true });
    assert.equal(r.statusCode, 403, r.body);
    assert.equal(r.json().error.code, 'password_required');
    assert.match(r.json().error.message, /password/i);
    assert.equal(await roleOf(x.org, x.ownerId), 'owner');
  });
});

describe('ownership transfer: origin and the native bearer path', () => {
  test('a foreign Origin is refused before anything runs (K45)', async () => {
    const x = await team('origin');
    for (const origin of ['https://evil.example', 'http://sub.web.accrora.test', 'null']) {
      const r = await x.owner.request({ method: 'POST', url: url(x.org), payload: { targetUserId: x.member.id, password: PASSWORD, confirm: true }, headers: { origin } });
      assert.equal(r.statusCode, 403, origin);
      assert.equal(r.json().error.code, 'origin_forbidden');
    }
    assert.equal(await roleOf(x.org, x.ownerId), 'owner');
  });

  test('the bearer path follows the same rules', async () => {
    const x = await team('native');
    const ip = nextIp();
    let token = '';
    const native = async (o: InjectOptions & { method: string; url: string }) => {
      const headers: Record<string, string> = { 'x-accrora-client': 'android', ...(token ? { authorization: `Bearer ${token}` } : {}) };
      const r = await t.app.inject({ ...o, headers, remoteAddress: ip });
      const h = r.headers['set-auth-token'];
      if (typeof h === 'string') token = h;
      return r;
    };
    assert.equal((await native({ method: 'POST', url: '/auth/sign-in/email', payload: { email: 'admin-native@own.test', password: PASSWORD } })).statusCode, 200);
    // Admin, bearer ile de devredemez.
    assert.equal((await native({ method: 'POST', url: url(x.org), payload: { targetUserId: x.admin.id, password: PASSWORD, confirm: true } })).statusCode, 403);
    token = '';
    assert.equal((await native({ method: 'POST', url: '/auth/sign-in/email', payload: { email: x.ownerEmail, password: PASSWORD } })).statusCode, 200);
    const wrong = await native({ method: 'POST', url: url(x.org), payload: { targetUserId: x.member.id, password: 'nope nope nope nope', confirm: true } });
    assert.equal(wrong.statusCode, 401, wrong.body);
    const ok = await native({ method: 'POST', url: url(x.org), payload: { targetUserId: x.member.id, password: PASSWORD, confirm: true } });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.match(String(ok.headers['cache-control']), /no-store/);
    assert.equal(await roleOf(x.org, x.member.id), 'owner');
    assert.equal(await owners(x.org), 1);
  });
});

// ----------------------------------------------------------------------- veritabanı: tek sahip ve eşzamanlılık
type Isolation = 'read committed' | 'repeatable read';

async function begin(userId: string, tenantId: string, isolation: Isolation): Promise<pg.PoolClient> {
  const c = await db.app.connect();
  await c.query(`begin isolation level ${isolation}`);
  await c.query(`select set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true)`, [userId, tenantId]);
  return c;
}

describe('single owner in the database', () => {
  test('a second owner cannot be created by a direct update', async () => {
    const x = await team('db-direct');
    const c = await begin(x.ownerId, x.org, 'read committed');
    try {
      await assert.rejects(c.query(`update membership set role = 'owner' where tenant_id = $1 and user_id = $2`, [x.org, x.member.id]));
    } finally {
      await c.query('rollback');
      c.release();
    }
    assert.equal(await owners(x.org), 1);
  });

  test('a non-owner cannot call the transfer function', async () => {
    const x = await team('db-nonowner');
    const c = await begin(x.admin.id, x.org, 'read committed');
    try {
      await assert.rejects(c.query(`select app.transfer_ownership($1::uuid, $2)`, [x.org, x.admin.id]), /not_owner/);
    } finally {
      await c.query('rollback');
      c.release();
    }
    assert.equal(await roleOf(x.org, x.ownerId), 'owner');
  });

  for (const level of ['read committed', 'repeatable read'] as const) {
    test(`two concurrent transfers by the owner: exactly one wins, one owner remains (${level})`, async () => {
      const x = await team(`race-${level.replace(' ', '-')}`);
      const c1 = await begin(x.ownerId, x.org, level);
      const c2 = await begin(x.ownerId, x.org, level);
      const results: string[] = [];
      try {
        // Anlık görüntü iki işlemde de devirden önce alınsın.
        await c1.query('select count(*) from membership');
        await c2.query('select count(*) from membership');
        await c1.query(`select app.transfer_ownership($1::uuid, $2)`, [x.org, x.admin.id]);
        const second = c2.query(`select app.transfer_ownership($1::uuid, $2)`, [x.org, x.member.id]).then(() => 'ok', (e: Error) => e.message);
        await new Promise((r) => setTimeout(r, 200));
        await c1.query('commit');
        results.push('ok');
        const r2 = await second;
        results.push(r2);
        await c2.query(r2 === 'ok' ? 'commit' : 'rollback');
      } finally {
        await c1.query('rollback').catch(() => {});
        await c2.query('rollback').catch(() => {});
        c1.release();
        c2.release();
      }
      assert.equal(results.filter((r) => r === 'ok').length, 1, results.join(' | '));
      assert.match(results[1]!, /not_owner|could not serialize/);
      assert.equal(await owners(x.org), 1);
      assert.equal(await roleOf(x.org, x.admin.id), 'owner');
      assert.equal(await roleOf(x.org, x.ownerId), 'admin');
      assert.equal(await roleOf(x.org, x.member.id), 'member');
    });

    test(`a transfer racing the removal of its target leaves exactly one owner (${level})`, async () => {
      const x = await team(`race-remove-${level.replace(' ', '-')}`);
      const c1 = await begin(x.ownerId, x.org, level);
      const c2 = await begin(x.ownerId, x.org, level);
      let second = '';
      try {
        await c1.query('select count(*) from membership');
        await c2.query('select count(*) from membership');
        await c1.query(`select app.transfer_ownership($1::uuid, $2)`, [x.org, x.member.id]);
        const pending = c2.query(`delete from membership where tenant_id = $1 and user_id = $2`, [x.org, x.member.id]).then(() => 'ok', (e: Error) => e.message);
        await new Promise((r) => setTimeout(r, 200));
        await c1.query('commit');
        second = await pending;
        await c2.query(second === 'ok' ? 'commit' : 'rollback');
      } finally {
        await c1.query('rollback').catch(() => {});
        await c2.query('rollback').catch(() => {});
        c1.release();
        c2.release();
      }
      assert.equal(await owners(x.org), 1, second);
      assert.equal(await roleOf(x.org, x.member.id), 'owner', second);
    });
  }
});
