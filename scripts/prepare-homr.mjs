/**
 * Richtet die KI-Erkennung (homr) portabel in engines/homr ein:
 *   1. portable Python-Laufzeit (python-build-standalone) nach engines/homr/python
 *   2. homr-Paket per pip nach engines/homr/pylibs (--target, also ohne venv)
 *   3. ONNX-Modelle einmalig in das Paket laden (liegen danach im Ordner, offline nutzbar)
 *
 * Aufruf: bun run scripts/prepare-homr.mjs
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const homrDir = path.join(root, "engines", "homr");
const pythonExe = path.join(homrDir, "python", "python.exe");
const libs = path.join(homrDir, "pylibs");
const pythonUrl =
  "https://github.com/astral-sh/python-build-standalone/releases/download/20261201/cpython-3.12.16%2B20261201-x86_64-pc-windows-msvc-install_only_stripped.tar.gz";

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

await fs.mkdir(homrDir, { recursive: true });

if (!(await exists(pythonExe))) {
  console.log("• Python-Laufzeit laden …");
  const archive = path.join(homrDir, "python.tar.gz");
  execFileSync("curl", ["-sL", "-o", archive, pythonUrl], { stdio: "inherit" });
  execFileSync("tar", ["-xzf", archive, "-C", homrDir], { stdio: "inherit" });
  await fs.rm(archive, { force: true });
}
console.log("• Python:", execFileSync(pythonExe, ["-V"], { encoding: "utf8" }).trim());

if (!(await exists(path.join(libs, "homr")))) {
  console.log("• homr installieren (einige Minuten, ca. 300 MB) …");
  execFileSync(
    pythonExe,
    ["-m", "pip", "install", "--disable-pip-version-check", "--no-warn-script-location", "--target", libs, "homr[cpu]"],
    { stdio: "inherit" },
  );
}

console.log("• Modelle laden (einmalig, landet im Ordner) …");
execFileSync(
  pythonExe,
  ["-c", "import sys; sys.argv=['homr','--init','--no-title']; from homr.main import main; main()"],
  { stdio: "inherit", env: { ...process.env, PYTHONPATH: libs } },
);

console.log("Fertig. homr liegt in engines/homr.");
