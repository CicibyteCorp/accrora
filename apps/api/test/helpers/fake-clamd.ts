// Sahte clamd (yalnız test): INSTREAM protokolünü konuşur, EICAR deneme dizesini içeren akışı "FOUND" yanıtlar.
// Gerçek zararlı yazılım yoktur; EICAR standart, zararsız deneme dizesidir.
import { createServer, type Server, type Socket } from 'node:net';
import { EICAR } from './app.ts';

export type FakeMode = 'normal' | 'hang' | 'error' | 'close';

export interface FakeClamd {
  port: number;
  mode: FakeMode;
  /** Son akışta alınan baytlar ve ilk komut. */
  last: { command: string; data: Buffer } | null;
  streams: number;
  close(): Promise<void>;
}

export async function startFakeClamd(): Promise<FakeClamd> {
  const state: FakeClamd = { port: 0, mode: 'normal', last: null, streams: 0, close: async () => {} };
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let buf = Buffer.alloc(0);
    let command: string | null = null;
    const chunks: Buffer[] = [];
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (command === null) {
        const nul = buf.indexOf(0);
        if (nul < 0) return;
        command = buf.subarray(0, nul).toString('latin1');
        buf = buf.subarray(nul + 1);
      }
      while (buf.length >= 4) {
        const len = buf.readUInt32BE(0);
        if (len === 0) {
          const data = Buffer.concat(chunks);
          state.last = { command, data };
          state.streams++;
          if (state.mode === 'hang') return;
          if (state.mode === 'close') { socket.destroy(); return; }
          if (state.mode === 'error') { socket.end('INSTREAM size limit exceeded. ERROR\0'); return; }
          socket.end(data.includes(EICAR) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
          return;
        }
        if (buf.length < 4 + len) return;
        chunks.push(Buffer.from(buf.subarray(4, 4 + len)));
        buf = buf.subarray(4 + len);
      }
    });
    socket.on('error', () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  state.port = (server.address() as { port: number }).port;
  state.close = async () => {
    for (const s of sockets) s.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return state;
}
