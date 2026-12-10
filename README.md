# YourPart

Noten-PDF rein, eine Stimme als MP3 raus. Alles läuft lokal auf dem PC, nichts geht ins Netz.

## Was die App macht

1. PDF wählen oder hineinziehen.
2. Seite wird mit 300/400/600 dpi gerastert (pdfium) und der Kontrast gestreckt.
3. Noten werden erkannt: **Audiveris** (schnell, stark bei gedruckten Noten) oder **homr** (KI, gründlicher bei Scans).
4. Erkannte Stimmen werden angezeigt (Piano-Roll), du wählst Stimme, Tempo und Klang.
5. **MuseScore** rendert daraus die MP3, die du speicherst.

## Takte und Rhythmus

- **Takt-Korrektur:** Jeder Takt wird auf die Länge der Taktart gebracht. Ist ein Takt zu lang
  (die Erkennung hat eine Note zu viel gelesen), wird der Überhang gekürzt. Ist er zu kurz, wird
  am Ende eine Pause ergänzt. Dadurch läuft die MP3 nicht mehr vor oder zurück.
- **Auftakt:** Ein kurzer erster Takt bleibt ein Auftakt und wird nicht aufgefüllt.
- **Taktwechsel:** Ändert sich die Taktart im Stück, gilt ab dort die neue Länge. Das Metronom
  zählt dort entsprechend weniger Schläge.
- **Anzeige:** Der Ergebnis-Screen nennt die Zahl der ausgeglichenen Takte und die betroffenen
  Taktnummern.

## Klang, Tempo, Pausen, Metronom

- **Klang:** Klavier (Standard), Streicher, Flöte, Gitarre, Glockenspiel, Orgel. Der Klang wird an der
  Stelle gesetzt, die MuseScore liest (`score-instrument`), und mit `--sound-profile "MuseScore Basic"`
  gerendert. Jeder Klang klingt hörbar anders.
- **Stimmen:** Bei zwei Systemen (z. B. Klavier oben/unten) klingt nur das gewählte System.
- **Tempo:** „erkannt“ liest das Tempo aus dem Notenbild: eine Zahl (`♩ = 72`, `M.M. 84`, `90 BPM`),
  ein Metronomzeichen (auch Halbe, Achtel und Punkte: `halbe = 60` ergibt 120 BPM) oder ein Wort wie
  „Allegro“, „Adagio“, „Andante“, „Moderato“. Ein fester Wert überschreibt alles.
  Mit „Tempowechsel übernehmen“ werden auch `rit.`, `rall.`, `accel.` und `a tempo` als gleichmäßige
  Verlangsamung bzw. Beschleunigung umgesetzt (Stufen pro Schlag). Steht kein Tempo im Blatt, sagt das
  Fenster das und nutzt 120 BPM als Startwert.
- **Pausen:** Pausen bleiben im Notentext und werden als Stille gehalten.
- **Metronom:** Schalter im Ergebnis-Screen. Erzeugt eine zweite Stimme mit einem Klick pro Zählzeit,
  Betonung auf Schlag 1. Das Metronom folgt dem Tempo und den Verlangsamungen.

## Fertige Version

Im Projektordner liegt `YourPart/` (ca. 1,5 GB). Das ist die vollständige Release-Version: Doppelklick auf `YourPart.exe`, es wird nichts installiert. Der Ordner darf verschoben, gezippt oder auf einen USB-Stick kopiert werden.

