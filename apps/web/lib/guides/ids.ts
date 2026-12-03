// Rehber kimlikleri (K141): sıra rehber dizini, site haritası ve robots.txt sırasıdır. Ayrı dosya: proxy (seo.ts) içerik
// metinlerini yüklemeden yalnız kimlikleri kullanır.
export const guideIds = [
  'getting-started', 'chart-of-accounts', 'journal-approval', 'period-lock', 'contacts', 'income-expenses',
  'invoices-payments', 'reports-csv', 'data-export', 'import', 'team-roles', 'security-2fa', 'support-tickets',
] as const;
export type GuideId = (typeof guideIds)[number];

export function isGuideId(value: unknown): value is GuideId {
  return typeof value === 'string' && (guideIds as readonly string[]).includes(value);
}
