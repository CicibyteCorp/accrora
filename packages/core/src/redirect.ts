// Tek yönlendirme kuralı (DECISIONS K52, 2026-11-29 güncellemesi). API'deki her yönlendirme alanı (callbackURL,
// newUserCallbackURL, errorCallbackURL, redirectTo; gövde ve sorgu) ve web'in site içi "next" yolları bunu kullanır.
//
// Kabul: web kökenine göre çözüldüğünde aynı köken, yolu /tr/ veya /en/ ile başlayan, sorgu ve parça serbest bir
// adres (göreli "/en/…" veya tam olarak "<köken>/en/…"). Yolun ham hâli ve en çok 4 kez yüzde kodu çözülmüş her
// hâli ayrı ayrı denetlenir; birinde bile şunlar varsa ret:
//   - "." veya ".." bölümü (ham, %2e, %252e, karışık büyük/küçük harf);
//   - "//" (ağ yolu), ters bölü (\, %5c), yol içinde kodlu bölü (%2f);
//   - denetim, boşluk veya satır ayırıcı karakter; "@" (yetki benzeri);
//   - /tr/ veya /en/ dışında başlangıç.
// Dört kez çözüldükten sonra hâlâ kodlu kalan yol da reddedilir (sınırsız kod çözme yok). Sonuç, URL ile yeniden
// çözülür ve yolun değişmediği (tarayıcı/Better Auth normalleştirmesinin bir şey yapmayacağı) doğrulanır.

const MAX_LENGTH = 2048;
const MAX_DECODE = 4;
const LOCALE_PREFIX = /^\/(tr|en)\//;
// Denetim (C0, DEL, C1), her türlü boşluk ve satır/paragraf ayırıcı.
const UNSAFE_CHAR = /[\u0000-\u001f\u007f-\u009f\s\u2028\u2029\\]/u;

function pathIsSafe(path: string): boolean {
  if (UNSAFE_CHAR.test(path)) return false;
  if (!LOCALE_PREFIX.test(path)) return false;
  if (path.includes('//') || path.includes('@')) return false;
  if (/%(2f|5c)/i.test(path)) return false;
  return !path.split('/').some((segment) => segment === '.' || segment === '..');
}

/**
 * Güvenli göreli yönlendirme yolu ("/en/…?…#…") veya null. `webOrigin` web kökeni (ör. https://accrora.cicibyte.com);
 * yalnız mutlak değerin kökenini karşılaştırmak ve sonucu yeniden çözmek için kullanılır.
 */
export function safeRedirectPath(value: unknown, webOrigin: string): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_LENGTH) return null;
  if (UNSAFE_CHAR.test(value)) return null;
  const origin = new URL(webOrigin).origin;
  let relative: string;
  if (value.startsWith('/')) relative = value;
  else if (value.startsWith(`${origin}/`)) relative = value.slice(origin.length);
  else return null;
  const cut = relative.search(/[?#]/);
  const path = cut < 0 ? relative : relative.slice(0, cut);
  let current = path;
  for (let i = 0; ; i++) {
    if (!pathIsSafe(current)) return null;
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (next === current) break;
    if (i + 1 >= MAX_DECODE) return null;
    current = next;
  }
  let url: URL;
  try {
    url = new URL(relative, `${origin}/`);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.pathname !== path || url.pathname.startsWith('//') || !LOCALE_PREFIX.test(url.pathname)) return null;
  return relative;
}
