import { unzipSync, strFromU8 } from "fflate";
import { XMLBuilder, XMLParser } from "fast-xml-parser";

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  ignoreDeclaration: true,
  processEntities: true,
});

const builder = new XMLBuilder({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  format: false,
  suppressEmptyNode: true,
});

const META_KEYS = new Set([":@", "#text", "#comment", "#cdata"]);
const STEP_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const CLEF_LABELS = { G: "Violin", F: "Bass", C: "Alt", TAB: "Tabulatur", PERCUSSION: "Perkussion" };

export const INSTRUMENTS = [
  { id: "piano", label: "Klavier", sound: "keyboard.piano", program: 1 },
  { id: "strings", label: "Streicher", sound: "strings.group", program: 49 },
  { id: "flute", label: "Flöte", sound: "wind.flutes.flute", program: 74 },
  { id: "guitar", label: "Gitarre", sound: "plucked.guitar", program: 25 },
  { id: "glockenspiel", label: "Glockenspiel", sound: "pitched-percussion.glockenspiel", program: 10 },
  { id: "organ", label: "Orgel", sound: "keyboard.organ.drawbar", program: 20 },
];

function tagOf(node) {
  for (const key of Object.keys(node)) if (!META_KEYS.has(key)) return key;
  return null;
}

function kidsOf(node) {
  const tag = tagOf(node);
  return tag ? node[tag] : [];
}

function attrOf(node, name) {
  const meta = node[":@"];
  return meta ? meta["@_" + name] : undefined;
}

function textOf(node) {
  if (!node) return "";
  const kids = kidsOf(node);
  if (!Array.isArray(kids)) return "";
  for (const kid of kids) {
    if (typeof kid["#text"] === "string") return kid["#text"].trim();
  }
  return "";
}

function childNamed(node, name) {
  const kids = kidsOf(node);
  if (!Array.isArray(kids)) return null;
  return kids.find((kid) => tagOf(kid) === name) ?? null;
}

function findDeep(node, name, out = []) {
  const kids = kidsOf(node);
  if (!Array.isArray(kids)) return out;
  for (const kid of kids) {
    if (tagOf(kid) === name) out.push(kid);
    findDeep(kid, name, out);
  }
  return out;
}

function setText(node, value) {
  const tag = tagOf(node);
  node[tag] = [{ "#text": value }];
}

function emptyNode(name, attrs) {
  const node = { [name]: [] };
  if (attrs) node[":@"] = attrs;
  return node;
}

/** Read a .mxl (zip) or plain MusicXML file into a string. */
export function readMusicXml(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const isZip = u8[0] === 0x50 && u8[1] === 0x4b;
  if (!isZip) return strFromU8(u8);
  const files = unzipSync(u8);
  let root = null;
  if (files["META-INF/container.xml"]) {
    const container = strFromU8(files["META-INF/container.xml"]);
    const match = container.match(/full-path="([^"]+)"/);
    if (match && files[match[1]]) root = match[1];
  }
  if (!root) {
    root = Object.keys(files).find((k) => k.toLowerCase().endsWith(".xml") && !k.startsWith("META-INF")) ?? null;
  }
  if (!root) throw new Error("In der MusicXML-Datei wurde keine Notendatei gefunden.");
  return strFromU8(files[root]);
}

function readNote(node, divisions) {
  const kids = kidsOf(node);
  const tagNames = kids.map(tagOf);
  const isChord = tagNames.includes("chord");
  const isGrace = tagNames.includes("grace");
  const isRest = tagNames.includes("rest");
  const durationNode = kids.find((k) => tagOf(k) === "duration");
  const durationDiv = durationNode ? Number(textOf(durationNode)) || 0 : 0;
  const pitchNode = kids.find((k) => tagOf(k) === "pitch");
  let midi = null;
  if (pitchNode) {
    const step = textOf(childNamed(pitchNode, "step")).toUpperCase();
    const octave = Number(textOf(childNamed(pitchNode, "octave")) || 4);
    const alterText = textOf(childNamed(pitchNode, "alter"));
    const alter = alterText ? Number(alterText) : 0;
    const semitone = STEP_SEMITONES[step];
    if (semitone !== undefined) midi = 12 * (octave + 1) + semitone + (Number.isFinite(alter) ? alter : 0);
  }
  const staffNode = kids.find((k) => tagOf(k) === "staff");
  const staff = staffNode ? Number(textOf(staffNode)) || 1 : 1;
  const voiceNode = kids.find((k) => tagOf(k) === "voice");
  const voice = voiceNode ? textOf(voiceNode) || "1" : "1";
  const tieTypes = kids.filter((k) => tagOf(k) === "tie").map((k) => attrOf(k, "type") ?? "");
  return { isChord, isGrace, isRest, durationDiv, midi, staff, voice, tieTypes, node };
}

const BEAT_UNIT_QUARTERS = {
  maxima: 32,
  long: 16,
  breve: 8,
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  "16th": 0.25,
  "32nd": 0.125,
  "64th": 0.0625,
};

/** Length of one beat in quarter notes, with dots ("half." = 3 quarters). */
function beatLength(unit, dots = 0) {
  const base = BEAT_UNIT_QUARTERS[String(unit ?? "quarter").trim().toLowerCase()] ?? 1;
  let factor = 1;
  let add = 0.5;
  for (let i = 0; i < dots; i++) {
    factor += add;
    add /= 2;
  }
  return base * factor;
}

/**
 * Tempo marks as quarter notes per minute. A metronome mark counts its own beat
 * ("half = 60" is 120 BPM, "eighth = 120" is 60 BPM).
 */
