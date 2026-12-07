// Davet kabul sayfası (K151): marka kartı ve her durum için ayrı görünüm; belirteç adres çubuğundan silinir, sayfa
// Referer göndermez (no-referrer: başlık, yapılandırma ve meta); kabulden sonra hoş geldin kartı; satır içi stil yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalogs } from '@accrora/i18n';

const web = new URL('../', import.meta.url);
const read = (p: string) => readFile(new URL(p, web), 'utf8');

test('the accept page previews the invitation and shows every state', async () => {
  const src = await read('components/accept-invitation.tsx');
  assert.match(src, /previewInvitation/);
  assert.match(src, /history\.replaceState/);
  for (const state of ['pending', 'wrong-account', 'invalid', 'expired', 'accepted', 'revoked']) assert.match(src, new RegExp(`'${state}'`), state);
  assert.match(src, /OrgAvatar/);
  assert.match(src, /welcome=1/);
  assert.doesNotMatch(src, /style=\{|dangerouslySetInnerHTML|console\.log/);
  // Belirteç bağlantılara yazılmaz (HTML'de görünmez): dönüş adresi belirteçsiz, belirteç yalnız modül belleğinde
  // (tarayıcı deposu yok, site.test.ts çerez kuralı).
  assert.doesNotMatch(src, /accept\?token=/);
  assert.match(src, /let remembered: string \| null = null/);
  // Sayfa belirteci sunucuda okumaz (sunucu HTML'ine girmez).
  assert.doesNotMatch(await read('app/[locale]/(app)/invitations/accept/page.tsx'), /searchParams/);
});

test('no Referer leaves the accept page: proxy header, next.config header and page metadata', async () => {
  const proxy = await read('proxy.ts');
  assert.match(proxy, /no-referrer/);
  // Belirteç sorgu dizesinden parçaya taşınır (Next.js sayfa adresini sunucu HTML'ine gömer).
  assert.match(proxy, /url\.hash = `token=/);
  assert.match(proxy, /url\.search = ''/);
  assert.match(await read('next.config.ts'), /invitations\/accept[\s\S]{0,200}no-referrer/);
  assert.match(await read('app/[locale]/(app)/invitations/accept/page.tsx'), /referrer: 'no-referrer'/);
});

test('the overview shows the welcome card after accepting', async () => {
  const src = await read('components/organization-detail.tsx');
  assert.match(src, /data-testid="welcome"/);
  assert.match(src, /welcome/);
});

test('invite texts exist in both languages', () => {
  const keys = ['invite.page.title', 'invite.page.lead', 'invite.page.invitedBy', 'invite.page.roleLabel', 'invite.page.signInToAccept',
    'invite.page.createAccount', 'invite.page.wrongAccount', 'invite.page.invalid', 'invite.page.expired', 'invite.page.revoked',
    'invite.page.accepted', 'invite.page.goToCompany', 'invite.role.admin', 'invite.role.accountant', 'invite.role.member', 'invite.role.viewer',
    'welcome.title', 'welcome.lead', 'welcome.dismiss'];
  for (const l of ['tr', 'en'] as const) {
    const cat = catalogs[l] as Record<string, string>;
    for (const k of keys) assert.ok(cat[k], `${l} ${k}`);
  }
});

test('the token is handed to the server once (hold cookie) and survives a full reload; the list page resumes a held invitation', async () => {
  const src = await read('components/accept-invitation.tsx');
  assert.match(src, /holdInvitation\(/);
  // Belirteçsiz önizleme (çerezle) — yenilemeden sonra da.
  assert.match(src, /previewInvitation\(\)/);
  const list = await read('components/organizations.tsx');
  assert.match(list, /previewInvitation\(\)/);
  assert.match(list, /invitations\/accept/);
});

test('the cookie notice lists the pending invitation cookie (founder-approved text, 2026-12-07)', async () => {
  const { siteContent } = await import('../lib/site/content.ts');
  const tr = siteContent.tr.cookies;
  const en = siteContent.en.cookies;
  for (const c of [tr, en]) {
    const names = c.cookieTable.map((r: { name: string }) => r.name);
    assert.equal(names[names.indexOf('state') + 1], 'accrora_invite', 'right after the state row');
    assert.equal(c.updated, '2026-12-07');
  }
  const trRow = tr.cookieTable.find((r: { name: string }) => r.name === 'accrora_invite')!;
  assert.match(trRow.purpose, /^Yalnız bir daveti kabul ederken: davetinizi/);
  assert.match(trRow.purpose, /şifreli olarak hatırlar/);
  assert.match(trRow.purpose, /Tarayıcıdaki kodlar okuyamaz/);
  assert.match(trRow.duration, /^En çok 1 saat;/);
  const enRow = en.cookieTable.find((r: { name: string }) => r.name === 'accrora_invite')!;
  assert.match(enRow.purpose, /^Only while you accept an invitation: remembers your invitation, encrypted/);
  assert.match(enRow.purpose, /Scripts in the browser cannot read it/);
  assert.match(enRow.duration, /^At most 1 hour;/);
  const consent = (c: typeof tr) => JSON.stringify(c);
  assert.match(consent(tr), /\(giriş yapmak, oturumunuzu sürdürmek ve bir daveti kabul etmek\)/);
  assert.match(consent(en), /\(signing in, staying signed in and accepting an invitation\)/);
});
