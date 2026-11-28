// Welches Fenster liegt wo und was schließt was (reine Funktionen, ohne DOM; Fenster-Verwalter: panel-manager.ts).
// Bilanz, Bank und „Pisten nach Art“ docken links unter der Status-Karte an, das Info-Fenster rechts unter dem
// Bau-Menü. Immer nur eines dieser Fenster ist offen.
import type { ToolId } from '../app/view';

/** Die nicht modalen Fenster der Ebene `--z-panel`. */
export type PanelId = 'day' | 'loan' | 'pisteTypes' | 'info';
export type PanelSide = 'left' | 'right';

export const PANEL_IDS: readonly PanelId[] = ['day', 'loan', 'pisteTypes', 'info'];

/** Seite, an der ein Fenster andockt. */
export const PANEL_SIDE: Record<PanelId, PanelSide> = {
  day: 'left',
  loan: 'left',
  pisteTypes: 'left',
  info: 'right',
};

/** Fenster einer Seite in der Reihenfolge von `PANEL_IDS`. */
export function panelsOnSide(side: PanelSide): PanelId[] {
  return PANEL_IDS.filter((id) => PANEL_SIDE[id] === side);
}

/** Öffnet sich `open`, schließen alle anderen aus `all` (ohne Doppelte, ohne `open` selbst). */
export function panelsToClose(open: PanelId, all: readonly PanelId[]): PanelId[] {
  return [...new Set(all)].filter((id) => id !== open);
}

/**
 * Ob das Auswahlfenster eines Werkzeugs (Lift, Piste, Gelände) sichtbar ist: nur bei einem seiner Werkzeuge und nie,
 * solange das Info-Fenster offen ist (beide teilen sich die rechte Spalte unter dem Bau-Menü).
 */
export function pickerVisible(active: ToolId, ownTools: readonly ToolId[], infoOpen: boolean): boolean {
  return !infoOpen && ownTools.includes(active);
}
