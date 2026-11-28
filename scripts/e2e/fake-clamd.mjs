// Uçtan uca test için sahte clamd (INSTREAM, yalnız 127.0.0.1). EICAR deneme dizesini içeren akışı "FOUND"
// yanıtlar, gerisini "OK". Gerçek zararlı yazılım yoktur. Kullanım: node fake-clamd.mjs <port>
import { createServer } from 'node:net';

const EICAR = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join('');
const port = Number(process.argv[2] ?? 3311);
createServer((socket) => {
  let buf = Buffer.alloc(0);
  let command = null;
  const chunks = [];
  socket.on('error', () => {});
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
        socket.end(command === 'zINSTREAM' && !data.includes(EICAR) ? 'stream: OK\0' : 'stream: Eicar-Test-Signature FOUND\0');
        return;
      }
      if (buf.length < 4 + len) return;
      chunks.push(Buffer.from(buf.subarray(4, 4 + len)));
      buf = buf.subarray(4 + len);
    }
  });
}).listen(port, '127.0.0.1');
