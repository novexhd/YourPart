/**
 * Zeichnet das App-Icon: eine einfache Note (Achtel) auf hellem, abgerundetem
 * Feld. Kein Bildbearbeitungsprogramm nötig, alles in JS.
 *
 * Aufruf: bun run scripts/make-icon.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { encodeRgbaPng } from "../src/pipeline/png.mjs";

const PAPER = [244, 239, 228];
const INK = [23, 21, 15];
const ACCENT = [141, 45, 58];

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256];

function inRoundedRect(px, py, radius) {
  const dx = Math.max(radius - px, px - (1 - radius), 0);
  const dy = Math.max(radius - py, py - (1 - radius), 0);
  return Math.hypot(dx, dy) <= radius;
}

function inRotatedEllipse(px, py, cx, cy, rx, ry, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = px - cx;
  const dy = py - cy;
  const u = dx * cos + dy * sin;
  const v = -dx * sin + dy * cos;
  return (u / rx) ** 2 + (v / ry) ** 2 <= 1;
}

function inStem(px, py) {
  const x0 = 0.535;
  const x1 = 0.597;
  const y0 = 0.25;
  const y1 = 0.712;
  const r = 0.032;
  if (py < y0 || py > y1 || px < x0 || px > x1) return false;
  if (py > y0 + r) return true;
  const cx = Math.min(Math.max(px, x0 + r), x1 - r);
  return Math.hypot(px - cx, py - (y0 + r)) <= r;
}

function quad(point, p0, c, p1) {
  const t = point;
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0],
    u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1],
  ];
}

function flagPolygon() {
  const upper = [];
  const lower = [];
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    upper.push(quad(t, [0.56, 0.268], [0.765, 0.318], [0.7, 0.508]));
    lower.push(quad(t, [0.56, 0.332], [0.688, 0.372], [0.65, 0.487]));
  }
  return [...upper, ...lower.reverse()];
}

const FLAG = flagPolygon();

function inPolygon(px, py, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inFlag(px, py) {
  return inPolygon(px, py, FLAG);
}

function draw(size) {
  const pixels = new Uint8Array(size * size * 4);
  const samples = 4;
  const radius = 0.22;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0;
      let ink = 0;
      let accent = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = (x + (sx + 0.5) / samples) / size;
          const py = (y + (sy + 0.5) / samples) / size;
          if (!inRoundedRect(px, py, radius)) continue;
          bg += 1;
          if (inStem(px, py) || inFlag(px, py)) ink += 1;
          else if (inRotatedEllipse(px, py, 0.438, 0.705, 0.147, 0.108, -0.36)) accent += 1;
        }
      }
      const total = samples * samples;
      if (!bg) continue;
      const fInk = ink / bg;
      const fAccent = accent / bg;
      const alpha = bg / total;
      const at = (y * size + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const dark = PAPER[channel] * (1 - fInk) + INK[channel] * fInk;
        pixels[at + channel] = Math.round(dark * (1 - fAccent) + ACCENT[channel] * fAccent);
      }
      pixels[at + 3] = Math.round(alpha * 255);
    }
  }
  return pixels;
}

function makeIco(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((image, index) => {
    const at = 6 + index * 16;
    header[at] = image.size >= 256 ? 0 : image.size;
    header[at + 1] = image.size >= 256 ? 0 : image.size;
    header[at + 2] = 0;
    header[at + 3] = 0;
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(image.png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += image.png.length;
  });
  return Buffer.concat([header, ...images.map((image) => Buffer.from(image.png))]);
}

const assets = path.join(process.cwd(), "assets");
mkdirSync(assets, { recursive: true });
const pngs = new Map();
for (const size of SIZES) pngs.set(size, encodeRgbaPng(size, size, draw(size)));
writeFileSync(path.join(assets, "YourPart.png"), pngs.get(256));
writeFileSync(
  path.join(assets, "YourPart.ico"),
  makeIco(ICON_SIZES.map((size) => ({ size, png: pngs.get(size) }))),
);
console.log(`Icon geschrieben: assets/YourPart.png (256 px), assets/YourPart.ico (${ICON_SIZES.join(", ")})`);
