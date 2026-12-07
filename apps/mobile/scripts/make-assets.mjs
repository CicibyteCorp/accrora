// Uygulama ve mağaza görsellerini web'deki logo işaretinden (terazi, apps/web/components/site/icons.tsx) üretir.
// Bağımlılık yok: çizgiler uzaklık alanıyla yumuşatılır, PNG node:zlib ile yazılır.  Çalıştırma: node scripts/make-assets.mjs
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const NAVY = [11, 18, 32];
const GRADIENT = [[16, 185, 129], [6, 182, 212]]; // --z-a, --z-b

const bowl = (x) => {
  // x-3 → x+3 arası alt yarım daire (24'lük ızgarada), ardından askı noktasına dönüş.
  const arc = Array.from({ length: 25 }, (_, i) => {
    const a = Math.PI - (Math.PI * i) / 24;
    return [x + 3 * Math.cos(a), 14 + 3 * Math.sin(a)];
  });
  return [[x, 7], ...arc, [x, 7]];
};
const LINES = [[[12, 4], [12, 20]], [[7, 20], [17, 20]], [[5, 7], [19, 7]], bowl(5), bowl(19)];

function png(width, height, pixel) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x + 0.5, y + 0.5);
      raw.set([r, g, b, a], y * (width * 4 + 1) + 1 + x * 4);
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const clamp = (v) => Math.max(0, Math.min(1, v));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function segmentDistance(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** İşaretin örtme oranı: merkez (cx,cy), kenar uzunluğu size, 24'lük ızgarada 2.2 kalınlık. */
function mark(cx, cy, size) {
  const k = size / 24;
  return (x, y) => {
    const gx = (x - cx) / k + 12, gy = (y - cy) / k + 12;
    if (gx < -2 || gx > 26 || gy < -2 || gy > 26) return 0;
    let d = Infinity;
    for (const line of LINES) for (let i = 1; i < line.length; i++) d = Math.min(d, segmentDistance(gx, gy, line[i - 1], line[i]));
    return clamp((1.1 - d) * k + 0.5);
  };
}

const roundedSquare = (cx, cy, size, radius) => (x, y) => {
  const qx = Math.abs(x - cx) - (size / 2 - radius), qy = Math.abs(y - cy) - (size / 2 - radius);
  return clamp(0.5 - (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius));
};

const fullIcon = (size) => {
  const m = mark(size / 2, size / 2, size * 0.62);
  return png(size, size, (x, y) => [...mix(mix(GRADIENT[0], GRADIENT[1], (x + y) / (2 * size)), [255, 255, 255], m(x, y)), 255]);
};
const transparentMark = (size, scale) => {
  const m = mark(size / 2, size / 2, size * scale);
  return png(size, size, (x, y) => [255, 255, 255, Math.round(m(x, y) * 255)]);
};
const badge = (size) => {
  const box = roundedSquare(size / 2, size / 2, size, size * 0.3), m = mark(size / 2, size / 2, size * 0.58);
  return png(size, size, (x, y) => [...mix(mix(GRADIENT[0], GRADIENT[1], (x + y) / (2 * size)), [255, 255, 255], m(x, y)), Math.round(box(x, y) * 255)]);
};
const featureGraphic = () => {
  const box = roundedSquare(512, 250, 240, 68), m = mark(512, 250, 150);
  return png(1024, 500, (x, y) => {
    const glow = clamp(1 - Math.hypot(x - 512, y - 250) / 560) * 0.22;
    const background = mix(NAVY, GRADIENT[0], glow);
    const tile = mix(mix(GRADIENT[0], GRADIENT[1], clamp((x + y - 522) / 480)), [255, 255, 255], m(x, y));
    return [...mix(background, tile, box(x, y)), 255];
  });
};

const root = join(import.meta.dirname, '..');
const write = (path, data) => writeFileSync(join(root, path), data);
write('assets/icon.png', fullIcon(1024));
write('assets/adaptive-foreground.png', transparentMark(1024, 0.46));
write('assets/adaptive-monochrome.png', transparentMark(1024, 0.46));
write('assets/splash.png', badge(640));
write('store/icon-512.png', fullIcon(512));
write('store/feature-graphic-1024x500.png', featureGraphic());