function readTempoFromDirection(node) {
  const soundNodes = findDeep(node, "sound");
  for (const sound of soundNodes) {
    const tempo = attrOf(sound, "tempo");
    if (tempo) {
      const value = Number(tempo);
      if (Number.isFinite(value) && value > 0) return Math.round(value);
    }
  }
  const metronomes = findDeep(node, "metronome");
  for (const metronome of metronomes) {
    const perMinute = childNamed(metronome, "per-minute");
    if (!perMinute) continue;
    const value = Number(textOf(perMinute));
    if (!Number.isFinite(value) || value <= 0) continue;
    const unit = textOf(childNamed(metronome, "beat-unit")) || "quarter";
    const dots = findDeep(metronome, "beat-unit-dot").length;
    return Math.round(value * beatLength(unit, dots));
  }
  return null;
}

// Italian and German tempo words with their usual BPM. Longer phrases come first.
const TEMPO_WORDS = [
  [/allegro\s+(?:molto|assai|vivace|con\s+brio|con\s+fuoco)/, 144],
  [/allegro\s+(?:ma\s+)?non\s+troppo|allegro\s+ma\s+non\s+tanto/, 120],
  [/allegro\s+moderato/, 116],
  [/\ballegro\b/, 132],
  [/\ballegretto\b/, 112],
  [/\bvivacissimo\b/, 168],
  [/\bvivace\b/, 148],
  [/\bprestissimo\b/, 200],
  [/\bpresto\b/, 176],
  [/\bandante\s+moderato\b/, 92],
  [/\bandantino\b/, 88],
  [/\bandante\b/, 82],
  [/\badagietto\b/, 72],
  [/\badagio\b/, 66],
  [/\blarghissimo\b/, 24],
  [/\blarghetto\b/, 60],
  [/\blargo\s+assai\b/, 44],
  [/\blargo\b/, 50],
  [/\blento\b/, 54],
  [/\bgrave\b/, 40],
  [/\bmoderato\b/, 104],
  [/\btempo\s+di\s+marcia\b|\bmarcia\b/, 100],
  [/\bmaestoso\b/, 84],
  [/\bcomodo\b|\bcommodo\b/, 88],
  [/\blangsam\b/, 60],
  [/\bmäßig\b|\bmaessig\b/, 88],
  [/\blebhaft\b/, 120],
  [/\brasch\b/, 132],
  [/\bschnell\b/, 140],
  [/\bgetragen\b/, 72],
  [/\bfeierlich\b/, 66],
  [/\bbewegt\b/, 100],
];

function applyTempoWords(bpm, text) {
  let value = bpm;
  if (/\bnon\s+troppo\b|\bma\s+non\s+tanto\b/.test(text)) value += (100 - value) * 0.2;
  if (/\bmolto\b|\bassai\b|\bdi\s+molto\b/.test(text)) value += (value - 100) * 0.12;
  if (/(?:\bun\s+poco\b|\bpochetto\b|\bpoco\b)/.test(text) && !/poco\s+a\s+poco/.test(text)) {
    value += (100 - value) * 0.25;
  }
  return Math.round(value);
}

/**
 * Tempo from a text mark: a number ("q = 72", "M.M. 84", "90 BPM") or a word
 * like "Allegro". Unknown text ("rit.", "dolce") gives null, so the plan
 * keeps it as a change mark instead of a fixed tempo.
 */
function tempoFromWords(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const unitName = /[♪♫]/.test(raw)
    ? "eighth"
    : /𝅗𝅥/.test(raw)
      ? "half"
      : /𝅘𝅥𝅯/.test(raw)
        ? "16th"
        : /♩/.test(raw)
          ? "quarter"
          : "quarter";
  const dots = /\.\s*(?:=|\d)/.test(raw) || /\bdotted\b/.test(lower) ? 1 : 0;
  const numeric =
    raw.match(/(?:=|\bm\.?\s?m\.?|\bbpm\b|\btempo\b)\s*[:=]?\s*(\d{2,3})\b/i) ??
    raw.match(/\b(\d{2,3})\s*(?:bpm)\b/i);
  if (numeric) {
    const value = Number(numeric[1]);
    if (value >= 20 && value <= 300) return Math.round(value * beatLength(unitName, dots));
  }
  for (const [pattern, bpm] of TEMPO_WORDS) {
    if (pattern.test(lower)) return applyTempoWords(bpm, lower);
  }
  return null;
}

/** "3", "3+2" and "2+3" are all valid MusicXML beat counts. */
function parseTimeBeats(text) {
  const parts = String(text ?? "")
    .split("+")
    .map((value) => Number(value.trim()));
  if (!parts.length || parts.some((value) => !Number.isFinite(value) || value <= 0)) return null;
  return parts.reduce((sum, value) => sum + value, 0);
}

