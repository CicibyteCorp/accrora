import type { MetadataRoute } from 'next';
import { sitemapEntries } from '../lib/site/seo.ts';

// Tanıtım sayfaları, iki dil ve hreflang karşılıklarıyla; kök çalışma anındaki PUBLIC_WEB_URL (K80).
export const dynamic = 'force-dynamic';

export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapEntries(process.env.PUBLIC_WEB_URL);
}
