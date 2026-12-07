// Bozuk yüzde kodlu adres (DECISIONS K163): `/tr/privacy/%E0%A4%A` gibi çözülemeyen bir yol Next.js'in yönlendiricisinde
// URIError ile 500'e düşüyordu. proxy.ts bu yolları sayfaya ulaşmadan 400 ile yanıtlar.
export function malformedPath(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return false;
  } catch {
    return true;
  }
}
