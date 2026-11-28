import type { NextConfig } from 'next';

// API ayrı servistir; tarayıcı /api üzerinden aynı kökene konuşur (CORS ve üçüncü taraf çerezi gerekmez).
const apiOrigin = process.env.ACCRORA_API_ORIGIN ?? 'http://127.0.0.1:8061';

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@accrora/i18n', '@accrora/api-client', '@accrora/core'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiOrigin}/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // Sayfa yanıtlarında CSP ve HSTS proxy.ts'te (istek başına nonce, çalışma anındaki kök). Bunlar statik
          // dosyalar dahil her yanıtta.
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
};

export default config;
