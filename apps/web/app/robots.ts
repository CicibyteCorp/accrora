import type { MetadataRoute } from 'next';
import { robotsRules } from '../lib/site/seo.ts';

// Çalışma anındaki PUBLIC_WEB_URL'e göre (derleme anına değil): yalnız üretim kökü tanıtım sayfalarına izin verir (K82).
export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return robotsRules(process.env.PUBLIC_WEB_URL);
}
