const base = 'http://127.0.0.1:8060';
const h = { origin: base, 'content-type': 'application/json' };
for (let i = 0; i < 40; i++) { try { if ((await fetch(base + '/api/v1/health')).ok) break; } catch {} await new Promise(r => setTimeout(r, 1000)); }
const out = [];
out.push(['health', await (await fetch(base + '/api/v1/health')).text()]);
const root = await fetch(base + '/', { redirect: 'manual', headers: { 'accept-language': 'en-US,en' } });
out.push(['root redirect', root.status, root.headers.get('location')]);
const trResponse = await fetch(base + '/tr/organizations');
const tr = await trResponse.text();
out.push(['tr page lang', tr.match(/<html lang="[a-z]+"/)?.[0]]);
// K73: sayfa CSP'si nonce'lu ve her <script> etiketi aynı nonce'u taşır; API CSP'si default-src 'none'.
const csp = trResponse.headers.get('content-security-policy') ?? '';
const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
const scripts = [...tr.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
out.push(['page csp nonce', Boolean(nonce) && scripts.length > 0 && scripts.every((tag) => tag.includes(`nonce="${nonce}"`))]);
out.push(['page frame-ancestors', /frame-ancestors 'none'/.test(csp)]);
out.push(['api csp', /default-src 'none'/.test((await fetch(base + '/api/v1/health')).headers.get('content-security-policy') ?? '')]);
out.push(['signup', (await fetch(base + '/api/auth/sign-up/email', { method: 'POST', headers: h, body: JSON.stringify({ email: 'smoke@x.test', password: 'smoke password 123456', name: 'Smoke' }) })).status]);
out.push(['signin unverified', (await fetch(base + '/api/auth/sign-in/email', { method: 'POST', headers: h, body: JSON.stringify({ email: 'smoke@x.test', password: 'smoke password 123456' }) })).status]);
out.push(['me anon', (await fetch(base + '/api/v1/me')).status]);
const evil = await fetch(base + '/api/auth/sign-in/email', { method: 'POST', headers: { ...h, origin: 'https://evil.example' }, body: JSON.stringify({ email: 'smoke@x.test', password: 'x' }) });
out.push(['foreign origin', evil.status]);
const resetBody = JSON.stringify({ email: 'smoke@x.test', redirectTo: '/en/reset-password' });
out.push(['reset request', (await fetch(base + '/api/auth/request-password-reset', { method: 'POST', headers: h, body: resetBody })).status]);
out.push(['reset request sibling origin', (await fetch(base + '/api/auth/request-password-reset', { method: 'POST', headers: { ...h, origin: 'https://other.cicibyte.com' }, body: resetBody })).status]);
out.push(['reset request foreign redirect', (await fetch(base + '/api/auth/request-password-reset', { method: 'POST', headers: h, body: JSON.stringify({ email: 'smoke@x.test', redirectTo: 'https://evil.example/' }) })).status]);
for (const page of ['forgot-password', 'reset-password']) out.push([`page ${page}`, (await fetch(`${base}/tr/${page}`)).status]);
out.push(['encoded v1 path anon', (await fetch(base + '/api/%76%31/me')).status]);
const fakeOrg = '00000000-0000-4000-8000-000000000000';
for (const page of ['accounts', 'journal', 'journal/new', 'ledger-settings']) {
  const r = await fetch(`${base}/en/organizations/${fakeOrg}/${page}`);
  out.push([`page ${page}`, r.status]);
}
out.push(['ledger api anon', (await fetch(base + `/api/v1/organizations/${fakeOrg}/journal-entries`)).status]);
// K86: Google ile giriş yapılandırılmamış: sağlayıcı listesi kapalı, sosyal uçlar 404, sayfada düğme yok.
out.push(['providers', await (await fetch(base + '/api/v1/auth/providers')).text()]);
out.push(['google start off', (await fetch(base + '/api/auth/sign-in/social', { method: 'POST', headers: h, body: JSON.stringify({ provider: 'google' }) })).status]);
out.push(['google callback off', (await fetch(base + '/api/auth/callback/google?code=x&state=y', { redirect: 'manual' })).status]);
out.push(['google button off', /Google ile devam et/.test(await (await fetch(base + '/tr/sign-in')).text())]);
for (const o of out) console.log(...o);
// Beklenen değerler: biri tutmazsa duman testi başarısız olur.
const expected = {
  health: '{"status":"ok"}',
  'root redirect': 307,
  'tr page lang': '<html lang="tr"',
  'page csp nonce': true,
  'page frame-ancestors': true,
  'api csp': true,
  signup: 200,
  'signin unverified': 403,
  'me anon': 401,
  'foreign origin': 403,
  'page accounts': 200,
  'page journal': 200,
  'page journal/new': 200,
  'page ledger-settings': 200,
  'ledger api anon': 401,
  'reset request': 200,
  'reset request sibling origin': 403,
  'reset request foreign redirect': 400,
  'page forgot-password': 200,
  'page reset-password': 200,
  'encoded v1 path anon': 401,
  providers: '{"google":false,"googleNative":false}',
  'google start off': 404,
  'google callback off': 404,
  'google button off': false,
};
let failed = 0;
for (const [name, value] of out) {
  if (expected[name] !== value) { console.error(`SMOKE FAIL ${name}: ${value} (expected ${expected[name]})`); failed++; }
}
if (!String(out.find((o) => o[0] === 'root redirect')?.[2]).endsWith('/en')) { console.error('SMOKE FAIL redirect target'); failed++; }
console.log(failed ? `smoke: ${failed} failed` : 'smoke: all checks passed');
process.exit(failed ? 1 : 0);
