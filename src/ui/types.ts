export type EngineStatus = {
  audiveris: { ok: boolean; detail: string };
  homr: { ok: boolean; detail: string };
  musescore: { ok: boolean; detail: string };
};

export type EngineId = "audiveris" | "homr";

export type Voice = {
  id: string;
  partId: string;
  staff: number;
  name: string;
  label: string;
  noteCount: number;
};

export type RhythmFixes = {
  over: number;
  under: number;
  pickup: boolean;
  drift: number;
  measures: number[];
};

export type Summary = {
  timeSignature: string;
  keyFifths: number;
  tempo: number;
  tempoSource?: "mark" | "words" | "default";
  tempoLabel?: string;
  measures: number;
  parts: number;
  title: string;
  rhythm?: RhythmFixes;
};

export type Instrument = { id: string; label: string };

export type PreviewNote = { s: number; d: number; p: number };

export type JobEvent = {
  type: "start" | "page" | "stage" | "log" | "error";
  message?: string;
  jobId?: string;
  page?: number;
  count?: number;
  stage?: string;
  label?: string;
  index?: number;
  total?: number;
};

export type TempoMark = { measure: number; label: string };

export type RecognitionResult = {
  jobId: string;
  voices: Voice[];
  summary: Summary;
  tempo: number;
  tempoMarks: TempoMark[];
  instruments: Instrument[];
};

export type RenderResult = {
  ok: boolean;
  path?: string;
  size?: number;
  url?: string;
  error?: string;
};

declare global {
  interface Window {
    yourpart: {
      engineStatus(): Promise<EngineStatus>;
      openDialog(): Promise<{ path: string; name: string; size: number } | null>;
      startRecognition(options: {
        filePath: string;
        engine: EngineId;
        dpi: number;
        scan: boolean;
      }): Promise<{ ok: boolean; result?: RecognitionResult; error?: string }>;
      preview(options: {
        jobId: string;
        voiceId: string;
        tempo: number | null;
        keepTempoChanges: boolean;
        ritardando: boolean;
      }): Promise<{
        notes: PreviewNote[];
        duration: number;
        noteCount: number;
      }>;
      render(options: {
        jobId: string;
        voiceId: string;
        tempo: number | null;
        instrument: string;
        unroll: boolean;
        keepTempoChanges: boolean;
        ritardando: boolean;
        metronome: boolean;
      }): Promise<RenderResult>;
      save(options: { sourcePath: string; suggestedName: string }): Promise<string | null>;
      reveal(filePath: string): Promise<boolean>;
      pathForFile(file: File): string | null;
      onJobEvent(handler: (event: JobEvent) => void): () => void;
    };
  }
}
