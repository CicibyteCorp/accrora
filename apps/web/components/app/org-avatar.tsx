// Şirket simgesi (K148): logo yoksa baş harfler. Renk, adın sabit özetinden seçilen bir sınıftır (satır içi stil yok, CSP).
// Baş harfler: ilk sözcük BüyükKüçük yazılmışsa (CiciByte → CB) onun büyük harfleri, yoksa ilk iki sözcüğün baş harfleri.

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

/** Süs amaçlı: adı yanındaki metin taşır (aria-hidden). */
export function OrgAvatar({ name, size = 'm' }: { name: string; size?: 's' | 'm' | 'l' }) {
  return (
    <span className={`za-avatar za-avatar-${size} za-avatar-t${tone(name)}`} aria-hidden="true">{initials(name)}</span>
  );
}
