import fs from "node:fs/promises";
import path from "node:path";
import { PDFiumLibrary } from "@hyzyla/pdfium";
import { encodeGrayPng } from "./png.mjs";
import { stretchContrast, upscale } from "./preprocess.mjs";

let libraryPromise = null;

async function getPdfium(appRoot) {
  if (!libraryPromise) {
    const wasmPath = path.join(appRoot, "node_modules", "@hyzyla", "pdfium", "dist", "pdfium.wasm");
    const wasm = await fs.readFile(wasmPath);
    libraryPromise = PDFiumLibrary.init({ wasmBinary: new Uint8Array(wasm) });
  }
  return libraryPromise;
}

/**
 * Render every PDF page to a grayscale PNG. 72 dpi is the PDF base, so a scale
 * of dpi/72 gives real pixels; digital scores stay sharp because PDFium draws
 * the vectors at that resolution instead of interpolating a bitmap.
 */
export async function rasterizePdf({ appRoot, pdfBytes, outDir, dpi = 400, scan = false, onEvent = () => {} }) {
  const lib = await getPdfium(appRoot);
  const doc = await lib.loadDocument(new Uint8Array(pdfBytes));
  const count = doc.getPageCount();
  if (!count) {
    doc.destroy();
    throw new Error("Das PDF enthält keine Seiten.");
  }
  const pages = [];
  for (let i = 0; i < count; i++) {
    onEvent({ type: "page", page: i + 1, count, message: `Seite ${i + 1} von ${count} rastern` });
    const page = doc.getPage(i);
    const rendered = await page.render({ scale: dpi / 72, colorSpace: "Gray", render: "bitmap" });
    page.close();
    let gray = stretchContrast(rendered.data);
    let width = rendered.width;
    let height = rendered.height;
    if (scan) {
      const factor = width < 1600 ? 2 : 1.5;
      const [g, w, h] = upscale(gray, width, height, factor);
      gray = g;
      width = w;
      height = h;
    }
    const file = path.join(outDir, `page-${String(i + 1).padStart(3, "0")}.png`);
    await fs.writeFile(file, encodeGrayPng(width, height, gray));
    pages.push({ file, page: i + 1, width, height });
  }
  doc.destroy();
  return pages;
}
