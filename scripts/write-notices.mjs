// Schreibt LIESMICH.txt und Lizenzen/QUELLEN.txt in den fertigen Ordner,
// ohne den ganzen Ordner neu zu bauen. Text kommt aus scripts/notices.mjs.
import fs from "node:fs/promises";
import path from "node:path";
import { readmeText, sourcesText } from "./notices.mjs";

const root = process.cwd();
const target = path.join(root, "YourPart");
const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));

await fs.writeFile(path.join(target, "LIESMICH.txt"), readmeText(pkg.version), "utf8");
await fs.writeFile(path.join(target, "Lizenzen", "QUELLEN.txt"), sourcesText(), "utf8");

console.log(`LIESMICH.txt und Lizenzen/QUELLEN.txt neu geschrieben (Version ${pkg.version}).`);
