import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { musescoreCommand } from "./tools.mjs";

async function waitForStableFile(file, timeoutMs) {
  const started = Date.now();
  let lastSize = -1;
  let stableSince = 0;
  while (Date.now() - started < timeoutMs) {
    let size = 0;
    try {
      const stat = await fs.stat(file);
      size = stat.size;
    } catch {
      size = 0;
    }
    if (size > 0 && size === lastSize) {
      if (!stableSince) stableSince = Date.now();
      if (Date.now() - stableSince > 500) return size;
    } else {
      stableSince = 0;
      lastSize = size;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return lastSize > 0 ? lastSize : 0;
}

/**
 * Render MusicXML to MP3 with MuseScore. MuseScore is a GUI subsystem binary on
 * Windows, so its exit code is not enough: wait until the file stops growing.
 */
export async function renderMp3({ paths, xmlPath, outPath, unroll = false, bitrate = 192, timeoutMs = 4 * 60 * 1000 }) {
  const exe = musescoreCommand(paths);
  if (!exe) throw new Error("MuseScore wurde nicht gefunden. Bitte den Ordner 'engines/musescore' prüfen.");
  const absoluteOut = path.resolve(outPath);
  const absoluteXml = path.resolve(xmlPath);
  try {
    await fs.unlink(absoluteOut);
  } catch {
    /* not there yet */
  }
  const args = ["-o", absoluteOut, "-b", String(bitrate), "--sound-profile", "MuseScore Basic"];
  if (unroll) args.push("--unroll-repeats");
  args.push(absoluteXml);

  const child = spawn(exe, args, { windowsHide: true, cwd: path.dirname(absoluteOut), env: { ...process.env } });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
  });
  child.stdout.on("data", () => {});

  const size = await waitForStableFile(absoluteOut, timeoutMs);
  if (!size) {
    const detail = stderr.trim().split("\n").slice(-4).join("\n");
    throw new Error(`MuseScore konnte keine MP3 erzeugen.${detail ? `\n${detail}` : ""}`);
  }
  // Let MuseScore close the file before the UI plays it.
  if (child.exitCode === null) {
    await Promise.race([
      new Promise((resolve) => child.once("close", resolve)),
      new Promise((resolve) => setTimeout(resolve, 8000)),
    ]);
    if (child.exitCode === null) child.kill();
  }
  return { path: absoluteOut, size };
}