function readPart(partNode, name) {
  const measures = kidsOf(partNode).filter((k) => tagOf(k) === "measure");
  let divisions = 1;
  let beats = 4;
  let beatType = 4;
  let keyFifths = 0;
  let clefSign = "G";
  let clefLine = 2;
  const staves = new Set();
  const notes = [];
  const tempos = [];
  const marks = [];
  const measureStarts = [];
  const barQuarters = [];
  const nominalQuarters = [];
  const measureDivisions = [];
  const measureBeats = [];
  const measureBeatTypes = [];
  const measureFixes = [];
  let pickup = false;
  let measureStartQ = 0;

  for (const measure of measures) {
    measureStarts.push(measureStartQ);
    const measureIndex = measureStarts.length;
    const notesStart = notes.length;
    let cursor = 0;
    let maxCursor = 0;
    let maxVoice = "1";
    let maxStaff = 1;
    let lastVoice = "1";
    let lastStaff = 1;
    let lastStart = 0;
    for (const element of kidsOf(measure)) {
      const tag = tagOf(element);
      if (tag === "attributes") {
        for (const attribute of kidsOf(element)) {
          const attrTag = tagOf(attribute);
          if (attrTag === "divisions") {
            const value = Number(textOf(attribute));
            if (value > 0) divisions = value;
          } else if (attrTag === "time") {
            const b = parseTimeBeats(textOf(childNamed(attribute, "beats")));
            const bt = Number(textOf(childNamed(attribute, "beat-type")));
            if (b && bt > 0) {
              beats = b;
              beatType = bt;
            }
          } else if (attrTag === "key") {
            const fifths = Number(textOf(childNamed(attribute, "fifths")));
            if (Number.isFinite(fifths)) keyFifths = fifths;
          } else if (attrTag === "clef") {
            const sign = textOf(childNamed(attribute, "sign"));
            const line = Number(textOf(childNamed(attribute, "line")));
            if (sign) clefSign = sign;
            if (line) clefLine = line;
          } else if (attrTag === "staves") {
            const count = Number(textOf(attribute));
            for (let s = 1; s <= (Number.isFinite(count) ? count : 1); s++) staves.add(s);
          }
        }
      } else if (tag === "direction") {
        const marked = readTempoFromDirection(element);
        const words = findDeep(element, "words")
          .map((node) => textOf(node))
          .filter(Boolean)
          .join(" ")
          .trim();
        // Many OMR files carry only the printed word ("Allegro") and no
        // <sound tempo>. Read the word too, or the tempo stays at the default.
        const spoken = marked === null && words ? tempoFromWords(words) : null;
        const tempo = marked ?? spoken;
        const q = measureStartQ + cursor / divisions;
        if (tempo) tempos.push({ q, bpm: tempo });
        if (tempo || words) {
          marks.push({ q, bpm: tempo ?? null, words, source: marked !== null ? "mark" : spoken ? "words" : null });
        }
      } else if (tag === "sound") {
        const tempo = Number(attrOf(element, "tempo"));
        if (Number.isFinite(tempo) && tempo > 0) {
          const q = measureStartQ + cursor / divisions;
          tempos.push({ q, bpm: tempo });
          marks.push({ q, bpm: tempo, words: "", source: "mark" });
        }
      } else if (tag === "note") {
        const note = readNote(element, divisions);
        const startDiv = note.isChord ? lastStart : cursor;
        if (!note.isChord) lastStart = cursor;
        if (!note.isChord && !note.isGrace) cursor += note.durationDiv;
        lastVoice = note.voice;
        lastStaff = note.staff;
        if (cursor > maxCursor) {
          maxCursor = cursor;
          maxVoice = note.voice;
          maxStaff = note.staff;
        }
        if (note.isRest) continue;
        if (note.midi === null) continue;
        notes.push({
          q: measureStartQ + startDiv / divisions,
          durQ: note.durationDiv / divisions,
          midi: note.midi,
          staff: note.staff,
          voice: note.voice,
          tieStart: note.tieTypes.includes("start"),
          tieStop: note.tieTypes.includes("stop"),
        });
        staves.add(note.staff);
      } else if (tag === "backup") {
        const duration = Number(textOf(childNamed(element, "duration")));
        if (Number.isFinite(duration)) cursor -= duration;
        if (cursor < 0) cursor = 0;
      } else if (tag === "forward") {
        const duration = Number(textOf(childNamed(element, "duration")));
        if (Number.isFinite(duration)) cursor += duration;
        if (cursor > maxCursor) {
          maxCursor = cursor;
          maxVoice = lastVoice;
          maxStaff = lastStaff;
        }
      }
    }
    if (staves.size === 0) staves.add(1);
    const nominal = beats * (4 / beatType);
    const actual = maxCursor / divisions;
    // A short first measure is an anacrusis (pickup): keep its real length.
    const isPickup = measureIndex === 1 && actual > 0.001 && actual < nominal - 0.01;
    if (isPickup) pickup = true;
    const barLength = isPickup ? actual : nominal;
    if (!isPickup && actual > 0.001 && Math.abs(actual - nominal) > 0.01) {
      measureFixes.push({ measure: measureIndex, expected: nominal, actual });
    }
    const barEnd = measureStartQ + barLength;
    // Notes that start past the bar line are OMR leftovers: drop them and
    // shorten the last note that crosses the bar, so the preview keeps time.
    for (let i = notes.length - 1; i >= notesStart; i--) {
      const note = notes[i];
      if (note.q >= barEnd - 0.001) {
        notes.splice(i, 1);
        continue;
      }
      if (note.q + note.durQ > barEnd) note.durQ = Math.max(0.05, barEnd - note.q);
    }
    barQuarters.push(barLength);
    nominalQuarters.push(nominal);
    measureDivisions.push(divisions);
    measureBeats.push(beats);
    measureBeatTypes.push(beatType);
    measureStartQ += barLength;
  }

  notes.sort((a, b) => a.q - b.q || a.staff - b.staff);
  return {
    name,
    node: partNode,
    divisions,
    staves: [...staves].sort((a, b) => a - b),
    notes,
    tempos,
    marks,
    measureStarts,
    barQuarters,
    nominalQuarters,
    measureDivisions,
    measureBeats,
    measureBeatTypes,
    measureFixes,
    pickup,
    beats,
    beatType,
    keyFifths,
    clef: `${clefSign}${clefLine}`,
    measureCount: measures.length,
    endQ: measureStartQ,
  };
}

function markRank(mark) {
  if (mark.source === "mark" || (Number.isFinite(mark.bpm) && !mark.words)) return 0;
  if (Number.isFinite(mark.bpm) && mark.bpm > 0) return 1;
  return 2;
}

