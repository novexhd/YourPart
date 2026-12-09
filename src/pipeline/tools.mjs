import fs from "node:fs";
import path from "node:path";

const PROGRAM_FILES = process.env.PROGRAMFILES ?? "C:\\Program Files";

/**
 * Locate the bundled engines. Everything lives relative to the app folder so the
 * whole directory can be moved or zipped.
 */
export function enginePaths(appRoot) {
  const root = path.join(appRoot, "engines");
  return {
    root,
    audiverisDir: path.join(root, "audiveris"),
    homrDir: path.join(root, "homr"),
    musescoreDir: path.join(root, "musescore"),
  };
}

function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

/** Audiveris: prefer the bundled launcher, fall back to java -cp app/*. */
export function audiverisCommand(paths) {
  const exe = path.join(paths.audiverisDir, "Audiveris.exe");
  if (exists(exe)) return { cmd: exe, args: [], kind: "exe" };
  const java = path.join(paths.audiverisDir, "runtime", "bin", "java.exe");
  const jars = path.join(paths.audiverisDir, "app");
  if (exists(java) && exists(jars)) {
    return { cmd: java, args: ["-cp", path.join(jars, "*"), "Audiveris"], kind: "java" };
  }
  // Development fallback: the machine-wide installation.
  const installed = path.join(PROGRAM_FILES, "Audiveris", "Audiveris.exe");
  if (exists(installed)) return { cmd: installed, args: [], kind: "installed" };
  return null;
}

export function musescoreCommand(paths) {
  const bundled = path.join(paths.musescoreDir, "bin", "MuseScore4.exe");
  if (exists(bundled)) return bundled;
  const installed = path.join(PROGRAM_FILES, "MuseScore 4", "bin", "MuseScore4.exe");
  if (exists(installed)) return installed;
  return null;
}

/** Portable Python + homr package installed into engines/homr. */
export function homrCommand(paths) {
  const exe = path.join(paths.homrDir, "python", "python.exe");
  const libs = path.join(paths.homrDir, "pylibs");
  if (!exists(exe) || !exists(path.join(libs, "homr"))) return null;
  return { exe, libs };
}

export function engineStatus(paths) {
  const aud = audiverisCommand(paths);
  const mus = musescoreCommand(paths);
  const hom = homrCommand(paths);
  return {
    audiveris: { ok: !!aud, detail: aud ? aud.cmd : path.join(paths.audiverisDir, "Audiveris.exe") },
    homr: { ok: !!hom, detail: hom ? hom.exe : path.join(paths.homrDir, "python", "python.exe") },
    musescore: { ok: !!mus, detail: mus ?? path.join(paths.musescoreDir, "bin", "MuseScore4.exe") },
  };
}
