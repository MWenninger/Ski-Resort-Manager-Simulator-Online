// Budgets für Dreiecke und Zeichenaufrufe je Kamerapunkt (Säule Leistung in
// ). Reine Daten und Auswertung ohne three.js und DOM. Gemessen wird im Browser mit
// `await __grafik.checkBudget()` (`app/dev-hooks.ts`): Stufe „hoch“, inklusive Schattenlauf. Ein Test in `npm test` ist ohne
// Browser nicht möglich; diese Datei prüft nur die Auswertung.
import type { GrafikPointName } from './grafik-points';

/** Grenzen eines Modus: Dreiecke und Zeichenaufrufe je Bild. */
export interface RenderBudget {
  readonly triangles: number;
  readonly calls: number;
}

export type BudgetMode = 'drive' | 'strategy';

/** Budgets der Stufe „hoch“ (Dreiecke und Aufrufe des ganzen Bildes, Schattenlauf eingerechnet). */
export const RENDER_BUDGETS: Readonly<Record<BudgetMode, RenderBudget>> = {
  drive: { triangles: 1_200_000, calls: 250 },
  strategy: { triangles: 1_500_000, calls: 350 },
};

/** Kamerapunkt → Modus (Fahrmodus-Punkte beginnen mit `drive-`, Strategie-Punkte mit `strategy-`). */
export function budgetModeOf(point: GrafikPointName | string): BudgetMode {
  return point.startsWith('drive') ? 'drive' : 'strategy';
}

/** Das Mindeste, das `checkBudget` von einer Messung braucht (passt zu `GrafikMeasurement` aus `dev-hooks.ts`). */
export interface BudgetMeasurement {
  readonly point: { readonly name: string };
  readonly stats: { readonly render: { readonly triangles: number; readonly calls: number } } | null;
}

export interface BudgetViolation {
  readonly point: string;
  readonly mode: BudgetMode;
  readonly metric: 'triangles' | 'calls';
  readonly value: number;
  readonly limit: number;
}

/** Alle Überschreitungen (Wert > Grenze); Punkte ohne Messung (`stats` null) werden übersprungen. Reihenfolge wie die Messungen. */
export function checkBudget(measurements: readonly BudgetMeasurement[], budgets: Readonly<Record<BudgetMode, RenderBudget>> = RENDER_BUDGETS): BudgetViolation[] {
  const out: BudgetViolation[] = [];
  for (const { point, stats } of measurements) {
    if (!stats) continue;
    const mode = budgetModeOf(point.name);
    const budget = budgets[mode];
    if (stats.render.triangles > budget.triangles) out.push({ point: point.name, mode, metric: 'triangles', value: stats.render.triangles, limit: budget.triangles });
    if (stats.render.calls > budget.calls) out.push({ point: point.name, mode, metric: 'calls', value: stats.render.calls, limit: budget.calls });
  }
  return out;
}

/** Eine Zeile je Überschreitung für die Konsole. */
export function describeViolation(v: BudgetViolation): string {
  const unit = v.metric === 'triangles' ? 'Dreiecke' : 'Zeichenaufrufe';
  return `${v.point}: ${v.value.toLocaleString('de-DE')} ${unit} > ${v.limit.toLocaleString('de-DE')} (${v.mode})`;
}