/** Keep one mark per position; a printed tempo mark wins over a text mark. */
function dedupeMarks(marks) {
  const out = [];
  for (const mark of marks) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.q - mark.q) < 0.001) {
      if (markRank(mark) < markRank(last)) out[out.length - 1] = mark;
      continue;
    }
    out.push(mark);
  }
  return out;
}

/** Parse MusicXML into parts, notes, tempo map and score metadata. */
export function parseScore(xml) {
  const tree = parser.parse(xml);
  const root = tree.find((node) => tagOf(node) === "score-partwise");
  if (!root) {
    if (tree.some((node) => tagOf(node) === "score-timewise")) {
      throw new Error("MusicXML im 'timewise'-Format wird nicht unterstützt.");
    }
    throw new Error("Das ist keine gültige MusicXML-Datei.");
  }
  const rootKids = kidsOf(root);
  const partList = rootKids.find((node) => tagOf(node) === "part-list");
  const names = new Map();
  if (partList) {
    for (const scorePart of findDeep(partList, "score-part")) {
      const id = attrOf(scorePart, "id");
      const nameNode = childNamed(scorePart, "part-name");
      if (id) names.set(id, nameNode ? textOf(nameNode) : id);
    }
  }
  const partNodes = rootKids.filter((node) => tagOf(node) === "part");
  if (!partNodes.length) throw new Error("Die Notendatei enthält keine Stimmen.");
  const parts = partNodes.map((node) => readPart(node, names.get(attrOf(node, "id")) ?? attrOf(node, "id")));
  const tempos = parts.flatMap((part) => part.tempos).sort((a, b) => a.q - b.q);
  const marks = dedupeMarks(parts.flatMap((part) => part.marks).sort((a, b) => a.q - b.q));
  const first = parts[0];
  return {
    tree,
    root,
    parts,
    tempos,
    marks,
    timeSignature: `${first.beats}/${first.beatType}`,
    keyFifths: first.keyFifths,
    measureCount: first.measureCount,
    endQ: Math.max(...parts.map((part) => part.endQ)),
  };
}

const clampBpm = (value) => Math.min(300, Math.max(20, Math.round(value)));

function quartersPerMeasure(score) {
  const part = score.parts[0];
  if (!part) return 4;
  const first = part.nominalQuarters?.[0];
  if (Number.isFinite(first) && first > 0) return first;
  return (part.beats * 4) / part.beatType;
}

/** Nominal bar length at a given quarter position (follows time changes). */
function barQuartersAt(score, quarter) {
  const part = score.parts[0];
  if (!part) return 4;
  const starts = part.measureStarts ?? [];
  let index = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= quarter + 0.001) index = i;
  const width = part.nominalQuarters?.[index];
  return Number.isFinite(width) && width > 0 ? width : quartersPerMeasure(score);
}

const SLOW_WORDS = /\b(rit\b|rit\.|ritard\w*|rall\.?|riten\w*|slentando|calando|smorzando|morendo|langsamer)\b/i;
const FAST_WORDS = /\b(accel\w*|string\w*|strig\w*|più mosso|piu mosso|affrettando|schneller)\b/i;
const BACK_WORDS = /\b(a tempo|tempo i\b|tempo primo|im tempo)\b/i;

/**
 * Tempo for every beat. Uses the recognised marks and adds a smooth ramp for
 * "rit." / "accel.". A fixed tempo replaces the whole map.
 */
export function buildTempoPlan(score, { tempo = null, keepChanges = true, ritardando = true } = {}) {
  const base = clampBpm(tempo ?? detectedTempo(score));
  if (!keepChanges) return [{ q: 0, bpm: base }];
  const marks = (score.marks ?? []).filter((mark) => Number.isFinite(mark.q)).sort((a, b) => a.q - b.q);
  const points = [];
  let current = base;
  let index = 0;
  if (!marks.length || marks[0].q > 0.01) points.push({ q: 0, bpm: base });
  while (index < marks.length) {
    const mark = marks[index];
    const bpm = Number.isFinite(mark.bpm) && mark.bpm > 0 ? clampBpm(mark.bpm) : null;
    if (bpm) {
      current = bpm;
      points.push({ q: mark.q, bpm });
      index += 1;
      continue;
    }
    const words = mark.words ?? "";
    if (BACK_WORDS.test(words)) {
      current = base;
      points.push({ q: mark.q, bpm: base });
      index += 1;
      continue;
    }
    const slow = SLOW_WORDS.test(words);
    const fast = FAST_WORDS.test(words);
    if ((!slow && !fast) || !ritardando) {
      index += 1;
      continue;
    }
    const bar = barQuartersAt(score, mark.q);
    const next = marks.slice(index + 1).find((candidate) => candidate.q > mark.q + 0.01);
    const span = Math.max(bar, Math.min(next ? next.q - mark.q : bar * 2, bar * 4));
    const factor = slow ? 0.65 : 1.3;
    const steps = Math.max(2, Math.min(32, Math.round(span * 2)));
    for (let step = 1; step <= steps; step++) {
      const share = step / steps;
      points.push({ q: mark.q + span * share, bpm: clampBpm(current * (1 + (factor - 1) * share)) });
    }
    current = clampBpm(current * factor);
    index += 1;
  }
  points.sort((a, b) => a.q - b.q);
  const clean = [];
  for (const point of points) {
    const last = clean[clean.length - 1];
    if (last && Math.abs(last.q - point.q) < 0.001) clean[clean.length - 1] = point;
    else clean.push(point);
  }
  if (!clean.length) clean.push({ q: 0, bpm: base });
  return clean;
}

