import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const enginesDir = path.join(root, "engines");
const programFiles = process.env.PROGRAMFILES ?? "C:\\Program Files";

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function copyEngine(source, target, label) {
  if (await exists(target)) {
    console.log(`• ${label}: bereits vorhanden`);
    return true;
  }
  if (!(await exists(source))) {
    console.log(`! ${label}: Quelle fehlt (${source})`);
    return false;
  }
  process.stdout.write(`• ${label}: kopiere … `);
  const started = Date.now();
  await fs.cp(source, target, { recursive: true, force: true, errorOnExist: false });
  console.log(`fertig (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  return true;
}

function tryRun(label, command, args) {
  try {
    const output = execFileSync(command, args, { encoding: "utf8", timeout: 120000, windowsHide: true });
    console.log(`  ↳ ${label}: ${output.trim().split("\n")[0]}`);
    return true;
  } catch (error) {
    console.log(`  ↳ ${label}: FEHLER ${error?.message ?? error}`);
    return false;
  }
}

await fs.mkdir(enginesDir, { recursive: true });

await copyEngine(path.join(programFiles, "Audiveris"), path.join(enginesDir, "audiveris"), "Audiveris 5.11");
await copyEngine(path.join(programFiles, "MuseScore 4"), path.join(enginesDir, "musescore"), "MuseScore 4");

console.log("\nPrüfe portablen Start:");
const audiverisExe = path.join(enginesDir, "audiveris", "Audiveris.exe");
if (await exists(audiverisExe)) tryRun("Audiveris", audiverisExe, ["-version"]);
const musescoreExe = path.join(enginesDir, "musescore", "bin", "MuseScore4.exe");
if (await exists(musescoreExe)) tryRun("MuseScore", musescoreExe, ["--version"]);

const homrPython = path.join(enginesDir, "homr", "python", "python.exe");
console.log(
  (await exists(homrPython))
    ? "\nhomr: portable Python gefunden"
    : "\nhomr: noch nicht eingerichtet (scripts/prepare-homr.mjs)",
);
