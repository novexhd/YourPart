import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DropZone from "./components/DropZone";
import PianoRoll from "./components/PianoRoll";
import type {
  EngineId,
  EngineStatus,
  JobEvent,
  PreviewNote,
  RecognitionResult,
  RenderResult,
  Summary,
} from "./types";

const KEY_NAMES = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"];

function keyLabel(fifths: number) {
  const index = Math.max(0, Math.min(14, fifths + 7));
  return KEY_NAMES[index];
}

function formatBytes(bytes: number) {
  if (bytes > 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

const QUALITY = [
  { dpi: 300, label: "Schnell", hint: "300 dpi" },
  { dpi: 400, label: "Standard", hint: "400 dpi" },
  { dpi: 600, label: "Fein", hint: "600 dpi" },
];

export default function App() {
  const [engines, setEngines] = useState<EngineStatus | null>(null);
  const [phase, setPhase] = useState<"idle" | "working" | "ready" | "error">("idle");
  const [file, setFile] = useState<{ path: string; name: string; size: number } | null>(null);
  const [engine, setEngine] = useState<EngineId>("audiveris");
  const [dpi, setDpi] = useState(400);
  const [scan, setScan] = useState(false);
  const [stage, setStage] = useState<{ label: string; index: number; total: number } | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [recognition, setRecognition] = useState<RecognitionResult | null>(null);
  const [voiceId, setVoiceId] = useState<string>("");
  const [tempo, setTempo] = useState<number | null>(null);
  const [instrument, setInstrument] = useState("piano");
  const [unroll, setUnroll] = useState(false);
  const [changes, setChanges] = useState(true);
  const [metronome, setMetronome] = useState(false);
  const [preview, setPreview] = useState<{ notes: PreviewNote[]; duration: number } | null>(null);
  const [rendering, setRendering] = useState(false);
  const [audio, setAudio] = useState<RenderResult | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    window.yourpart.engineStatus().then((status) => {
      setEngines(status);
      if (!status.audiveris.ok && status.homr.ok) setEngine("homr");
    });
  }, []);

  useEffect(() => {
    const unsubscribe = window.yourpart.onJobEvent((event: JobEvent) => {
      if (event.type === "stage" && event.label) {
        setStage({ label: event.label, index: event.index ?? 0, total: event.total ?? 20 });
      } else if (event.type === "page" && event.message) {
        setStage({ label: event.message, index: 0, total: 20 });
      } else if (event.type === "log" && event.message) {
        setLogs((current) => [...current.slice(-80), event.message as string]);
      } else if (event.type === "error" && event.message) {
        setError(event.message);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  const summary: Summary | null = recognition?.summary ?? null;
  const voices = recognition?.voices ?? [];
  const selectedVoice = voices.find((voice) => voice.id === voiceId) ?? voices[0];

  useEffect(() => {
    if (!recognition || !selectedVoice) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      window.yourpart
        .preview({
          jobId: recognition.jobId,
          voiceId: selectedVoice.id,
          tempo,
          keepTempoChanges: changes,
          ritardando: changes,
        })
        .then((result) => {
          if (!cancelled) setPreview(result);
        })
        .catch(() => {
          if (!cancelled) setPreview(null);
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [recognition, selectedVoice, tempo, changes]);

  useEffect(() => {
    setAudio(null);
    setSavedPath(null);
  }, [voiceId, tempo, instrument, unroll, changes, metronome, recognition]);

  const start = useCallback(
    async (target: { path: string; name: string; size: number }, chosenEngine: EngineId) => {
      setFile(target);
      setPhase("working");
      setLogs([]);
      setError(null);
      setRecognition(null);
      setPreview(null);
      setAudio(null);
      setSavedPath(null);
      setStage({ label: "PDF wird vorbereitet", index: 0, total: 20 });
      const response = await window.yourpart.startRecognition({
        filePath: target.path,
        engine: chosenEngine,
        dpi,
        scan,
      });
      if (!response.ok || !response.result) {
        setError(response.error ?? "Unbekannter Fehler bei der Erkennung.");
        setPhase("error");
        return;
      }
      setRecognition(response.result);
      setVoiceId(response.result.voices[0]?.id ?? "");
      setTempo(null);
      setPhase("ready");
    },
    [dpi, scan],
  );

  const openFile = useCallback(async () => {
    const picked = await window.yourpart.openDialog();
    if (picked) await start(picked, engine);
  }, [engine, start]);

  const handleDropFile = useCallback(
    async (dropped: File) => {
      const filePath = window.yourpart.pathForFile(dropped);
      if (!filePath) {
        setError("Die Datei konnte nicht gelesen werden. Bitte über „PDF auswählen“ öffnen.");
        setPhase("error");
        return;
      }
      if (!filePath.toLowerCase().endsWith(".pdf")) {
        setError("Bitte eine PDF-Datei wählen – andere Formate liest YourPart noch nicht.");
        setPhase("error");
        return;
      }
      await start({ path: filePath, name: dropped.name, size: dropped.size }, engine);
    },
    [engine, start],
  );

  const rerunWith = useCallback(
    async (nextEngine: EngineId) => {
      if (!file) return;
      setEngine(nextEngine);
      await start(file, nextEngine);
    },
    [file, start],
  );

  const renderMp3 = useCallback(async () => {
    if (!recognition || !selectedVoice) return;
    setRendering(true);
    setError(null);
    const result = await window.yourpart.render({
      jobId: recognition.jobId,
      voiceId: selectedVoice.id,
      tempo,
      instrument,
      unroll,
      keepTempoChanges: changes,
      ritardando: changes,
      metronome,
    });
    setRendering(false);
    if (!result.ok || !result.url) {
      setError(result.error ?? "Die MP3 konnte nicht erzeugt werden.");
      return;
    }
    setAudio(result);
  }, [recognition, selectedVoice, tempo, instrument, unroll, changes, metronome]);

  const saveMp3 = useCallback(async () => {
    if (!audio?.path) return;
    const base = file?.name.replace(/\.pdf$/i, "") ?? "YourPart";
    const target = await window.yourpart.save({ sourcePath: audio.path, suggestedName: `${base}.mp3` });
    if (target) setSavedPath(target);
  }, [audio, file]);

  const reset = useCallback(() => {
    setPhase("idle");
    setFile(null);
    setRecognition(null);
    setPreview(null);
    setAudio(null);
    setSavedPath(null);
    setError(null);
    setLogs([]);
  }, []);

  const progress = useMemo(() => {
    if (!stage) return 4;
    return Math.min(96, Math.max(4, Math.round((stage.index / Math.max(1, stage.total)) * 100)));
  }, [stage]);

  const otherEngine: EngineId = engine === "audiveris" ? "homr" : "audiveris";
  const otherEngineReady =
    otherEngine === "homr" ? engines?.homr.ok !== false : engines?.audiveris.ok !== false;
  const needsSetup = engines && (!engines.audiveris.ok || !engines.musescore.ok);

  return (
    <div className="app">
      <header className="masthead">
        <div>
          <div className="wordmark">
            Your<span>Part</span>
          </div>
          <p className="tagline">Noten-PDF rein, Stimme als MP3 raus.</p>
        </div>
        <div className="engine-chips">
          <span className={`chip ${engines?.audiveris.ok ? "ok" : "off"}`}>Audiveris</span>
          <span className={`chip ${engines?.homr.ok ? "ok" : "off"}`}>KI (homr)</span>
          <span className={`chip ${engines?.musescore.ok ? "ok" : "off"}`}>MuseScore</span>
        </div>
      </header>

      {needsSetup && (
        <div className="notice">
          <strong>Engine fehlt.</strong> Bitte den enthaltenen Ordner <code>engines/</code> prüfen – YourPart braucht
          ihn vollständig, um Noten zu erkennen und Audio zu rendern.
        </div>
      )}

      {phase === "idle" && (
        <section className="panel">
          <DropZone onFile={handleDropFile} onPick={openFile} />
          <div className="setup">
            <div className="setup-block">
              <span className="setup-label">Erkennung</span>
              <div className="engine-picker">
                <button
                  type="button"
                  className={`engine-card ${engine === "audiveris" ? "active" : ""}`}
                  onClick={() => setEngine("audiveris")}
                  disabled={engines ? !engines.audiveris.ok : false}
                >
                  <span className="engine-name">Audiveris</span>
                  <span className="engine-desc">Schnell, stark bei gedruckten Noten. Liest Tempo und Bögen.</span>
                  <span className="engine-meta">ca. 10–30 s pro Seite</span>
                </button>
                <button
                  type="button"
                  className={`engine-card ${engine === "homr" ? "active" : ""}`}
                  onClick={() => setEngine("homr")}
                  disabled={engines ? !engines.homr.ok : false}
                >
                  <span className="engine-name">KI-Erkennung (homr)</span>
                  <span className="engine-desc">Gründlicher bei Scans und Fotos, findet auf mehr Seiten Noten.</span>
                  <span className="engine-meta">ca. 1–3 min pro Seite</span>
                </button>
              </div>
            </div>

            <div className="setup-row">
              <div className="setup-block">
                <span className="setup-label">Auflösung</span>
                <div className="segmented">
                  {QUALITY.map((option) => (
                    <button
                      key={option.dpi}
                      type="button"
                      className={dpi === option.dpi ? "active" : ""}
                      onClick={() => setDpi(option.dpi)}
                    >
                      {option.label}
                      <small>{option.hint}</small>
                    </button>
                  ))}
                </div>
              </div>
              <label className="checkbox">
                <input type="checkbox" checked={scan} onChange={(event) => setScan(event.target.checked)} />
                <span>
                  Scan-Modus
                  <small>stärkerer Kontrast, vergrößerte Seiten</small>
                </span>
              </label>
            </div>
            {engine === "homr" && (
              <p className="hint">Die KI liest das PDF direkt. Auflösung und Scan-Modus wirken nur bei Audiveris.</p>
            )}
          </div>
        </section>
      )}

      {phase === "working" && (
        <section className="panel working">
          <div className="working-head">
            <div className="spinner" aria-hidden />
            <div>
              <h2>{stage?.label ?? "Noten werden erkannt"}</h2>
              <p className="muted">
                {file?.name} · {engine === "audiveris" ? "Audiveris" : "KI (homr)"} · {dpi} dpi
              </p>
            </div>
          </div>
          <div className="bar">
            <div
              className={`bar-fill ${stage?.label?.startsWith("KI arbeitet") ? "busy" : ""}`}
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="log" ref={logRef}>
            {logs.length === 0 ? <span className="muted">Engine startet …</span> : logs.map((line, index) => <div key={index}>{line}</div>)}
          </div>
        </section>
      )}

      {phase === "ready" && recognition && summary && (
        <section className="panel result">
          <div className="result-head">
            <div>
              <h2>{file?.name}</h2>
              <p className="muted">
                {summary.title ? `${summary.title} · ` : ""}
                {summary.measures} Takte · {selectedVoice?.noteCount ?? 0} Noten ·{" "}
                {summary.timeSignature} · {keyLabel(summary.keyFifths)}
              </p>
            </div>
            <button type="button" className="ghost" onClick={reset}>
              Neue Datei
            </button>
          </div>

          <div className="result-grid">
            <div className="controls">
              {voices.length > 1 && (
                <label className="field">
                  <span>Stimme</span>
                  <select value={selectedVoice?.id ?? ""} onChange={(event) => setVoiceId(event.target.value)}>
                    {voices.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voice.label} ({voice.noteCount} Noten)
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="field">
                <span>
                  Tempo <small>BPM</small>
                </span>
                <div className="inline">
                  <input
                    type="number"
                    min={20}
                    max={300}
                    value={tempo ?? summary.tempo}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      setTempo(Number.isFinite(value) && value > 0 ? value : null);
                    }}
                  />
                  <button type="button" className="ghost small" onClick={() => setTempo(null)}>
                    erkannt ({summary.tempo})
                  </button>
                </div>
              </label>

              {summary.tempoSource === "default" ? (
                <p className="hint">
                  Kein Tempo im Notenbild gefunden. 120 BPM ist nur ein Startwert – bitte Tempo prüfen.
                </p>
              ) : (
                <p className="hint">
                  Tempo aus dem Notenbild: {summary.tempo} BPM
                  {summary.tempoSource === "words" && summary.tempoLabel ? ` („${summary.tempoLabel}“)` : ""}.
                </p>
              )}

              {recognition.tempoMarks.length > 0 && (
                <p className="hint">
                  Im Stück:{" "}
                  {recognition.tempoMarks.map((mark) => `Takt ${mark.measure} ${mark.label}`).join(" · ")}
                </p>
              )}

              {summary.rhythm && (summary.rhythm.over > 0 || summary.rhythm.under > 0 || summary.rhythm.pickup) && (
                <p className="hint">
                  Takt-Korrektur:{" "}
                  {summary.rhythm.over > 0 ? `${summary.rhythm.over} zu lange` : ""}
                  {summary.rhythm.over > 0 && summary.rhythm.under > 0 ? " und " : ""}
                  {summary.rhythm.under > 0 ? `${summary.rhythm.under} zu kurze` : ""}
                  {summary.rhythm.over > 0 || summary.rhythm.under > 0
                    ? ` Takte werden ausgeglichen${Math.abs(summary.rhythm.drift) >= 0.01 ? ` (${summary.rhythm.drift > 0 ? "+" : ""}${summary.rhythm.drift} Viertel)` : ""}.`
                    : ""}
                  {summary.rhythm.pickup ? " Auftakt bleibt Auftakt." : ""}
                  {summary.rhythm.measures.length > 0
                    ? ` Betroffen: Takt ${summary.rhythm.measures.slice(0, 8).join(", ")}${summary.rhythm.measures.length > 8 ? " …" : ""}.`
                    : ""}
                </p>
              )}

              <label className="checkbox">
                <input type="checkbox" checked={changes} onChange={(event) => setChanges(event.target.checked)} />
                <span>
                  Tempowechsel übernehmen
                  <small>auch Verlangsamungen wie rit. und Beschleunigungen</small>
                </span>
              </label>

              <label className="field">
                <span>Klang</span>
                <select value={instrument} onChange={(event) => setInstrument(event.target.value)}>
                  {(recognition.instruments ?? []).map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="checkbox">
                <input type="checkbox" checked={unroll} onChange={(event) => setUnroll(event.target.checked)} />
                <span>
                  Wiederholungen auflösen
                  <small>spielt das Stück von Anfang bis Ende</small>
                </span>
              </label>

              <label className="checkbox">
                <input type="checkbox" checked={metronome} onChange={(event) => setMetronome(event.target.checked)} />
                <span>
                  Metronom
                  <small>Klick auf jede Zählzeit, im Tempo des Stücks</small>
                </span>
              </label>

              <button type="button" className="primary" onClick={renderMp3} disabled={rendering}>
                {rendering ? "MP3 wird erzeugt …" : "MP3 erzeugen"}
              </button>

              {audio?.url && (
                <div className="audio-box">
                  <audio controls src={`${audio.url}&t=${Date.now()}`} />
                  <div className="audio-actions">
                    <button type="button" className="primary" onClick={saveMp3}>
                      Speichern unter …
                    </button>
                    <button type="button" className="ghost small" onClick={() => audio.path && window.yourpart.reveal(audio.path)}>
                      Im Ordner zeigen
                    </button>
                  </div>
                  {audio.size ? <span className="muted small">MP3 · {formatBytes(audio.size)}</span> : null}
                  {savedPath ? <span className="saved">Gespeichert: {savedPath}</span> : null}
                </div>
              )}

              {otherEngineReady && (
                <button type="button" className="link" onClick={() => rerunWith(otherEngine)}>
                  Mit {otherEngine === "homr" ? "KI-Erkennung" : "Audiveris"} neu erkennen
                </button>
              )}
            </div>

            <div className="preview">
              <div className="preview-head">
                <span className="setup-label">Erkannte Noten</span>
                <span className="muted small">
                  {preview ? `${preview.notes.length} Noten · ${preview.duration.toFixed(1)} s` : "…"}
                </span>
              </div>
              <PianoRoll notes={preview?.notes ?? []} duration={preview?.duration ?? 0} />
              <p className="hint">
                Jeder Balken ist eine erkannte Note. Stimmt hier etwas nicht, lohnt der Wechsel auf die andere
                Engine.
              </p>
            </div>
          </div>
        </section>
      )}

      {phase === "error" && (
        <section className="panel error-panel">
          <h2>Das hat nicht geklappt</h2>
          <pre className="error-text">{error}</pre>
          <div className="error-actions">
            <button type="button" className="primary" onClick={reset}>
              Andere Datei versuchen
            </button>
            {file && otherEngineReady && (
              <button type="button" className="ghost" onClick={() => rerunWith(otherEngine)}>
                Mit {otherEngine === "homr" ? "KI-Erkennung" : "Audiveris"} versuchen
              </button>
            )}
          </div>
        </section>
      )}

      <footer className="footer">
        <span>
          YourPart 1.2 · läuft komplett offline · Notenerkennung: Audiveris &amp; homr (AGPL-3.0), Audio: MuseScore
          (GPL-3.0)
        </span>
      </footer>
    </div>
  );
}
