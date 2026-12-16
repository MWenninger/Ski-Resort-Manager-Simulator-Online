// Einführung und Hinweise (Schnell-Einführung inzwischen): reine Regeln, ohne DOM. Fünf kurze Schritte führen
// durch den ersten Lift mit Piste, den Start und das Fahren; welcher Schritt dran ist, ergibt sich aus Zustand, Werkzeug und Start
// (nichts davon im Spielstand).
import type { ToolId } from '../app/view';
import { withinConnectionRadius } from '../core/connect';
import type { GameState, Vec2 } from '../core/state';
import { CONNECTION_RADIUS_TEXT, GARAGE_CAPACITY, LODGING_PERCENT, REFUND_PERCENT } from './rule-text';

export interface IntroStep {
  title: string;
  text: string;
  /** Knopf, der leuchtet (Wert des Attributs `data-intro`); fehlt = keiner. */
  target?: string;
}

/**
 * Schnell-Einführung: fünf kurze Schritte, je ein Satz, der passende Knopf leuchtet. Der letzte (selbst fahren)
 * ist freiwillig und schließt die Einführung ab.
 */
export const INTRO_STEPS: readonly IntroStep[] = [
  {
    title: '1 von 5: Lift wählen',
    text: 'Klicke unten auf „Lift“. Ansicht: rechte Maustaste ziehen verschiebt, Mausrad zoomt.',
    target: 'tool-lift',
  },
  {
    title: '2 von 5: Lift setzen',
    text: 'Klicke unten im Tal die Talstation, dann weiter oben am Hang die Bergstation.',
  },
  {
    title: '3 von 5: Piste bauen',
    text: `Wähle „Piste“, klicke an der Bergstation (höchstens ${CONNECTION_RADIUS_TEXT} m daneben), dann talwärts bis zur Talstation und doppelklicke.`,
    target: 'tool-piste',
  },
  {
    title: '4 von 5: Spiel starten',
    text: 'Drücke die Leertaste oder einen Tempo-Knopf: jetzt kommen Gäste.',
    target: 'speed',
  },
  {
    title: '5 von 5: Selbst fahren',
    text: 'Klicke auf „Fahren“ und fahr deine Piste hinunter; „Zurück zum Bauen“ oben rechts oder Escape bringt dich zurück.',
    target: 'drive',
  },
];

/** Was die Einführung liest: Lifte und Pisten aus dem Zustand, das gewählte Werkzeug und ob das Spiel schon lief. */
export interface IntroInput {
  readonly state: Pick<GameState, 'lifts' | 'pistes'>;
  readonly tool: ToolId;
  /** Das Spiel lief in dieser Sitzung schon einmal (Tempo über 0; bleibt danach wahr). */
  readonly started: boolean;
}

/** Welcher Schritt der Einführung dran ist (Index in `INTRO_STEPS`), aus Zustand, Werkzeug und Start. */
export function introStepIndex(input: IntroInput): number {
  const { state } = input;
  if (state.lifts.length === 0) return input.tool === 'lift' ? 1 : 0;
  // Erst wenn eine Piste an einer Berg- oder Mittelstation beginnt, ist der Lift angebunden (sonst bleibt der Schritt stehen).
  if (!state.pistes.some((piste) => startsAtStation(state, piste.points[0]))) return 2;
  return input.started ? 4 : 3;
}

/** Speicherschlüssel „Einführung erledigt“ je Welt (Seed): sie erscheint in jeder neuen Welt einmal, bis man sie wegklickt. */
export function introStorageKey(seed: number): string {
  return `ski-sim:intro-done:${(seed >>> 0).toString(16)}`;
}

function startsAtStation(state: Pick<GameState, 'lifts'>, start: Vec2 | undefined): boolean {
  if (!start) return false;
  return state.lifts.some((lift) => withinConnectionRadius(lift.top, start) || (lift.middle !== undefined && withinConnectionRadius(lift.middle, start)));
}

/**
 * Bedienhinweis zum gewählten Werkzeug (null: kein Hinweis). Steht nur hier, über der Werkzeugleiste:
 * ein Satz je Werkzeug mit Maus und Tasten. Das Bau-Label am Mauszeiger zeigt dagegen nur Ergebnis, Grund und nächsten Schritt.
 */
export const TOOL_HINTS: Readonly<Record<ToolId, string | null>> = {
  none: null,
  lift: 'Lift: erst Talstation, dann Bergstation anklicken; Esc oder Rechtsklick bricht ab.',
  piste: 'Piste: Punkte von oben nach unten klicken; Doppelklick oder Enter baut, Rücktaste nimmt den letzten Punkt zurück.',
  edit: 'Piste ändern: Piste anklicken, Punkte versetzen oder unten anhängen; Enter übernimmt, Esc verwirft.',
  hut: 'Hütte: Berghütte oder Gipfelrestaurant (nur über der Baumgrenze) im Auswahlfenster wählen, dann neben Piste oder Station klicken (höchstens 60 m von der Pistenmitte); Y und X drehen, gestrichelt ist der erlaubte Bereich.',
  garage: `Garage: Platz anklicken (Y und X drehen); gestrichelt der Arbeitsbereich mit 1 und mit ${GARAGE_CAPACITY} Raupen, Raupen kaufst du danach im Info-Fenster.`,
  terraform: 'Gelände formen: Modus und Größe im Auswahlfenster wählen, dann mit gehaltener Maustaste im Gelände ziehen.',
  hotel: `Hotel: nur in der markierten Dorfzone neben dem Parkplatz setzen (Y und X drehen); rund ${LODGING_PERCENT} % der Gäste übernachten und brauchen Betten.`,
  land: 'Land kaufen: einen Block links oder rechts der Karte anklicken; gestrichelt sind die käuflichen Blöcke, der Preis steht am Zeiger.',
  info: 'Info: Lift, Piste, Hütte, Garage, Hotel oder Parkplatz anklicken.',
  drive: 'Fahren: eine Stelle im Gelände anklicken (nicht im Fels), dort startest du als Skifahrer; „Zurück zum Bauen“ oder Escape führt zurück.',
  demolish: `Abreißen: Anlage anklicken (${REFUND_PERCENT} % der Baukosten kommen zurück).`,
};
