// Davet kabul sayfasının önizlemesi (K151): belirteç yalnız POST gövdesinde (adres satırında, günlükte, Referer'da değil).
// Oturumsuz da çalışır (davet e-postası zaten şirket ve davet eden adını taşır, K53); yalnız bekleyen ve süresi dolmamış
// davet şirket adını, davet edenin adını, rolü ve logoyu gösterir; süresi dolmuş, kabul edilmiş ve geri çekilmiş davet
// yalnız durumunu söyler. Davet edilen adres maskeli. Kabul edilmiş davette şirket kimliği yalnız üyeye. Köken kuralı.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, PUBLIC_WEB_URL, Session, signUp, tokenFrom, nextIp, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let org: string;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAOklEQVR42u3OMQ0AAAgDsB14xArycUE4mlRAU9OvREhISEhISEhISEhISEhISEhISEhISEhISEjozgKg52tq1F6H/gAAAABJRU5ErkJggg==', 'base64');

async function invite(email: string, role = 'accountant'): Promise<string> {
  const r = await owner.post(`/v1/organizations/${org}/invitations`, { email, role });
  assert.equal(r.statusCode, 201, r.body);
  return tokenFrom(await lastMailTo(t, email));
}

const preview = (s: Session, token: unknown) => s.post('/v1/invitations/preview', { token });
const anon = () => new Session(t, nextIp());

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'founder@invite.test', 'Mikail Founder');
  org = (await owner.post('/v1/organizations', { displayName: 'CiciByte Technology', baseCurrency: 'USD', locale: 'en', timezone: 'America/New_York' })).json().id;
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('preview of a pending invitation', () => {
  test('works without a session: company, inviter, role, logo flag and a masked address; no organization id', async () => {
    const token = await invite('ada.lovelace@example.test');
    const r = await preview(anon(), token);
    assert.equal(r.statusCode, 200, r.body);
    const p = r.json();
    assert.equal(p.status, 'pending');
    assert.equal(p.organization.name, 'CiciByte Technology');
    assert.equal(p.organization.hasLogo, false);
    assert.equal(p.inviterName, 'Mikail Founder');
    assert.equal(p.role, 'accountant');
    const days = (Date.parse(p.expiresAt) - Date.now()) / 86_400_000;
    assert.ok(days > 6.9 && days <= 7, String(p.expiresAt));
    // Yalnız bu alanlar: davetli adresi, şirket kimliği, davet eden kimliği/adresi yok.
    assert.deepEqual(Object.keys(p).sort(), ['account', 'expiresAt', 'inviterName', 'organization', 'role', 'status']);
    assert.deepEqual(Object.keys(p.organization).sort(), ['hasLogo', 'name']);
    assert.ok(!r.body.includes('founder@invite.test') && !r.body.includes('ada.lovelace') && !r.body.includes(org));
    assert.deepEqual(p.account, { signedIn: false, emailMatches: false, member: false });
    assert.ok(!r.body.includes(token));
  });

  test('signed in with the invited address: emailMatches; with another account: wrong account', async () => {
    const token = await invite('right@example.test');
    const right = await signUp(t, 'right@example.test');
    assert.deepEqual((await preview(right, token)).json().account, { signedIn: true, emailMatches: true, member: false });
    const wrong = await signUp(t, 'wrong@example.test');
    const w = (await preview(wrong, token)).json();
    assert.equal(w.status, 'pending');
    assert.deepEqual(w.account, { signedIn: true, emailMatches: false, member: false });
    assert.equal((await wrong.post('/v1/invitations/accept', { token })).statusCode >= 400, true);
  });

  test('the company logo is served for a pending invitation only, with safe headers', async () => {
    const token = await invite('logo.viewer@example.test');
    assert.equal((await anon().post('/v1/invitations/preview/logo', { token })).statusCode, 404, 'no logo yet');
    const up = await owner.request({ method: 'POST', url: `/v1/organizations/${org}/logo`, payload: PNG, headers: { 'content-type': 'application/octet-stream' } });
    assert.equal(up.statusCode, 201, up.body);
    assert.equal((await preview(anon(), token)).json().organization.hasLogo, true);
    const l = await anon().post('/v1/invitations/preview/logo', { token });
    assert.equal(l.statusCode, 200);
    assert.equal(l.headers['content-type'], 'image/png');
    assert.equal(l.headers['x-content-type-options'], 'nosniff');
    assert.match(String(l.headers['cache-control']), /no-store/);
    assert.match(String(l.headers['content-security-policy']), /sandbox/);
    assert.ok(Buffer.from(l.rawPayload).equals(PNG));
    assert.equal((await anon().post('/v1/invitations/preview/logo', { token: 'x'.repeat(43) })).statusCode, 404);
  });
});

