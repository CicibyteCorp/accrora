// Testler için yerel sahte SMTP sunucusu (smtp-server): STARTTLS, kimlik doğrulama, gelen iletiyi bellekte tutar.
// Sertifikalar her koşuda üretilir; kendinden imzalı test CA'sına yalnız testteki SmtpMailer güvenir.
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { generate } from 'selfsigned';
import { SMTPServer } from 'smtp-server';

export interface TestPki {
  /** Test CA sertifikası (PEM): yalnız testte `ca` olarak verilir. */
  ca: string;
  key: string;
  cert: string;
}

/** Kendinden imzalı bir test CA'sı ve bu CA'nın imzaladığı, verilen adlar için sunucu sertifikası. */
export async function testPki(names: { ip?: string; dns?: string } = { ip: '127.0.0.1' }): Promise<TestPki> {
  const now = Date.now();
  const notBeforeDate = new Date(now - 60_000);
  const notAfterDate = new Date(now + 24 * 60 * 60 * 1000);
  const ca = await generate([{ name: 'commonName', value: 'Accrora Test CA' }], {
    keyType: 'ec', curve: 'P-256', algorithm: 'sha256', notBeforeDate, notAfterDate,
    extensions: [
      { name: 'basicConstraints', cA: true, critical: true },
      { name: 'keyUsage', keyCertSign: true, cRLSign: true, digitalSignature: true, critical: true },
    ],
  });
  const altNames: { type: 2 | 7; value?: string; ip?: string }[] = [];
  if (names.ip) altNames.push({ type: 7, ip: names.ip });
  if (names.dns) altNames.push({ type: 2, value: names.dns });
  const leaf = await generate([{ name: 'commonName', value: names.dns ?? names.ip ?? 'test' }], {
    keyType: 'ec', curve: 'P-256', algorithm: 'sha256', notBeforeDate, notAfterDate,
    ca: { key: ca.private, cert: ca.cert },
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames },
    ],
  });
  return { ca: ca.cert, key: leaf.private, cert: leaf.cert };
}

export interface ReceivedMail {
  from: string;
  to: string[];
  raw: string;
  /** İleti TLS üzerinden mi alındı. */
  secure: boolean;
}

export interface FakeSmtp {
  port: number;
  received: ReceivedMail[];
  /** Kimlik doğrulama denemeleri ve o anda bağlantının TLS olup olmadığı. */
  auths: { user: string; secure: boolean }[];
  close(): Promise<void>;
}

export const SMTP_USER = 'mailer@accrora.test';

/** STARTTLS sunan (veya `starttls: false` ile sunmayan) sahte SMTP sunucusu; yalnız 127.0.0.1. */
export async function startFakeSmtp(options: { pki: TestPki; password: string; starttls?: boolean }): Promise<FakeSmtp> {
  const received: ReceivedMail[] = [];
  const auths: { user: string; secure: boolean }[] = [];
  const server = new SMTPServer({
    secure: false,
    key: options.pki.key,
    cert: options.pki.cert,
    // starttls: false → STARTTLS komutu hiç yok (yalnız gizlemek yetmez: istemci yine dener).
    ...(options.starttls === false ? { disabledCommands: ['STARTTLS'], allowInsecureAuth: true } : {}),
    authMethods: ['PLAIN', 'LOGIN'],
    // Varsayılan: kimlik doğrulama yalnız TLS'ten sonra (allowInsecureAuth kapalı).
    logger: false,
    disableReverseLookup: true,
    size: 1024 * 1024,
    onAuth(auth, session, callback) {
      auths.push({ user: auth.username ?? '', secure: session.secure });
      if (auth.username === SMTP_USER && auth.password === options.password) callback(null, { user: SMTP_USER });
      else callback(new Error('Invalid username or password'));
    },
    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => {
        received.push({
          from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
          to: session.envelope.rcptTo.map((r) => r.address),
          raw: Buffer.concat(chunks).toString('utf8'),
          secure: session.secure,
        });
        callback();
      });
    },
  });
  server.on('error', () => {});
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.server.address() as AddressInfo).port;
  return {
    port, received, auths,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Bağlantıyı kabul edip hiçbir şey yazmayan (veya yalnız karşılama yazıp susan) sunucu: zaman aşımı testleri için. */
export async function startSilentServer(mode: 'no-greeting' | 'greeting-then-silence'): Promise<{ port: number; close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    if (mode === 'greeting-then-silence') socket.write('220 silent.test ESMTP\r\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    }),
  };
}
