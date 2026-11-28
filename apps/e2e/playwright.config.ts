import { defineConfig, devices } from '@playwright/test';

// Uçtan uca: scripts/e2e/run.sh API'yi ve web'i aynı (sınırlı) konteynerde başlatır, sonra bunu çalıştırır.
export default defineConfig({
  testDir: './tests',
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060',
    acceptDownloads: true,
    trace: 'off',
  },
  projects: [
    // Her proje ayrı istemci adresi (belgeleme aralığı); API, web vekiline (127.0.0.1) güvenir (scripts/e2e/run.sh).
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.11' } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.12' } } },
  ],
});