Dieselbe Version liegt als ZIP zum Herunterladen unter
[github.com/novexhd/YourPart/releases/latest](https://github.com/novexhd/YourPart/releases/latest).

Zum Veröffentlichen enthält der Ordner:

- `YourPart.exe` mit eigenem Icon und Versionsnummer 1.2.1
- `LIESMICH.txt` mit Start, Funktionen und Systemvoraussetzungen
- `Lizenzen/` mit AGPL-3.0, GPL-3.0 und `QUELLEN.txt`

Das Icon liegt in `assets/YourPart.png` und `assets/YourPart.ico`. Neu erzeugen:
`bun run build:icon`.

## Selbsttest

```
bun run verify                        # Kern-Pipeline ohne Fenster (PDF, MusicXML, Stimmen, Takte, Fehlerfälle)
bun run typecheck                     # TypeScript
YourPart\YourPart.exe --selftest test\melody.pdf                # ganze Kette mit Audiveris + MuseScore
YourPart\YourPart.exe --selftest test\melody.pdf --engine homr  # dasselbe mit der KI-Erkennung
```

Der Selbsttest schreibt sein Ergebnis nach `YourPart\work\selftest.json` und erzeugt eine MP3.

## Ordner bauen (auf Windows)

Voraussetzungen: [Bun](https://bun.sh), Audiveris 5.11 und MuseScore 4 installiert (Program Files).
`BUILD.cmd` sucht Bun selbst: erst im PATH, dann in den üblichen Installationsordnern
(auch das Bun von Freebuff Desktop). Nichts weiter einstellen.

```
BUILD.cmd
```

Das Skript macht vier Schritte:

1. `bun install`
2. `scripts/prepare-engines.mjs` – kopiert Audiveris und MuseScore nach `engines/`
3. `scripts/prepare-homr.mjs` – portable Python-Laufzeit, homr und die ONNX-Modelle nach `engines/homr`
4. `scripts/build-portable.mjs` – baut den Ordner `YourPart/`

Ergebnis: `YourPart/YourPart.exe`. Der ganze Ordner ist das Programm – zum Weitergeben zippen, keine Installation nötig.

Der Bau läuft zuerst in `YourPart.building/` und ersetzt `YourPart/` erst am Ende.
Bricht er ab, bleibt die alte Version heil. Läuft `YourPart.exe` noch, meldet das Skript das
und lässt `YourPart/` unverändert.

## Selbsttest ohne Fenster

```
YourPart\YourPart.exe --selftest noten.pdf
YourPart\YourPart.exe --selftest noten.pdf --engine homr
```

Schreibt das Ergebnis nach `YourPart\work\selftest.json` und rendert eine MP3.

## Arbeitsordner

`YourPart\work` enthält die temporären Dateien (Seitenbilder, MusicXML, MP3). Beim Start werden Jobs gelöscht, die älter als 24 Stunden sind. Der Ordner kann jederzeit geleert werden.

## Danke

YourPart ist zu großen Teilen fremde Arbeit. Ohne diese Projekte gäbe es das Tool nicht.
Deshalb hier die Würdigung – im README, in `LIESMICH.txt` und in `Lizenzen/QUELLEN.txt`.

- **[Audiveris](https://github.com/Audiveris/audiveris)** von **Hervé Bitteur** und Mitwirkenden
  ([Webseite](https://audiveris.github.io/audiveris/), AGPL-3.0). Die Notenerkennung ist das Herz
  der schnellen Erkennung. Audiveris ist ein starkes Stück Software; mit ein paar Anpassungen passt
  es sehr gut in YourPart.
- **[homr](https://github.com/liebharc/homr)** von **Christian Liebhardt** (AGPL-3.0). Die
  KI-Erkennung für Fotos und Scans.
- **[MuseScore Studio](https://github.com/musescore/MuseScore)** von MuseScore und Mitwirkenden
  ([musescore.org](https://musescore.org), GPL-3.0). MuseScore ist freie Software und liefert Klänge
  und die MP3-Ausgabe.
- **[PDFium](https://pdfium.googlesource.com/pdfium/)** (BSD-3-Clause, Google und Chromium-Team),
  eingebunden über [@hyzyla/pdfium](https://github.com/hyzyla/pdfium). Liest die PDF-Seiten.
- **[Electron](https://github.com/electron/electron)** (MIT), **[React](https://github.com/facebook/react)** (MIT),
  [fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser) (MIT),
  [fflate](https://github.com/101arrowz/fflate) (MIT), [Python](https://www.python.org) (PSF-Lizenz),
  [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT), [Bun](https://github.com/oven-sh/bun) (MIT),
  [TypeScript](https://github.com/microsoft/TypeScript) (Apache-2.0).
- Oberfläche, Ablauf und Zusammenbau von YourPart: Freebuff-Coding-Team (Codebuff).

## Lizenzen

Audiveris und homr stehen unter AGPL-3.0, MuseScore unter GPL-3.0. Wer den Ordner weitergibt, muss den Quellcode dieser Programme verfügbar machen. Quellen:

- https://github.com/Audiveris/audiveris
- https://github.com/liebharc/homr
- https://github.com/musescore/MuseScore

Der eigene Code (Electron-Oberfläche, Pipeline) liegt in `electron/` und `src/`.

Die Texte für `LIESMICH.txt` und `Lizenzen/QUELLEN.txt` stehen in `scripts/notices.mjs`. Neu schreiben,
ohne den Ordner zu bauen: `bun run scripts/write-notices.mjs`.

## Teststück für Takte

`test/rhythm.musicxml` enthält einen Auftakt, zwei zu lange Takte, einen zu kurzen Takt und
einen Wechsel von 4/4 auf 3/4. `bun run verify` prüft, dass alle Takte danach die richtige
Länge haben und die gerenderte MP3 9,5 s Musik enthält (19 Viertel bei 120 BPM).

## Grenzen

- Handschrift wird nicht erkannt.
- Bei Scans und Fotos ist homr besser, bei sauberen gedruckten Noten Audiveris (liest Tempo und Bindebögen).
- Die Piano-Roll-Vorschau zeigt, ob die Erkennung stimmt. Bei Fehlern: andere Engine probieren, höhere Auflösung, Scan-Modus.
