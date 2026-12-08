// Google Play Developer Publishing API ile AAB yükleme (K209). Bağımlılık yok; Node 22+.
// Servis hesabı anahtarı yalnız sunucuda durur (~/accrora/secrets/play/service-account.json, 600)
// ve konteynere salt okunur bağlanır. Anahtar, belirteç veya imza hiçbir zaman yazdırılmaz.
//
// Kullanım:
//   node play-upload.mjs check                       kimlik ve izin denetimi (düzenleme açar, siler)
//   node play-upload.mjs upload <aab> <track> <notes.json>
//     notes.json: [{"language":"tr-TR","text":"..."},{"language":"en-US","text":"..."}]
// Ortam: PLAY_SA (anahtar yolu), PLAY_PACKAGE (varsayılan com.cicibyte.accrora)
import { createSign } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const UPLOAD = 'https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications';
const pkg = process.env.PLAY_PACKAGE ?? 'com.cicibyte.accrora';
const TRACKS = new Set(['internal', 'alpha', 'beta', 'production']);

const b64url = (b) => Buffer.from(b).toString('base64url');

async function token() {
  const sa = JSON.parse(readFileSync(process.env.PLAY_SA ?? '/run/secrets/play-sa.json', 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: sa.private_key_id }));
  const body = b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: sa.token_uri, iat: now, exp: now + 600,
  }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(sa.private_key).toString('base64url');
  const res = await fetch(sa.token_uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${body}.${sig}` }),
  });
  const json = await res.json();
  if (!res.ok || typeof json.access_token !== 'string') throw new Error(`belirteç alınamadı: HTTP ${res.status} ${json.error ?? ''}`);
  return json.access_token;
}

async function call(auth, method, url, body, contentType = 'application/json') {
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${auth}`, ...(body === undefined ? {} : { 'content-type': contentType }) },
    body: body === undefined ? undefined : contentType === 'application/json' ? JSON.stringify(body) : body,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url.replace(/\?.*$/, '')}: HTTP ${res.status} ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : {};
}

const [cmd, aab, track, notesFile] = process.argv.slice(2);
const auth = await token();
const edit = await call(auth, 'POST', `${API}/${pkg}/edits`, {});
const base = `${API}/${pkg}/edits/${edit.id}`;
try {
  if (cmd === 'check') {
    const tracks = await call(auth, 'GET', `${base}/tracks`);
    for (const t of tracks.tracks ?? []) {
      console.log(`${t.track}: ${(t.releases ?? []).map((r) => `${r.status} [${(r.versionCodes ?? []).join(',')}]`).join('; ') || '-'}`);
    }
    await call(auth, 'DELETE', base);
    console.log('check ok');
  } else if (cmd === 'upload') {
    if (!TRACKS.has(track)) throw new Error(`geçersiz kanal: ${track}`);
    const notes = JSON.parse(readFileSync(notesFile, 'utf8'));
    if (!Array.isArray(notes) || notes.some((n) => typeof n.language !== 'string' || typeof n.text !== 'string' || n.text.length > 500)) {
      throw new Error('sürüm notları biçimi hatalı');
    }
    console.log(`yükleniyor: ${aab} (${statSync(aab).size} bayt)`);
    const bundle = await call(auth, 'POST', `${UPLOAD}/${pkg}/edits/${edit.id}/bundles?uploadType=media`, readFileSync(aab), 'application/octet-stream');
    console.log(`paket: versionCode ${bundle.versionCode}, sha256 ${bundle.sha256}`);
    await call(auth, 'PUT', `${base}/tracks/${track}`, {
      track,
      releases: [{ versionCodes: [String(bundle.versionCode)], status: 'completed', releaseNotes: notes }],
    });
    const done = await call(auth, 'POST', `${base}:commit`);
    console.log(`işlendi: edit ${done.id}, kanal ${track}, versionCode ${bundle.versionCode}`);
  } else {
    throw new Error('kullanım: check | upload <aab> <track> <notes.json>');
  }
} catch (error) {
  await call(auth, 'DELETE', base).catch(() => {});
  throw error;
}