export function tempoAt(points, quarter) {
  let bpm = points[0]?.bpm ?? 120;
  for (const point of points) {
    if (point.q > quarter + 0.001) break;
    bpm = point.bpm;
  }
  return bpm;
}

/** Short list of the tempo marks for the UI. */
export function describeTempoMarks(score) {
  const starts = score.parts[0]?.measureStarts ?? [];
  const out = [];
  const seen = new Set();
  for (const mark of score.marks ?? []) {
    let measure = 1;
    while (measure < starts.length && starts[measure] <= mark.q + 0.001) measure += 1;
    const label = mark.words ? mark.words : Number.isFinite(mark.bpm) ? `${Math.round(mark.bpm)} BPM` : "";
    if (!label) continue;
    // The same mark appears in every part of the score: keep it once.
    const key = `${measure}|${label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ measure, label });
  }
  return out.slice(0, 40);
}

function buildTempoMap(tempos, fallback = 120) {
  const points = tempos.length ? tempos : [{ q: 0, bpm: fallback }];
  return (quarter) => {
    let seconds = 0;
    let lastQ = 0;
    let bpm = points[0].bpm;
    for (const point of points) {
      if (point.q >= quarter) break;
      if (point.q > lastQ) {
        seconds += ((point.q - lastQ) * 60) / bpm;
        lastQ = point.q;
      }
      if (point.bpm > 0) bpm = point.bpm;
    }
    if (quarter > lastQ) seconds += ((quarter - lastQ) * 60) / bpm;
    return seconds;
  };
}

/** First real tempo of the score and where it came from. */
export function tempoDetection(score) {
  const marks = (score.marks ?? [])
    .filter((mark) => Number.isFinite(mark.q) && Number.isFinite(mark.bpm) && mark.bpm > 0)
    .sort((a, b) => a.q - b.q);
  const first = marks[0];
  if (first) {
    const bpm = Math.round(first.bpm);
    return { bpm, source: first.source ?? (first.words ? "words" : "mark"), label: first.words || `${bpm} BPM` };
  }
  return { bpm: 120, source: "default", label: "Standard 120 BPM" };
}

export function detectedTempo(score) {
  return tempoDetection(score).bpm;
}

/** One selectable voice per staff; a piano part yields "oben" and "unten". */
export function buildVoices(score) {
  const voices = [];
  for (const part of score.parts) {
    for (const staff of part.staves) {
      const notes = part.notes.filter((note) => note.staff === staff);
      if (!notes.length && part.staves.length > 1 && staff > 1) continue;
      const staffLabel =
        part.staves.length > 1 ? (staff === 1 ? "oben" : staff === part.staves.length ? "unten" : `System ${staff}`) : "";
      const clef = part.staves.length > 1 ? "" : ` · ${CLEF_LABELS[part.clef[0]] ?? part.clef}`;
      voices.push({
        id: `${attrOf(part.node, "id")}#${staff}`,
        partId: attrOf(part.node, "id"),
        staff,
        name: part.name,
        label: staffLabel ? `${part.name} (${staffLabel})` : `${part.name}${clef}`,
        noteCount: notes.length,
      });
    }
  }
  return voices;
}

function voiceParts(score, voiceId) {
  const [partId, staffText] = String(voiceId).split("#");
  const staff = Number(staffText) || 1;
  const part = score.parts.find((candidate) => attrOf(candidate.node, "id") === partId) ?? score.parts[0];
  return { part, staff, partId: attrOf(part.node, "id") };
}

export function previewNotes(score, voiceId, tempoOverride, { keepChanges = true, ritardando = true } = {}) {
  const { part, staff } = voiceParts(score, voiceId);
  const tempoMap = buildTempoMap(
    buildTempoPlan(score, { tempo: tempoOverride, keepChanges, ritardando }),
    detectedTempo(score),
  );
  const notes = part.notes
    .filter((note) => note.staff === staff)
    .map((note) => ({
      s: tempoMap(note.q),
      d: Math.max(0.05, tempoMap(note.q + note.durQ) - tempoMap(note.q)),
      p: note.midi,
    }));
  const duration = notes.reduce((max, note) => Math.max(max, note.s + note.d), 0);
  return { notes, duration };
}

function tempoDirection(bpm) {
  return {
    direction: [
      {
        "direction-type": [
          {
            metronome: [
              { "beat-unit": [{ "#text": "quarter" }] },
              { "per-minute": [{ "#text": String(bpm) }] },
            ],
          },
        ],
      },
      { sound: [], ":@": { "@_tempo": String(bpm) } },
    ],
    ":@": { "@_placement": "above" },
  };
}

function noteTypeFor(quarters) {
  const table = { 4: "whole", 3: "half", 2: "half", 1.5: "quarter", 1: "quarter", 0.5: "eighth", 0.25: "16th", 0.125: "32nd" };
  return table[quarters] ?? "quarter";
}

const DURATION_SHAPES = [
  [4, "whole", false],
  [3, "half", true],
  [2, "half", false],
  [1.5, "quarter", true],
  [1, "quarter", false],
  [0.75, "eighth", true],
  [0.5, "eighth", false],
  [0.375, "16th", true],
  [0.25, "16th", false],
  [0.1875, "32nd", true],
  [0.125, "32nd", false],
  [0.0625, "64th", false],
];

function shapeNodes(durationDiv, divisions) {
  const quarters = durationDiv / divisions;
  const match = DURATION_SHAPES.find(([value]) => Math.abs(value - quarters) < 1e-6);
  if (!match) return [];
  const nodes = [{ type: [{ "#text": match[1] }] }];
  if (match[2]) nodes.push({ dot: [] });
  return nodes;
}