describe('other states say only their status', () => {
  test('accepted: status only; the organization id only for a member', async () => {
    const token = await invite('joiner@example.test', 'viewer');
    const joiner = await signUp(t, 'joiner@example.test');
    assert.equal((await joiner.post('/v1/invitations/accept', { token })).statusCode, 200);
    const a = (await preview(anon(), token)).json();
    assert.deepEqual([a.status, a.organization, a.inviterName, a.organizationId], ['accepted', null, null, undefined]);
    const m = (await preview(joiner, token)).json();
    assert.equal(m.status, 'accepted');
    assert.equal(m.organizationId, org);
    assert.equal(m.account.member, true);
    assert.equal((await anon().post('/v1/invitations/preview/logo', { token })).statusCode, 404);
  });

  test('revoked and expired: status only; unknown or malformed token: 404 or 400', async () => {
    const revokedToken = await invite('revoked@example.test');
    const list = (await owner.get(`/v1/organizations/${org}/invitations`)).json() as { id: string; email: string }[];
    const id = list.find((i) => i.email === 'revoked@example.test')!.id;
    assert.equal((await owner.delete(`/v1/organizations/${org}/invitations/${id}`)).statusCode, 200);
    const r = (await preview(anon(), revokedToken)).json();
    assert.deepEqual([r.status, r.organization], ['revoked', null]);

    const expiredToken = await invite('expired@example.test');
    await db.owner.query(`update invitation set expires_at = now() - interval '1 minute' where email = 'expired@example.test'`);
    const e = (await preview(anon(), expiredToken)).json();
    assert.deepEqual([e.status, e.organization, e.role], ['expired', null, null]);
    assert.equal((await anon().post('/v1/invitations/preview/logo', { token: expiredToken })).statusCode, 404);

    const unknown = await preview(anon(), 'y'.repeat(43));
    assert.equal(unknown.statusCode, 404);
    assert.equal(unknown.json().error.code, 'invitation_invalid');
    // Sabit biçim: bilinmeyen her belirteç (oturumlu ya da değil) aynı gövdeyi alır; numaralandırmaya ipucu yok.
    const other = await preview(owner, 'w'.repeat(43));
    assert.equal(other.statusCode, 404);
    assert.equal(other.body, unknown.body);
    assert.equal((await anon().post('/v1/invitations/preview/logo', { token: 'v'.repeat(43) })).body, unknown.body);
    for (const bad of [undefined, '', 'short', 7, 'z'.repeat(500)]) assert.equal((await preview(anon(), bad)).statusCode, 400, String(bad));
    const extra = await anon().post('/v1/invitations/preview', { token: 'y'.repeat(43), org });
    assert.equal(extra.statusCode, 400);
  });
});

