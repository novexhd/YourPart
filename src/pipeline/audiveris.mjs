import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { audiverisCommand } from "./tools.mjs";

const STEP_ORDER = [
  "LOAD",
  "BINARY",
  "SCALE",
  "GRID",
  "HEADERS",
  "STEM_SEEDS",
  "BEAMS",
  "LEDGERS",
  "HEADS",
  "STEMS",
  "REDUCTION",
  "CUE_BEAMS",
  "TEXTS",
  "MEASURES",
  "CHORDS",
  "CURVES",
  "SYMBOLS",
  "LINKS",
  "RHYTHMS",
  "PAGE",
  "EXPORT",
];

const STEP_LABELS = {
  LOAD: "Seite laden",
  BINARY: "Schwarzweiß trennen",
  SCALE: "Notenzeilen vermessen",
  GRID: "Systeme erkennen",
  HEADERS: "Vorzeichen, Takt, Schlüssel",
  STEM_SEEDS: "Notenhälse",
  BEAMS: "Balken",
  LEDGERS: "Hilfslinien",
  HEADS: "Notenköpfe",
  STEMS: "Hälse verbinden",
  REDUCTION: "Symbole bereinigen",
  CUE_BEAMS: "Stichnoten",
  TEXTS: "Text und Tempo",
  MEASURES: "Takte",
  CHORDS: "Akkorde",
  CURVES: "Bögen",
  SYMBOLS: "Zeichen",
  LINKS: "Zeichen verknüpfen",
  RHYTHMS: "Rhythmus",
  PAGE: "Seite abschließen",
  EXPORT: "MusicXML schreiben",
};

function writePlaylist(pages) {
  const excerpts = pages
    .map((p) => `  <excerpt>\n    <path>${escapeXml(p.file)}</path>\n    <sheets-selection>1</sheets-selection>\n  </excerpt>`)
    .join("\n");
  return `<?xml version="1.0" ?>\n<play-list>\n${excerpts}\n</play-list>\n`;
}

function escapeXml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function findFile(dir, extension) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await findFile(full, extension);
      if (nested) return nested;
    } else if (entry.name.toLowerCase().endsWith(extension)) {
      return full;
    }
  }
  return null;
}

function runAudiverisProcess({ cmd, pages, workDir, onEvent, timeoutMs, step }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd.cmd, [...cmd.args, ...step], {
      cwd: workDir,
      windowsHide: true,
      env: { ...process.env, JAVA_TOOL_OPTIONS: "" },
    });
    let buffer = "";
    const logLines = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Die Notenerkennung hat zu lange gebraucht (Zeitlimit)."));
    }, timeoutMs);

    const handleLine = (line) => {
      const clean = line.replace(/\r/g, "").trimEnd();
      if (!clean) return;
      logLines.push(clean);
      if (logLines.length > 4000) logLines.shift();
      onEvent({ type: "log", message: clean });
      const match = clean.match(/\|\s*(LOAD|BINARY|SCALE|GRID|HEADERS|STEM_SEEDS|BEAMS|LEDGERS|HEADS|STEMS|REDUCTION|CUE_BEAMS|TEXTS|MEASURES|CHORDS|CURVES|SYMBOLS|LINKS|RHYTHMS|PAGE)\b/);
      if (match) {
        const name = match[1];
        onEvent({
          type: "stage",
          stage: name,
          label: STEP_LABELS[name] ?? name,
          index: STEP_ORDER.indexOf(name),
          total: STEP_ORDER.length,
        });
      }
      const exported = clean.match(/exported to (.+\.mxl)/i);
      if (exported) onEvent({ type: "log", message: `MusicXML: ${path.basename(exported[1])}` });
    };

    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) handleLine(line);
    });
    child.stderr.on("data", (chunk) => {
      for (const line of chunk.toString("utf8").split("\n")) handleLine(line);
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (buffer) handleLine(buffer);
      resolve({ code, logLines });
    });
  });
}

/**
 * Transcribe page images with Audiveris. Multi page scores are joined into one
 * compound book via a playlist, so bar numbers, ties and the tempo carry across
 * page breaks instead of producing disconnected single page files.
 */
export async function runAudiveris({ appRoot, paths, pages, workDir, onEvent = () => {}, timeoutMs = 20 * 60 * 1000 }) {
  const cmd = audiverisCommand(paths);
  if (!cmd) {
    throw new Error("Audiveris wurde nicht gefunden. Bitte den Ordner 'engines/audiveris' prüfen.");
  }
  await fs.mkdir(workDir, { recursive: true });
  const outputDir = path.join(workDir, "omr");
  await fs.mkdir(outputDir, { recursive: true });

  let target;
  if (pages.length === 1) {
    onEvent({ type: "stage", stage: "OMR", label: "Noten erkennen", index: 0, total: STEP_ORDER.length });
    target = pages[0].file;
  } else {
    onEvent({ type: "stage", stage: "PLAYLIST", label: `${pages.length} Seiten zu einem Buch verbinden`, index: 0, total: STEP_ORDER.length });
    const playlist = path.join(workDir, "book.xml");
    await fs.writeFile(playlist, writePlaylist(pages), "utf8");
    const build = await runAudiverisProcess({
      cmd,
      pages,
      workDir,
      onEvent,
      timeoutMs,
      step: ["-batch", "-playlist", playlist, "-output", outputDir],
    });
    if (build.code !== 0) {
      throw new Error(`Audiveris konnte das Buch nicht anlegen (Code ${build.code}).`);
    }
    // Audiveris stores the compound book next to the playlist, not in -output.
    const book = (await findFile(workDir, ".omr")) ?? (await findFile(outputDir, ".omr"));
    if (!book) throw new Error("Audiveris hat kein Buch erzeugt. Bitte die Log-Ausgabe prüfen.");
    target = book;
  }

  const result = await runAudiverisProcess({
    cmd,
    pages,
    workDir,
    onEvent,
    timeoutMs,
    step: ["-batch", "-transcribe", "-export", "-output", outputDir, "--", target],
  });

  const mxl = (await findFile(outputDir, ".mxl")) ?? (await findFile(workDir, ".mxl"));
  if (!mxl) {
    const tail = result.logLines.slice(-6).join("\n");
    throw new Error(
      `Audiveris hat keine Noten erkannt.\n${tail || ""}\nTipp: "Scan-Modus" oder eine höhere Auflösung versuchen.`,
    );
  }
  onEvent({ type: "stage", stage: "OMR", label: "Noten erkannt", index: STEP_ORDER.length, total: STEP_ORDER.length });
  return mxl;
}

export { STEP_LABELS };