/** Set a note duration and keep <type>/<dot> in line with it. */
function setNoteShape(note, durationDiv, divisions) {
  const kids = kidsOf(note);
  const durationNode = kids.find((kid) => tagOf(kid) === "duration");
  if (durationNode) setText(durationNode, String(durationDiv));
  for (let i = kids.length - 1; i >= 0; i--) {
    const tag = tagOf(kids[i]);
    if (tag === "type" || tag === "dot") kids.splice(i, 1);
  }
  const shapes = shapeNodes(durationDiv, divisions);
  if (!shapes.length) return;
  let at = kids.findIndex((kid) => tagOf(kid) === "duration");
  if (at < 0) at = kids.length - 1;
  kids.splice(at + 1, 0, ...shapes);
}

/** Walk one measure and return the note groups and the occupied length. */
function measureTiming(measure) {
  const kids = kidsOf(measure);
  const groups = [];
  const forwards = [];
  let cursor = 0;
  let maxCursor = 0;
  let maxVoice = "1";
  let maxStaff = 1;
  let lastVoice = "1";
  let lastStaff = 1;
  let open = null;
  kids.forEach((node, index) => {
    const tag = tagOf(node);
    if (tag === "note") {
      const noteKids = kidsOf(node);
      const has = (name) => noteKids.some((kid) => tagOf(kid) === name);
      const durationNode = noteKids.find((kid) => tagOf(kid) === "duration");
      const duration = durationNode ? Number(textOf(durationNode)) || 0 : 0;
      const voiceNode = noteKids.find((kid) => tagOf(kid) === "voice");
      const voice = voiceNode ? textOf(voiceNode) || "1" : "1";
      const staffNode = noteKids.find((kid) => tagOf(kid) === "staff");
      const staff = staffNode ? Number(textOf(staffNode)) || 1 : 1;
      lastVoice = voice;
      lastStaff = staff;
      if (has("grace")) return;
      if (has("chord") && open) {
        open.indexes.push(index);
        return;
      }
      open = { indexes: [index], start: cursor, duration, voice, staff };
      groups.push(open);
      cursor += duration;
      if (cursor > maxCursor) {
        maxCursor = cursor;
        maxVoice = voice;
        maxStaff = staff;
      }
    } else if (tag === "backup") {
      const durationNode = childNamed(node, "duration");
      cursor -= durationNode ? Number(textOf(durationNode)) || 0 : 0;
      if (cursor < 0) cursor = 0;
      open = null;
    } else if (tag === "forward") {
      const durationNode = childNamed(node, "duration");
      const duration = durationNode ? Number(textOf(durationNode)) || 0 : 0;
      forwards.push({ index, duration, start: cursor, voice: lastVoice, staff: lastStaff });
      cursor += duration;
      if (cursor > maxCursor) {
        maxCursor = cursor;
        maxVoice = lastVoice;
        maxStaff = lastStaff;
      }
      open = null;
    }
  });
  return { kids, groups, forwards, maxCursor, maxVoice, maxStaff, end: cursor };
}

/**
 * Make one measure exactly as long as the time signature says: trim what is
 * too long, pad what is too short with a rest. Returns a report or null.
 */
function normalizeMeasure(measure, expectedDiv, divisions, measureNumber) {
  if (!expectedDiv) return null;
  const timing = measureTiming(measure);
  const original = timing.maxCursor;
  if (original === expectedDiv) return null;

  if (original > expectedDiv) {
    for (let guard = 0; guard < 400; guard++) {
      const current = measureTiming(measure);
      const excess = current.maxCursor - expectedDiv;
      if (excess <= 0) break;
      const trailing = current.groups.filter((group) => group.start >= expectedDiv);
      if (trailing.length) {
        const drop = trailing[trailing.length - 1];
        for (const index of [...drop.indexes].sort((a, b) => b - a)) current.kids.splice(index, 1);
        continue;
      }
      const ending = current.groups
        .filter((group) => group.start < expectedDiv && group.start + group.duration === current.maxCursor && group.duration > 1)
        .pop();
      if (ending) {
        const reduce = Math.min(excess, ending.duration - 1);
        for (const index of ending.indexes) setNoteShape(current.kids[index], ending.duration - reduce, divisions);
        continue;
      }
      const forward = current.forwards
        .filter((entry) => entry.duration > 1 && entry.start + entry.duration === current.maxCursor)
        .pop();
      if (forward) {
        const durationNode = childNamed(current.kids[forward.index], "duration");
        if (durationNode) setText(durationNode, String(forward.duration - Math.min(excess, forward.duration - 1)));
        continue;
      }
      break;
    }
    return { measure: measureNumber, kind: "over", expected: expectedDiv / divisions, actual: original / divisions };
  }

  const missing = expectedDiv - original;
  const rest = {
    note: [
      emptyNode("rest"),
      { duration: [{ "#text": String(missing) }] },
      ...shapeNodes(missing, divisions),
      { voice: [{ "#text": timing.maxVoice }] },
      { staff: [{ "#text": String(timing.maxStaff) }] },
    ],
  };
  const kids = timing.kids;
  let insertAt = kids.length;
  for (let i = kids.length - 1; i >= 0; i--) {
    if (tagOf(kids[i]) === "barline") insertAt = i;
    else break;
  }
  kids.splice(insertAt, 0, rest);
  return { measure: measureNumber, kind: "under", expected: expectedDiv / divisions, actual: original / divisions };
}

