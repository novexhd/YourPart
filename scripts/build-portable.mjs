import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import * as ResEdit from "resedit";

const root = process.cwd();
const target = path.join(root, "YourPart");
const staging = path.join(root, "YourPart.building");
const previous = path.join(root, "YourPart.old");
const appDir = path.join(staging, "resources", "app");
const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
const version = pkg.version;

// Bun finden: unter "bun run" ist process.execPath schon Bun.
const selfName = path.basename(process.execPath).toLowerCase();
const bunExe = selfName.startsWith("bun") ? process.execPath : process.platform === "win32" ? "bun.exe" : "bun";

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function run(command, args) {
  console.log(`$ ${command} ${args.join(" ")}`);
  execFileSync(command, args, { stdio: "inherit", cwd: root });
}

async function applyExeBranding(exePath, appVersion) {
  const icon = path.join(root, "assets", "YourPart.ico");
  if (!(await exists(icon))) {
    console.log("! assets/YourPart.ico fehlt – die EXE behält das Electron-Icon.");
    return false;
  }
  const exe = ResEdit.NtExecutable.from(await fs.readFile(exePath), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);
  const iconFile = ResEdit.Data.IconFile.from(await fs.readFile(icon));
  for (const group of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
      res.entries,
      group.id,
      group.lang,
      iconFile.icons.map((item) => item.data),
    );
  }
  const [major = 1, minor = 0, patch = 0] = appVersion.split(".").map((value) => Number(value) || 0);
  for (const info of ResEdit.Resource.VersionInfo.fromEntries(res.entries)) {
    info.setFileVersion(major, minor, patch, 0, 1033);
    info.setProductVersion(major, minor, patch, 0, 1033);
    info.setStringValues(
      { lang: 1033, codepage: 1200 },
      {
        FileDescription: "YourPart – Noten-PDF zu Stimme als MP3",
        ProductName: "YourPart",
        OriginalFilename: "YourPart.exe",
      },
    );
    info.outputToResourceEntries(res.entries);
  }
  res.outputResource(exe);
  await fs.writeFile(exePath, Buffer.from(exe.generate()));
  return true;
}

async function copyDir(source, dest, filter) {
  await fs.cp(source, dest, {
    recursive: true,
    filter: filter ? (src) => filter(src.replace(source, "")) : undefined,
  });
}

// 1. UI bauen
run(bunExe, [
  "build",
  "src/ui/main.tsx",
  "--outdir",
  "dist/ui",
  "--target",
  "browser",
  "--minify",
]);
await fs.copyFile(path.join(root, "src", "ui", "index.html"), path.join(root, "dist", "ui", "index.html"));
await fs.copyFile(path.join(root, "src", "ui", "styles.css"), path.join(root, "dist", "ui", "styles.css"));

// 2. Engines prüfen
const audiveris = path.join(root, "engines", "audiveris");
const musescore = path.join(root, "engines", "musescore");
if (!(await exists(audiveris)) || !(await exists(musescore))) {
  throw new Error("engines/ ist unvollständig – zuerst 'bun run scripts/prepare-engines.mjs' ausführen.");
}
const homrInstalled =
  (await exists(path.join(root, "engines", "homr", "python", "python.exe"))) &&
  (await exists(path.join(root, "engines", "homr", "pylibs", "homr")));

// 3. In einen Zwischenordner bauen, damit ein Abbruch die alte Version nicht zerstört.
await fs.rm(staging, { recursive: true, force: true });
await fs.mkdir(appDir, { recursive: true });

// 4. Electron-Runtime kopieren und umbenennen
const electronDist = path.join(root, "node_modules", "electron", "dist");
await copyDir(electronDist, staging);
await fs.rename(path.join(staging, "electron.exe"), path.join(staging, "YourPart.exe"));
const defaultApp = path.join(staging, "resources", "default_app.asar");
if (await exists(defaultApp)) await fs.rm(defaultApp, { force: true });

// 4b. Icon und Versionsdaten in die EXE schreiben
const branded = await applyExeBranding(path.join(staging, "YourPart.exe"), version);
if (branded) await fs.copyFile(path.join(root, "assets", "YourPart.ico"), path.join(staging, "YourPart.ico"));

// 5. Anwendung kopieren
const devOnly = new Set(["electron", "typescript", "@types", ".bin", ".cache"]);
await fs.mkdir(path.join(appDir, "node_modules"), { recursive: true });
for (const entry of await fs.readdir(path.join(root, "node_modules"))) {
  if (devOnly.has(entry)) continue;
  await copyDir(path.join(root, "node_modules", entry), path.join(appDir, "node_modules", entry));
}
await copyDir(path.join(root, "electron"), path.join(appDir, "electron"));
await copyDir(path.join(root, "src", "pipeline"), path.join(appDir, "src", "pipeline"));
await copyDir(path.join(root, "dist", "ui"), path.join(appDir, "dist", "ui"));

