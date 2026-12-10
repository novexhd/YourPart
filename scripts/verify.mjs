/**
 * Headless Prüfung der Kern-Pipeline (ohne Fenster):
 *   - PDF rastern und als PNG schreiben
 *   - MusikXML aus beiden Engines parsen
 *   - Stimmen, Vorschau, Tempowahl und gefiltertes MusicXML prüfen
 *   - Engine-Dateien im Ordner finden
 *
 * Aufruf: bun run verify
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFiumLibrary } from "@hyzyla/pdfium";
import { encodeGrayPng } from "../src/pipeline/png.mjs";
import { stretchContrast } from "../src/pipeline/preprocess.mjs";
import {
  buildFilteredXml,
  buildTempoPlan,
  buildVoices,
  describeTempoMarks,
  parseScore,
  previewNotes,
  readMusicXml,
  scoreSummary,
  tempoDetection,
} from "../src/pipeline/musicxml.mjs";
import { renderMp3 } from "../src/pipeline/render.mjs";
import { enginePaths, engineStatus } from "../src/pipeline/tools.mjs";

const root = process.cwd();
const checks = [];
let failed = 0;

function check(name, detail) {
  checks.push({ name, ok: true, detail });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""}`);
}
function fail(name, error) {
  failed += 1;
  const message = error?.message ?? String(error);
  console.log(`FAIL  ${name} — ${message}`);
}

async function step(name, fn) {
  try {
    check(name, await fn());
  } catch (error) {
    fail(name, error);
  }
}

await step("Engines im Ordner", () => {
  const status = engineStatus(enginePaths(root));
  const missing = Object.entries(status)
    .filter(([, value]) => !value.ok)
    .map(([key]) => key);
  if (missing.length) throw new Error(`fehlt: ${missing.join(", ")}`);
  return "Audiveris, homr, MuseScore";
});

const lib = await PDFiumLibrary.init({
  wasmBinary: new Uint8Array(readFileSync(path.join(root, "node_modules", "@hyzyla", "pdfium", "dist", "pdfium.wasm"))),
});

async function rasterize(pdfRelative, outRelative) {
  const doc = await lib.loadDocument(new Uint8Array(readFileSync(path.join(root, pdfRelative))));
  const pages = doc.getPageCount();
  const page = doc.getPage(0);
  const rendered = await page.render({ scale: 400 / 72, colorSpace: "Gray", render: "bitmap" });
  page.close();
  doc.destroy();
  const gray = stretchContrast(rendered.data);
  const out = path.join(root, outRelative);
  mkdirSync(path.dirname(out), { recursive: true });
  const png = encodeGrayPng(rendered.width, rendered.height, gray);
  writeFileSync(out, png);
  return `${pages} Seite(n), ${rendered.width}×${rendered.height} px, PNG ${Math.round(png.length / 1024)} KB`;
}

await step("PDF rastern (test/melody.pdf)", () => rasterize("test/melody.pdf", ".verify/melody.png"));
await step("PDF rastern (test/long.pdf)", () => rasterize("test/long.pdf", ".verify/long.png"));

const files = ["test/melody.musicxml", "test/long.musicxml", "test/homrrun/input.musicxml"];
for (const file of files) {
  await step(`MusicXML lesen (${file})`, () => {
    const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, file)))));
    const voices = buildVoices(score);
    if (!voices.length) throw new Error("keine Stimmen");
    const notes = voices.reduce((sum, voice) => sum + voice.noteCount, 0);
    if (!notes) throw new Error("keine Noten");
    return `${scoreSummary(score).measures} Takte, ${notes} Noten, ${voices.length} Stimme(n)`;
  });
}

await step("Vorschau, Tempo und Klang", () => {
  const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, "test/homrrun/input.musicxml")))));
  const voice = buildVoices(score)[0];
  const preview = previewNotes(score, voice.id, 96);
  if (!preview.notes.length) throw new Error("leere Vorschau");
  const filtered = buildFilteredXml(score, { voiceId: voice.id, tempo: 96, instrument: "strings" });
  if (!filtered.xml.includes('tempo="96"')) throw new Error("Tempo fehlt im MusicXML");
  if (!filtered.xml.includes("strings.group")) throw new Error("Klang fehlt im MusicXML");
  return `${preview.notes.length} Noten, ${preview.duration.toFixed(1)} s, ${Math.round(filtered.xml.length / 1024)} KB MusicXML`;
});

await step("Unbekannte Stimme fällt zurück", () => {
  const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, "test/melody.musicxml")))));
  const filtered = buildFilteredXml(score, { voiceId: "gibt-es-nicht#9", tempo: null, instrument: "piano" });
  if (filtered.xml.length < 500) throw new Error("zu kurzes Ergebnis");
  return "ok";
});

await step("Ungültiges MusicXML wird abgelehnt", () => {
  try {
    parseScore("<html/>");
  } catch (error) {
    return error.message;
  }
  throw new Error("kein Fehler geworfen");
});

await step("Kaputte ZIP-Datei wird abgelehnt", () => {
  try {
    readMusicXml(new Uint8Array([0x50, 0x4b, 1, 2, 3]));
  } catch {
    return "Fehler geworfen";
  }
  throw new Error("kein Fehler geworfen");
});

await step("Klang sitzt in score-instrument", () => {
  const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, "test/homrrun/input.musicxml")))));
  const voice = buildVoices(score)[0];
  const filtered = buildFilteredXml(score, { voiceId: voice.id, tempo: null, instrument: "strings" });
  const inner = /<score-instrument[^>]*>(?:(?!<\/score-instrument>)[\s\S])*strings\.group/.test(filtered.xml);
  if (!inner) throw new Error("instrument-sound steht nicht in score-instrument");
  if (filtered.xml.includes("<instrument-sound>voice</instrument-sound>")) throw new Error("alter Klang voice ist noch da");
  return "Streicher im Stimmen-Kopf";
});

await step("Tempowechsel und Ritardando", () => {
  const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, "test/homrrun/input.musicxml")))));
  score.marks = [
    { q: 0, bpm: 96, words: "Andante" },
    { q: 16, bpm: null, words: "rit." },
    { q: 32, bpm: 120, words: "" },
  ];
  const plan = buildTempoPlan(score, { tempo: null, keepChanges: true });
  if (plan.length < 6) throw new Error(`zu wenige Stufen (${plan.length})`);
  const beforeMark = plan.filter((point) => point.q > 30 && point.q < 32).pop();
  if (!beforeMark || beforeMark.bpm >= 96) throw new Error("Verlangsamung fehlt");
  const flat = buildTempoPlan(score, { tempo: 90, keepChanges: false });
  if (flat.length !== 1 || flat[0].bpm !== 90) throw new Error("fester Wert überschreibt nicht");
  return `${plan.length} Stufen, rit. bis ${beforeMark.bpm} BPM; fester Wert = 1 Stufe`;
});

await step("Tempo aus Text und Metronom", () => {
  const scoreOf = (direction = "") => {
    const xml =
      '<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Flöte</part-name></score-part></part-list>' +
      '<part id="P1"><measure number="1"><attributes><divisions>1</divisions>' +
      '<time><beats>4</beats><beat-type>4</beat-type></time></attributes>' +
      (direction ? `<direction placement="above"><direction-type>${direction}</direction-type></direction>` : "") +
      '<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note>' +
      "</measure></part></score-partwise>";
    return parseScore(xml);
  };
  const words = (text) => `<words>${text}</words>`;
  const click = (unit, value, dot = false) =>
    `<metronome><beat-unit>${unit}</beat-unit>${dot ? "<beat-unit-dot/>" : ""}<per-minute>${value}</per-minute></metronome>`;
  const cases = [
    [words("Allegro"), 132, "words"],
    [words("Adagio"), 66, "words"],
    [words("Andante"), 82, "words"],
    [words("Allegro ma non troppo"), 116, "words"],
    [words("♩ = 72"), 72, "words"],
    [click("quarter", 96), 96, "mark"],
    [click("half", 60), 120, "mark"],
    [click("eighth", 120), 60, "mark"],
    [click("half", 40, true), 120, "mark"],
    ["", 120, "default"],
  ];
  const found = [];
  for (const [direction, expected, source] of cases) {
    const score = scoreOf(direction);
    const detection = tempoDetection(score);
    if (detection.bpm !== expected) {
      throw new Error(`${direction || "ohne Angabe"}: ${detection.bpm} statt ${expected} BPM`);
    }
    if (detection.source !== source) {
      throw new Error(`${direction || "ohne Angabe"}: Quelle ${detection.source} statt ${source}`);
    }
    found.push(`${detection.bpm}${detection.source === "default" ? "*" : ""}`);
  }
  // The chosen tempo must also reach the preview: 4 quarters at 66 BPM = 3,64 s.
  const adagio = scoreOf(words("Adagio"));
  const voice = buildVoices(adagio)[0];
  const slow = previewNotes(adagio, voice.id, null).duration;
  if (Math.abs(slow - 240 / 66) > 0.05) throw new Error(`Adagio dauert ${slow.toFixed(2)} s statt 3,64 s`);
  const plain = scoreOf();
  const fast = previewNotes(plain, buildVoices(plain)[0].id, null).duration;
  if (Math.abs(fast - 2) > 0.05) throw new Error(`Standard dauert ${fast.toFixed(2)} s statt 2,00 s`);
  return `${found.join(", ")} BPM (* = Startwert); Adagio ${slow.toFixed(2)} s, Standard ${fast.toFixed(2)} s`;
});

await step("Tempowechsel stehen im MusicXML", () => {
  const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, "test/long.musicxml")))));
  const voice = buildVoices(score)[0];
  score.marks = [
    { q: 0, bpm: 100, words: "" },
    { q: 32, bpm: null, words: "rall." },
  ];
  const filtered = buildFilteredXml(score, { voiceId: voice.id, tempo: null, instrument: "piano" });
  const tempos = [...filtered.xml.matchAll(/<sound tempo="(\d+)"\/>/g)].map((m) => Number(m[1]));
  if (tempos.length < 4) throw new Error(`nur ${tempos.length} Tempo-Angaben`);
  if (!(tempos[tempos.length - 1] < tempos[0])) throw new Error("Tempo sinkt nicht");
  const marks = describeTempoMarks(score);
  if (marks.length !== 2) throw new Error("Tempo-Hinweis für die Oberfläche fehlt");
  if (marks[1].measure !== 9) throw new Error(`falsche Taktnummer (${marks[1].measure})`);
  return `${tempos.length} Angaben, ${tempos[0]} → ${tempos[tempos.length - 1]} BPM`;
});

await step("Takte werden auf die Taktart gebracht", () => {
  const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, "test/rhythm.musicxml")))));
  const starts = score.parts[0].measureStarts;
  const expected = [0, 1, 5, 9, 13, 16];
  if (starts.length !== expected.length) throw new Error(`${starts.length} Takte statt ${expected.length}`);
  for (let i = 0; i < expected.length; i++) {
    if (Math.abs(starts[i] - expected[i]) > 0.001) {
      throw new Error(`Takt ${i + 1} startet bei ${starts[i]} statt ${expected[i]}`);
    }
  }
  if (Math.abs(score.endQ - 19) > 0.001) throw new Error(`Stück endet bei ${score.endQ} statt 19 Viertel`);
  const rhythm = scoreSummary(score).rhythm;
  if (rhythm.over !== 2 || rhythm.under !== 1) throw new Error(`gemeldet: ${rhythm.over} zu lang, ${rhythm.under} zu kurz`);
  if (!rhythm.pickup) throw new Error("Auftakt nicht erkannt");
  return `Auftakt + 2 zu lange + 1 zu kurzer Takt, Ende 19 Viertel`;
});

await step("Korrektur steht im MusicXML", () => {
  const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, "test/rhythm.musicxml")))));
  const voice = buildVoices(score)[0];
  const filtered = buildFilteredXml(score, { voiceId: voice.id, tempo: 120, instrument: "piano" });
  if (filtered.fixes.length !== 3) throw new Error(`${filtered.fixes.length} Korrekturen statt 3`);
  const fixed = parseScore(filtered.xml);
  if (fixed.parts[0].measureFixes.length !== 0) throw new Error("Takte sind weiterhin falsch lang");
  if (Math.abs(fixed.endQ - 19) > 0.001) throw new Error(`korrigiertes Stück endet bei ${fixed.endQ}`);
  const widths = fixed.parts[0].barQuarters.map((value) => Number(value.toFixed(2)));
  const wanted = [1, 4, 4, 4, 3, 3];
  if (JSON.stringify(widths) !== JSON.stringify(wanted)) throw new Error(`Taktlängen ${widths.join(", ")}`);
  return `Taktlängen ${widths.join(", ")}`;
});

await step("Teststück klingt in der richtigen Länge", async () => {
  const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, "test/rhythm.musicxml")))));
  const voice = buildVoices(score)[0];
  const filtered = buildFilteredXml(score, { voiceId: voice.id, tempo: 120, instrument: "piano" });
  const dir = mkdtempSync(path.join(os.tmpdir(), "yourpart-fix-"));
  const xmlPath = path.join(dir, "fixed.musicxml");
  writeFileSync(xmlPath, filtered.xml, "utf8");
  try {
    const mp3 = await renderMp3({ paths: enginePaths(root), xmlPath, outPath: path.join(dir, "fixed.mp3") });
    // MuseScore hängt an jede Ausgabe rund 3 s Stille an (gemessen).
    const seconds = (mp3.size * 8) / 192000 - 3;
    if (seconds < 9.2 || seconds > 9.9) throw new Error(`MP3 enthält ${seconds.toFixed(2)} s Musik, erwartet 9,5 s`);
    return `${seconds.toFixed(2)} s Musik (19 Viertel bei 120 BPM)`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await step("Metronom zählt im 3/4-Takt drei Schläge", () => {
  const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, "test/rhythm.musicxml")))));
  const voice = buildVoices(score)[0];
  const filtered = buildFilteredXml(score, { voiceId: voice.id, tempo: 120, instrument: "piano", metronome: true });
  const clickPart = filtered.xml.split('<part id="P99">')[1] ?? "";
  const clicks = (clickPart.match(/<pitch>/g) ?? []).length;
  if (clicks !== 19) throw new Error(`${clicks} Klicks statt 19`);
  return `${clicks} Klicks (Auftakt 1, 4/4 je 4, 3/4 je 3)`;
});

await step("Metronom als zweite Stimme", () => {
  const score = parseScore(readMusicXml(new Uint8Array(readFileSync(path.join(root, "test/homrrun/input.musicxml")))));
  const voice = buildVoices(score)[0];
  const without = buildFilteredXml(score, { voiceId: voice.id, tempo: null, instrument: "piano" });
  const withClick = buildFilteredXml(score, { voiceId: voice.id, tempo: null, instrument: "piano", metronome: true });
  if ((without.xml.match(/<part id=/g) ?? []).length !== 1) throw new Error("Metronom ist immer an");
  if ((withClick.xml.match(/<part id=/g) ?? []).length !== 2) throw new Error("Metronom-Stimme fehlt");
  if (!withClick.xml.includes('id="P99"')) throw new Error("Metronom-Kopf fehlt");
  const clicks = (withClick.xml.match(/<step>C<\/step><octave>6<\/octave>/g) ?? []).length;
  if (clicks < 8) throw new Error(`zu wenige Klicks (${clicks})`);
  return `${clicks} betonte Schläge`;
});

await step("Stimme isoliert das gewählte System", () => {
  const twoStaves =
    '<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Klavier</part-name>' +
    '<score-instrument id="P1-I1"><instrument-name>Klavier</instrument-name><instrument-sound>keyboard.piano</instrument-sound></score-instrument>' +
    '<midi-instrument id="P1-I1"><midi-program>1</midi-program></midi-instrument></score-part></part-list>' +
    '<part id="P1"><measure number="1"><attributes><divisions>1</divisions><staves>2</staves>' +
    '<time><beats>4</beats><beat-type>4</beat-type></time></attributes>' +
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><staff>1</staff></note>' +
    '<backup><duration>4</duration></backup>' +
    '<note><pitch><step>C</step><octave>6</octave></pitch><duration>4</duration><voice>5</voice><staff>2</staff></note>' +
    '</measure></part></score-partwise>';
  const score = parseScore(twoStaves);
  const voices = buildVoices(score);
  if (voices.length !== 2) throw new Error(`nur ${voices.length} Stimme(n) gefunden`);
  const upper = buildFilteredXml(score, { voiceId: voices[0].id, tempo: 100, instrument: "piano" });
  if (upper.xml.includes("<octave>6</octave>")) throw new Error("untere Stimme klingt mit");
  const lower = buildFilteredXml(score, { voiceId: voices[1].id, tempo: 100, instrument: "piano" });
  if (lower.xml.includes("<octave>4</octave>")) throw new Error("obere Stimme klingt mit");
  return "oben und unten getrennt";
});

console.log(`\n${checks.length} Prüfungen bestanden, ${failed} fehlgeschlagen`);
if (failed) process.exitCode = 1;