/** Apply the bar-length fix to every measure of the chosen part. */
function normalizeMeasures(measureNodes, part) {
  const fixes = [];
  measureNodes.forEach((measure, index) => {
    const divisions = part.measureDivisions?.[index] ?? part.divisions ?? 1;
    const nominal = part.nominalQuarters?.[index] ?? (part.beats * 4) / part.beatType;
    const isPickup = index === 0 && part.pickup === true;
    const width = isPickup ? part.barQuarters?.[0] ?? nominal : nominal;
    const fix = normalizeMeasure(measure, Math.round(width * divisions), divisions, index + 1);
    if (fix) fixes.push(fix);
  });
  return fixes;
}

/** A second part with one click per beat, so the MP3 carries a metronome. */
function buildClickPartXml(part) {
  const starts = part.measureStarts ?? [];
  let previous = null;
  const measures = starts.map((start, index) => {
    const beatType = part.measureBeatTypes?.[index] ?? part.beatType;
    const beats = part.measureBeats?.[index] ?? part.beats;
    const divisions = part.measureDivisions?.[index] ?? part.divisions ?? 1;
    const beatQ = 4 / beatType;
    const beatDivisions = Math.max(1, Math.round(beatQ * divisions));
    const end = starts[index + 1] ?? start + (part.nominalQuarters?.[index] ?? beatQ * beats);
    const count = Math.max(1, Math.min(beats, Math.round(Math.max(beatQ, end - start) / beatQ)));
    const typeName = noteTypeFor(beatQ);
    const dot = Math.abs(beatQ - 1.5) < 0.001 ? "<dot/>" : "";
    const signature = `${beats}/${beatType}/${divisions}`;
    const attributes =
      signature === previous
        ? ""
        : `<attributes><divisions>${divisions}</divisions><time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time></attributes>`;
    previous = signature;
    const notes = Array.from({ length: count }, (_, beat) =>
      `<note><pitch><step>${beat === 0 ? "C" : "G"}</step><octave>${beat === 0 ? 6 : 5}</octave></pitch><duration>${beatDivisions}</duration><type>${typeName}</type>${dot}<voice>1</voice><staff>1</staff></note>`,
    ).join("");
    return `<measure number="${index + 1}">${attributes}${notes}</measure>`;
  }).join("");
  const partList =
    '<score-part id="P99"><part-name>Metronom</part-name><score-instrument id="P99-I1"><instrument-name>Metronom</instrument-name><instrument-sound>pitched-percussion.glockenspiel</instrument-sound></score-instrument><midi-instrument id="P99-I1"><midi-channel>1</midi-channel><midi-program>10</midi-program><volume>70</volume></midi-instrument></score-part>';
  return { partList, body: `<part id="P99">${measures}</part>` };
}