await fs.writeFile(
  path.join(appDir, "package.json"),
  JSON.stringify(
    {
      name: "yourpart",
      productName: "YourPart",
      version,
      private: true,
      type: "module",
      main: "electron/main.mjs",
      description: "YourPart – Noten-PDF zu Stimme als MP3",
    },
    null,
    2,
  ),
  "utf8",
);

// 6. Engines kopieren (relativ im App-Ordner)
await copyDir(path.join(root, "engines"), path.join(appDir, "engines"), (relative) => {
  if (relative.startsWith(path.sep + "homr") && !homrInstalled) return false;
  return true;
});

// 7. Lizenzen und Hinweise für Nutzer
const licensesDir = path.join(staging, "Lizenzen");
await fs.mkdir(licensesDir, { recursive: true });
for (const file of ["AGPL-3.0.txt", "GPL-3.0.txt"]) {
  const source = path.join(root, "licenses", file);
  if (await exists(source)) await fs.copyFile(source, path.join(licensesDir, file));
}
const homrLicense = path.join(root, "engines", "homr", "python", "LICENSE.txt");
if (await exists(homrLicense)) await fs.copyFile(homrLicense, path.join(licensesDir, "Python-Lizenz.txt"));
await fs.writeFile(
  path.join(licensesDir, "QUELLEN.txt"),
  [
    "Quellen der enthaltenen Programme",
    "",
    "Audiveris 5.11 – AGPL-3.0",
    "  https://github.com/Audiveris/audiveris",
    "",
    "homr – AGPL-3.0",
    "  https://github.com/liebharc/homr",
    "",
    "MuseScore 4 – GPL-3.0",
    "  https://github.com/musescore/MuseScore",
    "",
    "Electron – MIT",
    "  https://github.com/electron/electron",
    "",
    "Die Lizenztexte liegen in diesem Ordner. Wer YourPart weitergibt, muss auf",
    "Anfrage den Quellcode der Engines bereitstellen (AGPL/GPL). Die Quellen oben",
    "sind die unveränderten Originale der eingesetzten Versionen.",
  ].join("\r\n"),
  "utf8",
);

await fs.writeFile(
  path.join(staging, "LIESMICH.txt"),
  [
    `YourPart ${version} – Noten-PDF zu Stimme als MP3`,
    "",
    "Start: YourPart.exe (Doppelklick). Es wird nichts installiert.",
    "Der komplette Ordner ist das Programm: zum Weitergeben den ganzen Ordner zippen.",
    "Zum Deinstallieren den Ordner löschen.",
    "Voraussetzung: Windows 10 oder 11 (64 Bit).",
    "",
    "So funktioniert es:",
    "  1. Noten-PDF wählen oder in das Fenster ziehen.",
    "  2. Stimme, Tempo, Klang und Metronom einstellen.",
    "  3. MP3 erzeugen und speichern.",
    "",
    "Takte, die die Erkennung zu lang oder zu kurz liest, werden automatisch auf die",
    "Taktart gebracht. Ein Auftakt bleibt Auftakt. Die MP3 läuft dadurch im Takt.",
    "",
    "Enthaltene Engines (nur intern genutzt):",
    "  Audiveris 5.11 (AGPL-3.0)  – Notenerkennung",
    "  homr (AGPL-3.0)            – KI-Notenerkennung, falls eingerichtet",
    "  MuseScore 4 (GPL-3.0)      – Audio-Rendering",
    "",
    "Lizenztexte und Quellen: Ordner Lizenzen.",
    "",
    "Temporäre Arbeitsdateien liegen im Ordner work und können jederzeit gelöscht werden.",
  ].join("\r\n"),
  "utf8",
);

// 8. Alte Version ersetzen
await fs.rm(path.join(staging, "work"), { recursive: true, force: true });
await fs.rm(previous, { recursive: true, force: true });
if (await exists(target)) {
  let moved = false;
  let reason = "";
  for (let attempt = 0; attempt < 5 && !moved; attempt++) {
    try {
      await fs.rename(target, previous);
      moved = true;
    } catch (error) {
      reason = error?.message ?? String(error);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  if (!moved) {
    // Keep the finished build so nothing is lost: the user can close the app and rename it.
    throw new Error(
      `YourPart/ ist gesperrt (${reason}).\nBitte YourPart.exe und offene Explorer-Fenster schließen und den Bau erneut starten.`,
    );
  }
}
await fs.rename(staging, target);
await fs.rm(previous, { recursive: true, force: true });

const size = execFileSync("powershell.exe", ["-NoProfile", "-Command", `"{0:N0}" -f ((Get-ChildItem -Recurse -File '${target}' | Measure-Object -Property Length -Sum).Sum / 1MB)`], {
  encoding: "utf8",
});
console.log(`\nFertig: ${target}  (Version ${version})`);
console.log(`Größe: ${size.trim()} MB (homr: ${homrInstalled ? "enthalten" : "nicht eingerichtet"})`);