describe('rate limit and logs', () => {
  test('preview and logo share a per-IP limit; the token never reaches the log', async () => {
    const t2 = await createTestApp(db, { captureLogs: true, authLimits: { invitePreviewPerIpHour: 3 } });
    try {
      const o2 = await signUp(t2, 'founder2@invite.test', 'Second Founder');
      const org2 = (await o2.post('/v1/organizations', { displayName: 'Limit Co', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
      assert.equal((await o2.post(`/v1/organizations/${org2}/invitations`, { email: 'limited@example.test', role: 'viewer' })).statusCode, 201);
      const token = tokenFrom(await lastMailTo(t2, 'limited@example.test'));
      const s = new Session(t2, nextIp());
      assert.equal((await s.post('/v1/invitations/preview', { token })).statusCode, 200);
      assert.equal((await s.post('/v1/invitations/preview', { token: 'u'.repeat(43) })).statusCode, 404);
      assert.equal((await s.post('/v1/invitations/preview/logo', { token })).statusCode, 404);
      const limited = await s.post('/v1/invitations/preview', { token });
      assert.equal(limited.statusCode, 429);
      assert.ok(!limited.body.includes('Limit Co'));
      assert.equal((await new Session(t2, nextIp()).post('/v1/invitations/preview', { token })).statusCode, 200, 'other IP unaffected');
      await new Session(t2, nextIp()).request({ method: 'POST', url: `/v1/invitations/preview?token=${token}`, payload: { token } });
      const logs = t2.logs.join('\n');
      assert.ok(logs.includes('/v1/invitations/preview'), 'requests are logged');
      assert.ok(!logs.includes(token), 'token not in log');
    } finally {
      await t2.close();
    }
  });
});

describe('origin rule and token hygiene', () => {
  test('cross-origin or originless preview requests are refused', async () => {
    const token = await invite('origin@example.test');
    for (const origin of ['http://evil.test', 'null']) {
      const r = await anon().request({ method: 'POST', url: '/v1/invitations/preview', payload: { token }, headers: { origin } });
      assert.equal(r.statusCode, 403);
      const l = await anon().request({ method: 'POST', url: '/v1/invitations/preview/logo', payload: { token }, headers: { origin } });
      assert.equal(l.statusCode, 403);
    }
    assert.equal((await anon().request({ method: 'POST', url: '/v1/invitations/preview', payload: { token }, headers: { origin: PUBLIC_WEB_URL } })).statusCode, 200);
  });

  test('the token is not accepted in the query string', async () => {
    const token = await invite('query@example.test');
    const r = await anon().request({ method: 'POST', url: `/v1/invitations/preview?token=${token}`, payload: {} });
    assert.equal(r.statusCode, 400);
  });
});

// Bekleyen davet çerezi (K151 ek): belirteç bir kez POST /v1/invitations/hold ile verilir; sunucu şifreli, HttpOnly,
// SameSite=Lax, yola kapsamlı, 1 saatlik çerez koyar. Sonra önizleme, logo ve kabul belirteçsiz çalışır (tam sayfa
// yenileme, e-posta doğrulaması yeni sekmede, Google dönüşü). Kabulde, adres uyuşmazlığında ve bekleyen olmayan durumda
// çerez silinir. E-postadaki bağlantı belirteci parçada taşır (#token=), sunucuya gitmez.
const INVITE_COOKIE = 'accrora_invite';
const inviteCookieOf = (s: Session) => s.cookie.split('; ').find((c) => c.startsWith(`${INVITE_COOKIE}=`));
const setCookies = (r: { headers: Record<string, unknown> }) => {
  const h = r.headers['set-cookie'];
  return (h === undefined ? [] : Array.isArray(h) ? h : [h]).map(String);
};

describe('pending invitation cookie', () => {
  // Ayrı davet eden ve şirket: gönderen başına e-posta sınırı (K50) önceki davetlerle dolmasın.
  before(async () => {
    owner = await signUp(t, 'founder3@invite.test', 'Mikail Founder');
    org = (await owner.post('/v1/organizations', { displayName: 'CiciByte Technology', baseCurrency: 'USD', locale: 'en', timezone: 'America/New_York' })).json().id;
    const up = await owner.request({ method: 'POST', url: `/v1/organizations/${org}/logo`, payload: PNG, headers: { 'content-type': 'application/octet-stream' } });
    assert.equal(up.statusCode, 201, up.body);
  });

  test('the mail link carries the token in the fragment, never in the query string', async () => {
    await invite('fragment@example.test');
    const mail = await lastMailTo(t, 'fragment@example.test');
    assert.match(mail.text, /\/invitations\/accept#token=[A-Za-z0-9_-]{20,}/);
    assert.doesNotMatch(mail.text, /invitations\/accept\?token=/);
  });

  test('hold sets an encrypted HttpOnly, Lax, path-scoped, one-hour cookie; preview, logo and accept then need no token', async () => {
    const token = await invite('holder@example.test');
    const s = anon();
    const h = await s.post('/v1/invitations/hold', { token });
    assert.equal(h.statusCode, 200, h.body);
    assert.equal(h.json().status, 'pending');
    const c = setCookies(h).find((x) => x.startsWith(`${INVITE_COOKIE}=`));
    assert.ok(c, 'cookie set');
    assert.match(c, /; HttpOnly/i);
    assert.match(c, /; SameSite=Lax/i);
    assert.match(c, /; Path=\/api\/v1\/invitations(;|$)/i);
    assert.match(c, /; Max-Age=3600/i);
    assert.ok(!c.includes(token) && !c.includes(encodeURIComponent(token)), 'token not stored in clear');
    // Tam sayfa yenileme: belirteçsiz önizleme.
    const p = await s.post('/v1/invitations/preview', {});
    assert.equal(p.statusCode, 200, p.body);
    assert.equal(p.json().organization.name, 'CiciByte Technology');
    assert.equal((await s.post('/v1/invitations/preview/logo', {})).statusCode, 200, 'logo with the cookie (uploaded earlier)');
    // Kayıt olup doğrulayan yeni davetli aynı tarayıcıda (çerez kavanozu) belirteçsiz kabul eder.
    const fresh = await signUp(t, 'holder@example.test');
    fresh.cookie = [fresh.cookie, inviteCookieOf(s)!].join('; ');
    const a = await fresh.post('/v1/invitations/accept', {});
    assert.equal(a.statusCode, 200, a.body);
    assert.equal(a.json().organizationId, org);
    assert.ok(setCookies(a).some((x) => x.startsWith(`${INVITE_COOKIE}=`) && /Max-Age=0/i.test(x)), 'cleared on accept');
    assert.equal(inviteCookieOf(fresh), undefined);
  });

  test('a wrong account cannot use the cookie; the mismatch clears it', async () => {
    const token = await invite('owner-of-link@example.test');
    const wrong = await signUp(t, 'someone-else@example.test');
    assert.equal((await wrong.post('/v1/invitations/hold', { token })).statusCode, 200);
    const a = await wrong.post('/v1/invitations/accept', {});
    assert.ok(a.statusCode >= 400 && a.statusCode < 500, String(a.statusCode));
    assert.equal(inviteCookieOf(wrong), undefined, 'cleared on mismatch');
    assert.equal((await wrong.post('/v1/invitations/preview', {})).statusCode, 400, 'nothing held any more');
    const right = await signUp(t, 'owner-of-link@example.test');
    assert.equal((await right.post('/v1/invitations/accept', { token })).statusCode, 200, 'the invitation itself is intact');
  });

  test('unknown token: no cookie; forged or tampered cookie: refused with the constant 404; revoked: cleared', async () => {
    const s = anon();
    const u = await s.post('/v1/invitations/hold', { token: 'y'.repeat(43) });
    assert.equal(u.statusCode, 404);
    assert.equal(setCookies(u).length, 0);
    const unknownBody = (await anon().post('/v1/invitations/preview', { token: 'y'.repeat(43) })).body;
    const token = await invite('tamper@example.test');
    assert.equal((await s.post('/v1/invitations/hold', { token })).statusCode, 200);
    const good = inviteCookieOf(s)!;
    const value = good.slice(INVITE_COOKIE.length + 1);
    const flipped = `${INVITE_COOKIE}=${value.slice(0, -2)}${value.endsWith('AA') ? 'BB' : 'AA'}`;
    for (const bad of [flipped, `${INVITE_COOKIE}=${token}`, `${INVITE_COOKIE}=x`]) {
      const forged = anon();
      forged.cookie = bad;
      const r = await forged.post('/v1/invitations/preview', {});
      assert.equal(r.statusCode, 404, bad.slice(0, 30));
      assert.equal(r.body, unknownBody);
    }
    const list = (await owner.get(`/v1/organizations/${org}/invitations`)).json() as { id: string; email: string }[];
    assert.equal((await owner.delete(`/v1/organizations/${org}/invitations/${list.find((i) => i.email === 'tamper@example.test')!.id}`)).statusCode, 200);
    const r = await s.post('/v1/invitations/preview', {});
    assert.equal(r.json().status, 'revoked');
    assert.equal(inviteCookieOf(s), undefined, 'cleared when no longer pending');
  });

  test('origin rule (K45) applies to hold and to the cookie-based accept', async () => {
    const token = await invite('csrf@example.test');
    const victim = await signUp(t, 'csrf@example.test');
    for (const origin of ['http://evil.test', 'null']) {
      const h = await victim.request({ method: 'POST', url: '/v1/invitations/hold', payload: { token }, headers: { origin } });
      assert.equal(h.statusCode, 403);
    }
    assert.equal((await victim.post('/v1/invitations/hold', { token })).statusCode, 200);
    const x = await victim.request({ method: 'POST', url: '/v1/invitations/accept', payload: {}, headers: { origin: 'http://evil.test' } });
    assert.equal(x.statusCode, 403);
    assert.equal((await victim.post('/v1/invitations/accept', {})).statusCode, 200);
  });
});
