import { BrowserWindow, app, dialog, ipcMain, protocol, shell } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAudiveris } from "../src/pipeline/audiveris.mjs";
import { runHomr } from "../src/pipeline/homr.mjs";
import { createJobStore } from "../src/pipeline/jobs.mjs";
import {
  buildFilteredXml,
  buildVoices,
  describeTempoMarks,
  detectedTempo,
  INSTRUMENTS,
  parseScore,
  previewNotes,
  readMusicXml,
  scoreSummary,
} from "../src/pipeline/musicxml.mjs";
import { rasterizePdf } from "../src/pipeline/raster.mjs";
import { renderMp3 } from "../src/pipeline/render.mjs";
import { enginePaths, engineStatus } from "../src/pipeline/tools.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, "..");
const dataRoot = app.isPackaged ? path.resolve(appRoot, "..", "..") : appRoot;
const iconPath = app.isPackaged ? path.join(dataRoot, "YourPart.ico") : path.join(appRoot, "assets", "YourPart.ico");
const paths = enginePaths(appRoot);
const jobs = createJobStore(dataRoot);

protocol.registerSchemesAsPrivileged([
  { scheme: "yourpart", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let mainWindow = null;

function send(event) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("job:event", event);
}

async function readPdfBytes(filePath) {
  const bytes = await fs.readFile(filePath);
  const header = bytes.subarray(0, 5).toString("latin1");
  if (header !== "%PDF-") {
    throw new Error("Bitte eine PDF-Datei wählen. Andere Bildformate werden noch nicht gelesen.");
  }
  return new Uint8Array(bytes);
}

async function recognize({ filePath, engine = "audiveris", dpi = 400, scan = false }) {
  const pdfBytes = await readPdfBytes(filePath);
  const job = await jobs.create(filePath);
  job.engine = engine;
  send({ type: "start", jobId: job.id });
  send({ type: "log", message: `Datei: ${path.basename(filePath)}` });

  // homr reads the PDF itself, so the extra rasterisation is only done for Audiveris.
  const pages = [];
  if (engine !== "homr") {
    const rendered = await rasterizePdf({
      appRoot,
      pdfBytes,
      outDir: job.pagesDir,
      dpi,
      scan,
      onEvent: (event) => send({ ...event, type: "page", message: event.message }),
    });
    pages.push(...rendered);
    send({ type: "log", message: `${pages.length} Seite(n) vorbereitet (${dpi} dpi${scan ? ", Scan-Modus" : ""})` });
  }

  const mxlPath =
    engine === "homr"
      ? await runHomr({ paths, pdfPath: filePath, workDir: path.join(job.dir, "homr"), onEvent: send })
      : await runAudiveris({ appRoot, paths, pages, workDir: job.dir, onEvent: send });

  const xml = readMusicXml(await fs.readFile(mxlPath));
  const score = parseScore(xml);
  job.mxlPath = mxlPath;
  job.score = score;

  const voices = buildVoices(score);
  if (!voices.length) throw new Error("Es wurden keine Noten erkannt.");
  send({ type: "log", message: `${voices.reduce((n, v) => n + v.noteCount, 0)} Noten in ${voices.length} Stimme(n) erkannt` });
  const rhythm = scoreSummary(score).rhythm;
  if (rhythm && (rhythm.over > 0 || rhythm.under > 0)) {
    send({
      type: "log",
      message: `Taktrecht: ${rhythm.over} zu lange und ${rhythm.under} zu kurze Takte werden ausgeglichen (${rhythm.drift > 0 ? "+" : ""}${rhythm.drift} Viertel).`,
    });
  }
  if (rhythm?.pickup) send({ type: "log", message: "Auftakt erkannt." });
  const summary = scoreSummary(score);
  send({
    type: "log",
    message:
      summary.tempoSource === "default"
        ? "Kein Tempo im Notenbild gefunden, 120 BPM als Startwert."
        : `Tempo ${summary.tempo} BPM (${summary.tempoSource === "words" ? `aus \u201e${summary.tempoLabel}\u201c` : "aus der Tempobezeichnung"})`,
  });
  return {
    jobId: job.id,
    voices,
    summary,
    tempo: detectedTempo(score),
    tempoMarks: describeTempoMarks(score),
    instruments: INSTRUMENTS,
  };
}

function getScore(jobId) {
  const job = jobs.get(jobId);
  if (!job?.score) throw new Error("Diese Erkennung ist nicht mehr verfügbar. Bitte die PDF erneut laden.");
  return job;
}

function registerIpc() {
  ipcMain.handle("engines:status", () => engineStatus(paths));

  ipcMain.handle("dialog:open", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Noten-PDF auswählen",
      filters: [{ name: "PDF", extensions: ["pdf"] }],
      properties: ["openFile"],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const filePath = result.filePaths[0];
    const stat = await fs.stat(filePath);
    return { path: filePath, name: path.basename(filePath), size: stat.size };
  });

  ipcMain.handle("ocr:start", async (_event, options) => {
    try {
      return { ok: true, result: await recognize(options) };
    } catch (error) {
      send({ type: "error", message: error?.message ?? String(error) });
      return { ok: false, error: error?.message ?? String(error) };
    }
  });

  ipcMain.handle("score:preview", async (_event, { jobId, voiceId, tempo, keepTempoChanges, ritardando }) => {
    const job = getScore(jobId);
    const preview = previewNotes(job.score, voiceId, tempo, {
      keepChanges: keepTempoChanges !== false,
      ritardando: ritardando !== false,
    });
    const voices = buildVoices(job.score);
    const voice = voices.find((candidate) => candidate.id === voiceId) ?? voices[0];
    return { notes: preview.notes, duration: preview.duration, noteCount: voice?.noteCount ?? 0 };
  });

  ipcMain.handle("score:render", async (_event, { jobId, voiceId, tempo, instrument, unroll, keepTempoChanges, ritardando, metronome }) => {
    try {
      const job = getScore(jobId);
      const filtered = buildFilteredXml(job.score, {
        voiceId,
        tempo,
        instrument,
        unroll,
        keepTempoChanges: keepTempoChanges !== false,
        ritardando: ritardando !== false,
        metronome: metronome === true,
      });
      const xmlPath = path.join(job.dir, "voice.musicxml");
      await fs.writeFile(xmlPath, filtered.xml, "utf8");
      const outPath = path.join(job.dir, `yourpart-${path.basename(job.inputPath, path.extname(job.inputPath))}.mp3`);
      send({
        type: "log",
        message: `MuseScore rendert die MP3 (${filtered.plan.length} Tempo-Stufen${metronome ? ", mit Metronom" : ""}${
          filtered.fixes.length ? `, ${filtered.fixes.length} Takte ausgeglichen` : ""
        }) …`,
      });
      const result = await renderMp3({ paths, xmlPath, outPath, unroll });
      return {
        ok: true,
        path: result.path,
        size: result.size,
        url: `yourpart://audio/?p=${encodeURIComponent(result.path)}`,
      };
    } catch (error) {
      return { ok: false, error: error?.message ?? String(error) };
    }
  });

  ipcMain.handle("file:save", async (_event, { sourcePath, suggestedName }) => {
    const target = await dialog.showSaveDialog(mainWindow, {
      title: "MP3 speichern",
      defaultPath: path.join(app.getPath("downloads"), suggestedName ?? "YourPart.mp3"),
      filters: [{ name: "MP3", extensions: ["mp3"] }],
    });
    if (target.canceled || !target.filePath) return null;
    await fs.copyFile(sourcePath, target.filePath);
    return target.filePath;
  });

  ipcMain.handle("file:reveal", async (_event, filePath) => {
    shell.showItemInFolder(filePath);
    return true;
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 880,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: "#f4efe4",
    title: "YourPart",
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  mainWindow.loadFile(path.join(appRoot, "dist", "ui", "index.html"));
}

async function writeSelftestReport(report) {
  try {
    await fs.mkdir(path.join(dataRoot, "work"), { recursive: true });
    const reportPath = path.join(dataRoot, "work", "selftest.json");
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");
    console.log(`SELFTEST_REPORT=${reportPath}`);
  } catch {
    /* report file is only a convenience */
  }
}

async function runSelftest(args) {
  const fileIndex = args.indexOf("--selftest");
  const filePath = args[fileIndex + 1];
  const engineIndex = args.indexOf("--engine");
  const engine = engineIndex >= 0 ? args[engineIndex + 1] : "audiveris";
  if (!filePath) {
    console.error("usage: YourPart.exe --selftest <pdf> [--engine audiveris|homr]");
    app.exit(2);
    return;
  }
  try {
    const recognized = await recognize({ filePath: path.resolve(filePath), engine, dpi: 400, scan: false });
    const voice = recognized.voices[0];
    const preview = previewNotes(getScore(recognized.jobId).score, voice.id, null);
    const filtered = buildFilteredXml(getScore(recognized.jobId).score, {
      voiceId: voice.id,
      tempo: recognized.tempo,
      instrument: "piano",
    });
    const xmlPath = path.join(getScore(recognized.jobId).dir, "selftest.musicxml");
    await fs.writeFile(xmlPath, filtered.xml, "utf8");
    const mp3 = await renderMp3({
      paths,
      xmlPath,
      outPath: path.join(getScore(recognized.jobId).dir, "selftest.mp3"),
    });
    const report = {
      ok: true,
      engine,
      voices: recognized.voices,
      summary: recognized.summary,
      tempo: recognized.tempo,
      tempoMarks: recognized.tempoMarks,
      notes: preview.notes.length,
      duration: Number(preview.duration.toFixed(2)),
      mp3,
    };
    await writeSelftestReport(report);
    console.log(JSON.stringify(report, null, 2));
    app.exit(0);
  } catch (error) {
    const report = { ok: false, engine, error: error?.message ?? String(error) };
    await writeSelftestReport(report);
    console.error(JSON.stringify(report, null, 2));
    app.exit(1);
  }
}

app.setAppUserModelId("de.yourpart.app");

app.whenReady().then(async () => {
  // The audio element asks for byte ranges when the user seeks, so serve the
  // MP3 ourselves instead of handing the URL to net.fetch.
  protocol.handle("yourpart", async (request) => {
    const url = new URL(request.url);
    const target = url.searchParams.get("p");
    if (!target) return new Response("missing path", { status: 400 });
    const resolved = path.resolve(target);
    const workRoot = path.join(dataRoot, "work") + path.sep;
    if (!resolved.startsWith(workRoot)) return new Response("forbidden", { status: 403 });
    let data;
    try {
      data = await fs.readFile(resolved);
    } catch {
      return new Response("not found", { status: 404 });
    }
    const type = resolved.toLowerCase().endsWith(".mp3") ? "audio/mpeg" : "application/octet-stream";
    const range = request.headers.get("range");
    const match = range ? /bytes=(\d*)-(\d*)/.exec(range) : null;
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1;
      if (start >= data.length || start > end) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${data.length}` } });
      }
      const chunk = data.subarray(start, end + 1);
      return new Response(chunk, {
        status: 206,
        headers: {
          "Content-Type": type,
          "Content-Length": String(chunk.length),
          "Content-Range": `bytes ${start}-${end}/${data.length}`,
          "Accept-Ranges": "bytes",
        },
      });
    }
    return new Response(data, {
      status: 200,
      headers: { "Content-Type": type, "Content-Length": String(data.length), "Accept-Ranges": "bytes" },
    });
  });

  await jobs.cleanupOlderThan(24 * 60 * 60 * 1000);

  if (process.argv.includes("--selftest")) {
    await runSelftest(process.argv);
    return;
  }

  registerIpc();
  createWindow();
  app.on("activate", () => {
    if (!mainWindow) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
