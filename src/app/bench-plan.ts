// Leistungstest per Knopf (Einstellungsfenster): reine Logik ohne DOM, Uhr und Three.js.
// Plan der Messschritte, Median der Bildabstände, Differenzen zur Ausgangslage und Textausgabe.
// Das Messen selbst (requestAnimationFrame, Einstellungen setzen) steht in `ui/bench-panel.ts`.
import type { Quality, Settings } from './settings';

/** Ein Messschritt: welche Einstellungen er über die Ausgangslage legt und ob Wolken/Sonne laufen. */
export interface BenchStep {
  id: string;
  label: string;
  /** Kurz: was dieser Schritt abschaltet. */
  detail: string;
  /** Überschreibt die Ausgangs-Einstellungen. */
  patch: Partial<Settings>;
  /** Wolken und Sonne im Himmel an (true) oder aus (false). */
  skyExtras: boolean;
  /** Schritt ändert mehrere Dinge zugleich und zählt nicht für „Größter Gewinn“. */
  combined: boolean;
}

export const BENCH_STEPS: readonly BenchStep[] = [
  { id: 'base', label: 'Ausgangslage', detail: 'aktuelle Einstellungen', patch: {}, skyExtras: true, combined: false },
  { id: 'shadow-off', label: 'Schatten aus', detail: 'keine Schattenkarte', patch: { shadowMode: 'off' }, skyExtras: true, combined: false },
  { id: 'shadow-single', label: 'Nur eine Schattenkarte', detail: 'nahe Schattenkarte weg', patch: { shadowMode: 'single' }, skyExtras: true, combined: false },
  { id: 'aa-off', label: 'Kantenglättung aus', detail: 'weder FXAA noch SMAA', patch: { antiAlias: 'none' }, skyExtras: true, combined: false },
  { id: 'snow-off', label: 'Schneefall aus', detail: 'keine Flocken', patch: { snowfall: 'off' }, skyExtras: true, combined: false },
  { id: 'sky-off', label: 'Wolken und Sonne aus', detail: 'Himmel ohne Wolken, Sonne, Fernberge', patch: {}, skyExtras: false, combined: false },
  { id: 'q-medium', label: 'Stufe „Mittel“ (ändert mehreres zugleich)', detail: 'Stufe Mittel mit allen Folgen (Pixel, Schatten, Material, Reichweiten)', patch: { quality: 'medium' }, skyExtras: true, combined: true },
  { id: 'q-low', label: 'Stufe „Niedrig“ (ändert mehreres zugleich)', detail: 'Stufe Niedrig mit allen Folgen (u. a. einfaches Material)', patch: { quality: 'low' }, skyExtras: true, combined: true },
  { id: 'all-off', label: 'Alles zusammen aus', detail: 'Schatten, Kantenglättung, Schneefall, Wolken aus', patch: { shadowMode: 'off', antiAlias: 'none', snowfall: 'off' }, skyExtras: false, combined: true },
];

/** Einschwingzeit vor der Messung (ms) und Messdauer je Schritt (ms, inklusive Einschwingzeit). */
export const BENCH_WARMUP_MS = 500;
export const BENCH_STEP_MS = 3000;

/** Ergebnis eines Schritts; `diffMs` = Bildzeit minus Ausgangslage (negativ = schneller). */
export interface BenchResult {
  step: BenchStep;
  frames: number;
  medianMs: number;
  fps: number;
  diffMs: number;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Median der Bildabstände aus den Zeitstempeln (ms) der Animationsbilder; Bilder in den ersten `warmupMs`
 * nach dem ersten Zeitstempel zählen nicht. Weniger als zwei Bilder danach ergibt 0.
 */
export function medianFrameMs(timestamps: readonly number[], warmupMs: number = BENCH_WARMUP_MS): { medianMs: number; frames: number } {
  if (timestamps.length < 2) return { medianMs: 0, frames: 0 };
  const start = timestamps[0]! + warmupMs;
  const used = timestamps.filter((t) => t >= start);
  const deltas: number[] = [];
  for (let i = 1; i < used.length; i += 1) deltas.push(used[i]! - used[i - 1]!);
  return { medianMs: median(deltas), frames: deltas.length };
}

export function fpsFromMs(ms: number): number {
  return ms > 0 ? 1000 / ms : 0;
}

/** Baut die Ergebniszeile eines Schritts; die Differenz bezieht sich auf `baseMs` (Ausgangslage). */
export function makeResult(step: BenchStep, timestamps: readonly number[], baseMs: number | null): BenchResult {
  const { medianMs, frames } = medianFrameMs(timestamps);
  return { step, frames, medianMs, fps: fpsFromMs(medianMs), diffMs: baseMs === null ? 0 : medianMs - baseMs };
}

/** Der Schritt mit dem größten Gewinn unter den Einzelschaltern (ohne Ausgangslage und Sammelschritte), sonst null. */
export function biggestGain(results: readonly BenchResult[]): BenchResult | null {
  let best: BenchResult | null = null;
  for (const r of results) {
    if (r.step.id === 'base' || r.step.combined || r.frames === 0) continue;
    if (r.diffMs < 0 && (best === null || r.diffMs < best.diffMs)) best = r;
  }
  return best;
}

export function formatMs(ms: number): string {
  return ms.toFixed(1).replace('.', ',');
}

export function formatDiff(ms: number): string {
  if (Math.abs(ms) < 0.05) return '±0,0';
  return `${ms > 0 ? '+' : '−'}${formatMs(Math.abs(ms))}`;
}

export function gainLine(results: readonly BenchResult[]): string {
  const best = biggestGain(results);
  if (!best) return 'Größter Gewinn: keiner der Einzelschalter bringt messbar etwas (Bildrate evtl. durch die Bildschirmfrequenz begrenzt).';
  return `Größter Gewinn: ${best.step.label} (${formatDiff(best.diffMs)} ms je Bild, ${formatMs(best.medianMs)} ms statt ${formatMs(best.medianMs - best.diffMs)} ms)`;
}

/** Umgebung der Messung (Stufe, Fenstergröße, Pixeldichte), vom DOM-Teil geliefert. */
export interface BenchEnvironment {
  quality: Quality;
  width: number;
  height: number;
  pixelRatio: number;
}

const QUALITY_NAMES: Record<Quality, string> = { low: 'Niedrig', medium: 'Mittel', high: 'Hoch' };

export function environmentLine(env: BenchEnvironment): string {
  return `Stufe ${QUALITY_NAMES[env.quality]}, Fenster ${env.width} × ${env.height}, devicePixelRatio ${env.pixelRatio}`;
}

/** Ergebnis als Text zum Kopieren. */
export function formatReport(results: readonly BenchResult[], env: BenchEnvironment): string {
  const lines = ['Ski-Sim Leistungstest', environmentLine(env), ''];
  for (const r of results) {
    const diff = r.step.id === 'base' ? '' : `  ${formatDiff(r.diffMs)} ms`;
    lines.push(`${r.step.label}: ${formatMs(r.medianMs)} ms, ${r.fps.toFixed(1).replace('.', ',')} Bilder/s${diff}`);
  }
  lines.push('', gainLine(results));
  lines.push('Hinweis: Die Stufen „Mittel“ und „Niedrig“ und „Alles zusammen“ ändern mehrere Dinge zugleich. Die Bildrate ist durch die Bildschirmfrequenz (meist 60) nach oben begrenzt.');
  return lines.join('\n');
}
