// E-posta içerikleri (TR/EN): doğrulama, davet, parola sıfırlama. Her ileti bir düz metin ve bir kaçışlı
// HTML bölümü taşır. Kullanıcının yazdığı metin (organizasyon adı, görünen ad) `neutralizeUserText` ile
// tek satıra indirilir, görünmez/yön karakterlerinden arındırılır ve bağlantıya dönüşemez hale getirilir;
// HTML'de ayrıca kaçışlanır. İletideki tek bağlantı sunucunun ürettiği adrestir.
import { t, type Locale } from '@accrora/i18n';
import type { Mail } from './mail.ts';

const MAX_USER_TEXT = 200;
/** HTML'de bağlantının yerini tutan işaret: özel kullanım karakteri, kullanıcı metninden silinir. */
const LINK_MARK = '\ue000';

/**
 * Kullanıcı metnini e-postaya güvenle koyar:
 * - NFKC (tam genişlikli "https://" gibi benzerler sıradan karakterlere döner), ideografik noktalar `.` olur;
 * - biçim, yön (RLO), sıfır genişlikli ve özel kullanım karakterleri silinir; denetim ve satır ayırıcıları boşluk olur;
 * - boşluklar sadeleşir, en çok 200 karakter;
 * - bağlantıya dönüşebilecek yerler kırılır (e-posta istemcileri adresleri kendiliğinden bağlantı yapar):
 *   iki harf/rakam arasındaki `.` (ardından en az iki harf/rakam) `[.]`, `@` `[@]`, boşluksuz `:` `[:]` olur.
 *   "A.Ş.", "Ltd." gibi adlar değişmez.
 */
export function neutralizeUserText(value: string, max = MAX_USER_TEXT): string {
  let s = String(value).normalize('NFKC');
  s = s.replace(/[\u3002\uff61]/gu, '.');
  s = s.replace(/[\p{Cf}\p{Co}\p{Cs}\u115f\u1160\u3164\uffa0]/gu, '');
  s = s.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ');
  s = s.replace(/\s+/gu, ' ').trim();
  const chars = [...s];
  if (chars.length > max) s = `${chars.slice(0, max).join('').trimEnd()}…`;
  s = s.replace(/(?<=[\p{L}\p{N}_-])\.(?=[\p{L}\p{N}_-]{2})/gu, '[.]');
  s = s.replace(/(?<=[\p{L}\p{N}._%+-])@(?=[\p{L}\p{N}-])/gu, '[@]');
  s = s.replace(/(?<=[\p{L}\p{N}]):(?=\S)/gu, '[:]');
  s = s.replace(/\bwww\./giu, 'www[.]');
  return s;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

type BodyKey = 'mail.verify.body' | 'mail.invite.body' | 'mail.reset.body' | 'mail.reset.bodyGoogle' | 'mail.support.body' | 'mail.supportAdmin.body' | 'mail.ownership.body';
type SubjectKey = 'mail.verify.subject' | 'mail.invite.subject' | 'mail.reset.subject' | 'mail.support.subject' | 'mail.supportAdmin.subject' | 'mail.ownership.subject';

function compose(
  locale: Locale,
  to: string,
  subjectKey: SubjectKey,
  bodyKey: BodyKey,
  vars: Record<string, string>,
  url: string,
  subjectVars?: Record<string, string>,
): Mail {
  const subject = neutralizeUserText(t(locale, subjectKey, subjectVars), 250);
  const text = t(locale, bodyKey, { ...vars, url });
  const marked = escapeHtml(t(locale, bodyKey, { ...vars, url: LINK_MARK }));
  const paragraphs = marked.split('\n\n').map((p) => `<p>${p.split('\n').join('<br>')}</p>`).join('\n');
  const link = `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;
  if (paragraphs.split(LINK_MARK).length !== 2) throw new Error(`mail template ${bodyKey} must contain the link exactly once`);
  const html = [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<head><meta charset="utf-8"><title>',
    escapeHtml(subject),
    '</title></head>',
    '<body>',
    paragraphs.replace(LINK_MARK, () => link),
    '</body>',
    '</html>',
  ].join('\n');
  return { to, subject, text, html };
}

export function verificationMail(locale: Locale, p: { to: string; name: string; url: string }): Mail {
  return compose(locale, p.to, 'mail.verify.subject', 'mail.verify.body', { name: neutralizeUserText(p.name) }, p.url);
}

/**
 * Parola sıfırlama. Google ile giriş açıkken ileti, yalnız Google ile giren hesaplarda bağlantının bir parola da
 * belirlediğini söyler; ileti hesabın türüne göre değişmez (K91: yanıt ve ileti herkese aynı).
 */
export function resetMail(locale: Locale, p: { to: string; name: string; url: string; google?: boolean }): Mail {
  return compose(locale, p.to, 'mail.reset.subject', p.google ? 'mail.reset.bodyGoogle' : 'mail.reset.body', { name: neutralizeUserText(p.name) }, p.url);
}

export function invitationMail(
  locale: Locale,
  p: { to: string; inviter: string; org: string; role: 'admin' | 'accountant' | 'member' | 'viewer'; url: string },
): Mail {
  const org = neutralizeUserText(p.org);
  return compose(
    locale, p.to, 'mail.invite.subject', 'mail.invite.body',
    { inviter: neutralizeUserText(p.inviter), org, role: t(locale, `role.${p.role}`) },
    p.url,
    { org },
  );
}

/**
 * Destek bildirimi (K118): yalnız bağlantı. Talebin başlığı, mesajlar, durum adı ve kullanıcının adresi iletiye girmez;
 * içerik oturum açıldıktan sonra uygulamada görülür.
 */
export function supportMail(locale: Locale, p: { to: string; url: string }): Mail {
  return compose(locale, p.to, 'mail.support.subject', 'mail.support.body', {}, p.url);
}

/** Destek ekibine: kuyrukta yeni talep veya kullanıcı yanıtı (yalnız panel bağlantısı). */
export function supportAdminMail(locale: Locale, p: { to: string; url: string }): Mail {
  return compose(locale, p.to, 'mail.supportAdmin.subject', 'mail.supportAdmin.body', {}, p.url);
}

/**
 * Sahiplik devri bildirimi (K171): eski ve yeni sahibe aynı ileti, yalnız ekip sayfasının bağlantısı. Organizasyon adı,
 * kişi adları ve adresler iletiye girmez (K118 ile aynı ilke); ayrıntı oturum açıldıktan sonra uygulamada görülür.
 */
export function ownershipMail(locale: Locale, p: { to: string; url: string }): Mail {
  return compose(locale, p.to, 'mail.ownership.subject', 'mail.ownership.body', {}, p.url);
}
