// Uçtan uca test için sahte Google (OIDC) sağlayıcısı, yalnız 127.0.0.1. Gerçek Google'a hiçbir istek gitmez.
// Kod apps/api/test/helpers/fake-oidc.ts ile aynıdır (API testleri de onu kullanır). Playwright sonraki kimliği
// POST /__next ile kuyruğa koyar. Kullanım: node fake-oidc.mjs <port>
import { startFakeOidc } from '../../apps/api/test/helpers/fake-oidc.ts';

const port = Number(process.argv[2] ?? 3399);
const fake = await startFakeOidc({ port, clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET });
console.log(`fake oidc on ${fake.issuer}`);
