'use client';
// Şirket simgesi (K148, K150): logo varsa yalnız üyelere açık API yolundan (`?v=<logo kimliği>` sürüm; kaldırılınca
// istek bile yapılmaz), yüklenemezse veya logo yoksa baş harfler. Renk, adın sabit özetinden seçilen bir sınıftır
// (satır içi stil yok, CSP). Baş harfler: ilk sözcük BüyükKüçük yazılmışsa (CiciByte → CB) onun büyük harfleri, yoksa
// ilk iki sözcüğün baş harfleri.
import { useState } from 'react';

export function initials(name: string): string {
  const words = name.normalize('NFC').split(/[\s\-_.,&/]+/u).filter((w) => /\p{L}|\p{N}/u.test(w));
  if (words.length === 0) return '?';
  const caps = [...words[0]!].filter((ch) => /\p{Lu}/u.test(ch));
  const letters = caps.length >= 2 ? caps.slice(0, 2) : words.length >= 2
    ? [[...words[0]!][0]!, [...words[1]!][0]!]
    : [...words[0]!].slice(0, 2);
  return letters.join('').toLocaleUpperCase();
}

function tone(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return h % 6;
}

/** Süs amaçlı: adı yanındaki metin taşır (aria-hidden, img alt=""). */
export function OrgAvatar({ name, orgId, logoId, size = 'm' }: { name: string; orgId?: string; logoId?: string | null; size?: 's' | 'm' | 'l' }) {
  const [failed, setFailed] = useState<string | null>(null);
  const showLogo = Boolean(orgId && logoId && failed !== logoId);
  return (
    <span className={`za-avatar za-avatar-${size} ${showLogo ? 'za-avatar-logo' : `za-avatar-t${tone(name)}`}`} aria-hidden="true">
      {showLogo
        ? <img src={`/api/v1/organizations/${encodeURIComponent(orgId!)}/logo?v=${encodeURIComponent(logoId!)}`} alt="" onError={() => setFailed(logoId!)} />
        : initials(name)}
    </span>
  );
}
