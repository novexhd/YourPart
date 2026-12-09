/**
 * Mild contrast stretch so faint print and grey scans give the OMR engine a
 * clean black/white image. Values are taken from the page histogram, so pure
 * digital PDFs are hardly touched while washed-out scans gain a lot.
 */
export function stretchContrast(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  const lowTarget = total * 0.002;
  const highTarget = total * 0.998;
  let low = 0;
  let high = 255;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowTarget) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }
  if (high - low < 40) return gray;
  if (low < 8 && high > 247) return gray;
  const scale = 255 / (high - low);
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const mapped = Math.round((v - low) * scale);
    lut[v] = mapped < 0 ? 0 : mapped > 255 ? 255 : mapped;
  }
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) out[i] = lut[gray[i]];
  return out;
}

/** Bilinear upscale, used for low resolution scans (OMR likes a big interline). */
export function upscale(gray, width, height, factor) {
  if (factor <= 1) return [gray, width, height];
  const w2 = Math.round(width * factor);
  const h2 = Math.round(height * factor);
  const out = new Uint8Array(w2 * h2);
  const xRatio = width / w2;
  const yRatio = height / h2;
  for (let y = 0; y < h2; y++) {
    const sy = y * yRatio;
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < w2; x++) {
      const sx = x * xRatio;
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;
      const a = gray[y0 * width + x0];
      const b = gray[y0 * width + x1];
      const c = gray[y1 * width + x0];
      const d = gray[y1 * width + x1];
      const top = a + (b - a) * fx;
      const bottom = c + (d - c) * fx;
      out[y * w2 + x] = Math.round(top + (bottom - top) * fy);
    }
  }
  return [out, w2, h2];
}
