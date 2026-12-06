// Şirket logosu (K150): kart ve genel bakışta logo, yoksa baş harfler; yükleme yalnız PNG/JPEG/WebP (SVG yok), 1 MiB;
// yükleme ve kaldırma düğmeleri yalnız sahip/yöneticiye; satır içi stil yok (CSP).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalogs } from '@accrora/i18n';

const web = new URL('../', import.meta.url);
const read = (p: string) => readFile(new URL(p, web), 'utf8');

test('the avatar shows the logo from the member-only API path, and falls back to initials', async () => {
  const src = await read('components/app/org-avatar.tsx');
  assert.match(src, /logoId/);
  assert.match(src, /\/api\/v1\/organizations\/\$\{[^}]+\}\/logo\?v=/);
  assert.match(src, /onError/);
  assert.match(src, /initials\(/);
  assert.doesNotMatch(src, /style=\{|dangerouslySetInnerHTML/);
  for (const f of ['components/organizations.tsx', 'components/organization-detail.tsx']) {
    assert.match(await read(f), /<OrgAvatar[^>]*logoId=/, f);
  }
});

test('the logo panel accepts only PNG, JPEG and WebP up to 1 MiB and lets only owners and admins change it', async () => {
  const src = await read('components/organization-logo.tsx');
  assert.match(src, /accept="image\/png,image\/jpeg,image\/webp"/);
  assert.doesNotMatch(src, /svg/i);
  assert.match(src, /1024 \* 1024/);
  assert.match(src, /uploadOrganizationLogo/);
  assert.match(src, /removeOrganizationLogo/);
  assert.match(src, /role === 'owner' \|\| [a-z.]*role === 'admin'/);
  assert.doesNotMatch(src, /style=\{|dangerouslySetInnerHTML/);
  assert.match(await read('components/ledger/ledger-settings.tsx'), /OrganizationLogoPanel/);
});

test('logo texts exist in both languages', () => {
  const keys = ['org.logo.title', 'org.logo.hint', 'org.logo.upload', 'org.logo.remove', 'org.logo.removed', 'org.logo.saved',
    'org.logo.tooLarge', 'org.logo.badType', 'org.logo.malware', 'org.logo.scanner', 'org.logo.none', 'org.logo.readOnly',
    'audit.action.organization.logo_changed', 'audit.action.organization.logo_removed'];
  for (const l of ['tr', 'en'] as const) {
    const cat = catalogs[l] as Record<string, string>;
    for (const k of keys) assert.ok(cat[k], `${l} ${k}`);
  }
});
