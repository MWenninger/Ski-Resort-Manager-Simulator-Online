// Bildzeit-Aufschlüsselung für die Leistungsmessung. Rein: bekommt fertige Dauern in ms,
// liest selbst keine Uhr (die misst `session.ts`, nur im Entwicklungsserver). Hält die letzten `FRAME_WINDOW` Bilder.

/** Zahl der Bilder im gleitenden Fenster (bei 30–60 Bildern/s etwa 2–4 Sekunden). */
export const FRAME_WINDOW = 120;

export interface FrameSample {
  /** Abstand zum vorigen gezeichneten Bild (ms), daraus die Bildrate. */
  readonly interval: number;
  /** Dauer je Abschnitt (ms), z. B. `sim`, `view:createTerrainView`, `render`. */
  readonly parts: Readonly<Record<string, number>>;
  /** Simulationsschritte in diesem Bild. */
  readonly steps: number;
}

export interface PartSummary {
  readonly mean: number;
  readonly p95: number;
  readonly max: number;
}

export interface FrameSummary {
  readonly frames: number;
  /** Bilder pro Sekunde aus dem mittleren Abstand. */
  readonly fps: number;
  readonly interval: PartSummary;
  /** Summe aller gemessenen Abschnitte (CPU-Zeit im Hauptfaden). */
  readonly cpu: PartSummary;
  readonly steps: PartSummary;
  /** Abschnitte absteigend nach Mittelwert. */
  readonly parts: ReadonlyArray<{ readonly name: string } & PartSummary>;
}

function summarize(values: readonly number[]): PartSummary {
  if (values.length === 0) return { mean: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  return { mean: round(mean), p95: round(p95), max: round(sorted[sorted.length - 1] ?? 0) };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export class FrameProfile {
  private readonly samples: FrameSample[] = [];

  constructor(private readonly window = FRAME_WINDOW) {}

  record(sample: FrameSample): void {
    this.samples.push(sample);
    if (this.samples.length > this.window) this.samples.shift();
  }

  reset(): void {
    this.samples.length = 0;
  }

  summary(): FrameSummary {
    const names = new Set<string>();
    for (const sample of this.samples) for (const name of Object.keys(sample.parts)) names.add(name);
    const parts = [...names]
      .map((name) => ({ name, ...summarize(this.samples.map((s) => s.parts[name] ?? 0)) }))
      .sort((a, b) => b.mean - a.mean);
    const interval = summarize(this.samples.map((s) => s.interval));
    const cpu = summarize(this.samples.map((s) => Object.values(s.parts).reduce((sum, v) => sum + v, 0)));
    return {
      frames: this.samples.length,
      fps: interval.mean > 0 ? round(1000 / interval.mean) : 0,
      interval,
      cpu,
      steps: summarize(this.samples.map((s) => s.steps)),
      parts,
    };
  }
}
