import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { homrCommand } from "./tools.mjs";

const WRAPPER = "import sys; sys.argv=['homr','--no-title']+sys.argv[1:]; from homr.main import main; main()";

async function waitForFile(file, timeoutMs, onTick) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const stat = await fs.stat(file);
      if (stat.size > 0) return stat.size;
    } catch {
      /* still running */
    }
    onTick?.(Math.round((Date.now() - started) / 1000));
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return 0;
}

/**
 * Transcribe with homr, the deep learning engine. homr reads PDFs itself and
 * writes <name>.musicxml next to the input, so the PDF is copied into the job
 * folder first and the user's own file is never touched.
 */
export async function runHomr({ paths, pdfPath, workDir, onEvent = () => {}, timeoutMs = 45 * 60 * 1000 }) {
  const cmd = homrCommand(paths);
  if (!cmd) {
    throw new Error(
      "Die KI-Erkennung (homr) ist in diesem Ordner nicht eingerichtet. Bitte die Schnellerkennung (Audiveris) verwenden.",
    );
  }
  await fs.mkdir(workDir, { recursive: true });
  const localPdf = path.join(workDir, "input.pdf");
  await fs.copyFile(pdfPath, localPdf);
  const expected = path.join(workDir, "input.musicxml");
  await fs.rm(expected, { force: true });

  onEvent({ type: "stage", stage: "HOMR", label: "KI erkennt die Noten (kann einige Minuten dauern)", index: 1, total: 20 });

  const child = spawn(cmd.exe, ["-c", WRAPPER, localPdf], {
    cwd: workDir,
    windowsHide: true,
    env: {
      ...process.env,
      PYTHONPATH: cmd.libs,
      PYTHONIOENCODING: "utf-8",
      PYTHONUNBUFFERED: "1",
    },
  });

  let stderr = "";
  const handle = (chunk) => {
    const text = chunk.toString("utf8");
    stderr += text;
    if (stderr.length > 8000) stderr = stderr.slice(-8000);
    // homr writes progress on one long line with \r; keep the last readable piece.
    const last = text.split(/[\r\n]+/).filter(Boolean).pop();
    if (last) onEvent({ type: "log", message: last.slice(0, 300) });
  };
  child.stdout.on("data", handle);
  child.stderr.on("data", handle);

  const size = await waitForFile(expected, timeoutMs, (seconds) => {
    onEvent({ type: "stage", stage: "HOMR", label: `KI arbeitet … ${seconds}s`, index: 1, total: 20 });
  });

  if (!size) {
    const detail = stderr.trim().split("\n").slice(-4).join("\n");
    throw new Error(`Die KI-Erkennung hat keine Noten erzeugt.${detail ? `\n${detail}` : ""}`);
  }
  onEvent({ type: "stage", stage: "HOMR", label: "Noten erkannt", index: 20, total: 20 });
  return expected;
}