/** Strip everything except the chosen staff/part, set tempo, instrument and click. */
export function buildFilteredXml(score, {
  voiceId,
  tempo = null,
  instrument = "piano",
  unroll = false,
  keepTempoChanges = true,
  ritardando = true,
  metronome = false,
}) {
  const { part, partId, staff } = voiceParts(score, voiceId);
  const clone = structuredClone(score.tree);
  const root = clone.find((node) => tagOf(node) === "score-partwise");
  const rootKids = kidsOf(root);

  for (let i = rootKids.length - 1; i >= 0; i--) {
    const node = rootKids[i];
    if (tagOf(node) === "part" && attrOf(node, "id") !== partId) rootKids.splice(i, 1);
  }

  const partList = rootKids.find((node) => tagOf(node) === "part-list");
  if (partList) {
    const listKids = kidsOf(partList);
    for (let i = listKids.length - 1; i >= 0; i--) {
      const node = listKids[i];
      if (tagOf(node) === "score-part" && attrOf(node, "id") !== partId) listKids.splice(i, 1);
    }
    const scorePart = listKids.find((node) => tagOf(node) === "score-part");
    const chosen = INSTRUMENTS.find((entry) => entry.id === instrument) ?? INSTRUMENTS[0];
    if (scorePart) {
      const nameNode = childNamed(scorePart, "part-name");
      if (nameNode) setText(nameNode, chosen.label);
      const scoreKids = kidsOf(scorePart);
      // MuseScore takes the sound from <score-instrument>. A value next to it
      // is ignored, so both places get the choice.
      const instrumentSound = scoreKids.find((node) => tagOf(node) === "instrument-sound");
      if (instrumentSound) setText(instrumentSound, chosen.sound);
      else scoreKids.splice(1, 0, { "instrument-sound": [{ "#text": chosen.sound }] });
      let scoreInstrument = childNamed(scorePart, "score-instrument");
      if (!scoreInstrument) {
        scoreInstrument = { "score-instrument": [], ":@": { "@_id": `${partId}-I1` } };
        scoreKids.push(scoreInstrument);
      }
      const instrumentKids = kidsOf(scoreInstrument);
      const instrumentName = instrumentKids.find((node) => tagOf(node) === "instrument-name");
      if (instrumentName) setText(instrumentName, chosen.label);
      else instrumentKids.push({ "instrument-name": [{ "#text": chosen.label }] });
      const innerSound = instrumentKids.find((node) => tagOf(node) === "instrument-sound");
      if (innerSound) setText(innerSound, chosen.sound);
      else instrumentKids.push({ "instrument-sound": [{ "#text": chosen.sound }] });
      const midiInstruments = findDeep(scorePart, "midi-instrument");
      for (const midiInstrument of midiInstruments) {
        const midiKids = kidsOf(midiInstrument);
        const program = childNamed(midiInstrument, "midi-program");
        if (program) setText(program, String(chosen.program));
        else midiKids.push({ "midi-program": [{ "#text": String(chosen.program) }] });
        const channel = childNamed(midiInstrument, "midi-channel");
        if (channel) setText(channel, "1");
      }
    }
  }

  const partNode = rootKids.find((node) => tagOf(node) === "part" && attrOf(node, "id") === partId);
  if (!partNode) throw new Error("Die gewählte Stimme wurde nicht gefunden.");

  // Rhythm first: make every bar exactly as long as the time signature says.
  // OMR often adds or drops a beat, which makes the whole piece drift.
  const measureNodes = kidsOf(partNode).filter((node) => tagOf(node) === "measure");
  const fixes = normalizeMeasures(measureNodes, part);

  // Only the selected staff keeps its notes; every other staff becomes rests so
  // the timeline (backup/forward, voices) stays exactly as recognised.
  for (const note of findDeep(partNode, "note")) {
    const staffNode = childNamed(note, "staff");
    const noteStaff = staffNode ? Number(textOf(staffNode)) || 1 : 1;
    if (noteStaff === staff) continue;
    const keep = kidsOf(note).filter((node) => {
      const tag = tagOf(node);
      return ["duration", "voice", "staff", "type", "dot", "time-modification", "beam"].includes(tag ?? "");
    });
    note.note = [emptyNode("rest"), ...keep];
  }

  // Tempo: build a plan, drop the recognised tempo marks and write the plan at
  // every measure start. MuseScore follows <sound tempo> there.
  const plan = buildTempoPlan(score, { tempo, keepChanges: keepTempoChanges, ritardando });
  const starts = part.measureStarts ?? [];
  for (const measure of measureNodes) {
    const measureKids = kidsOf(measure);
    for (let i = measureKids.length - 1; i >= 0; i--) {
      const node = measureKids[i];
      if (tagOf(node) !== "direction") continue;
      const hasTempo =
        findDeep(node, "metronome").length > 0 ||
        findDeep(node, "sound").some((sound) => attrOf(sound, "tempo") !== undefined);
      if (hasTempo) measureKids.splice(i, 1);
    }
  }
  const barQ = quartersPerMeasure(score);
  const divisions = part.divisions || 1;
  let lastBpm = null;
  measureNodes.forEach((measure, index) => {
    const startQ = starts[index] ?? index * barQ;
    const measureWidth = part.nominalQuarters?.[index] ?? barQ;
    const endQ = starts[index + 1] ?? Math.max(part.endQ, startQ + measureWidth);
    const measureKids = kidsOf(measure);
    const measureDiv = part.measureDivisions?.[index] ?? divisions;
    const positions = [];
    let cursor = 0;
    for (let i = 0; i < measureKids.length; i++) {
      positions[i] = startQ + cursor / measureDiv;
      const node = measureKids[i];
      const tag = tagOf(node);
      if (tag === "note") {
        const noteKids = kidsOf(node);
        const isChord = noteKids.some((kid) => tagOf(kid) === "chord");
        const isGrace = noteKids.some((kid) => tagOf(kid) === "grace");
        const durationNode = noteKids.find((kid) => tagOf(kid) === "duration");
        const duration = durationNode ? Number(textOf(durationNode)) || 0 : 0;
        if (!isChord && !isGrace) cursor += duration;
      } else if (tag === "backup") {
        const durationNode = childNamed(node, "duration");
        cursor -= durationNode ? Number(textOf(durationNode)) || 0 : 0;
        if (cursor < 0) cursor = 0;
      } else if (tag === "forward") {
        const durationNode = childNamed(node, "duration");
        cursor += durationNode ? Number(textOf(durationNode)) || 0 : 0;
      }
    }
    const wanted = plan.filter((point) => point.q >= startQ - 0.001 && point.q < endQ - 0.001);
    if (!wanted.length) return;
    const groups = new Map();
    for (const point of wanted) {
      const bpm = clampBpm(point.bpm);
      if (bpm === lastBpm) continue;
      lastBpm = bpm;
      let target = 0;
      for (let i = 0; i < positions.length; i++) if (positions[i] <= point.q + 0.001) target = i;
      if (target === 0 && measureKids.length && tagOf(measureKids[0]) === "attributes") target = 1;
      if (!groups.has(target)) groups.set(target, []);
      groups.get(target).push(bpm);
    }
    for (const target of [...groups.keys()].sort((a, b) => b - a)) {
      measureKids.splice(target, 0, ...groups.get(target).map((bpm) => tempoDirection(bpm)));
    }
  });

  let body = builder.build(clone);
  if (metronome) {
    const click = buildClickPartXml(part);
    body = body.replace("</part-list>", `${click.partList}${"</part-list>"}`);
    const end = body.lastIndexOf("</score-partwise>");
    if (end >= 0) body = body.slice(0, end) + click.body + body.slice(end);
  }
  const header = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n';
  return { xml: header + body, bpm: plan[0].bpm, plan, unroll, fixes };
}

export function scoreSummary(score) {
  const part = score.parts[0];
  const rawName = (part?.name ?? "").trim();
  const generic = !rawName || /^(voice|part|unbenannt|musicxml)/i.test(rawName);
  const fixes = part?.measureFixes ?? [];
  const over = fixes.filter((fix) => fix.actual > fix.expected).length;
  const under = fixes.filter((fix) => fix.actual < fix.expected).length;
  const drift = fixes.reduce((sum, fix) => sum + (fix.actual - fix.expected), 0);
  const detection = tempoDetection(score);
  return {
    timeSignature: score.timeSignature,
    keyFifths: score.keyFifths,
    tempo: detection.bpm,
    tempoSource: detection.source,
    tempoLabel: detection.label,
    measures: score.measureCount,
    parts: score.parts.length,
    title: generic ? "" : rawName,
    rhythm: {
      over,
      under,
      pickup: part?.pickup === true,
      drift: Math.round(drift * 100) / 100,
      measures: fixes.slice(0, 24).map((fix) => fix.measure),
    },
  };
}
