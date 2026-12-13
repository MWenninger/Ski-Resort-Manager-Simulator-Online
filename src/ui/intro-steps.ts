// Einführung und Hinweise: reine Regeln, ohne DOM. Der erste Lift mit Piste führt Schritt für Schritt
// durch das Spiel; welcher Schritt dran ist, ergibt sich allein aus dem Zustand (nichts wird extra gespeichert).
import type { ToolId } from '../app/view';
import { withinConnectionRadius } from '../core/connect';
import type { GameState, Vec2 } from '../core/state';
import { CONNECTION_RADIUS_TEXT, GARAGE_CAPACITY, LODGING_PERCENT, REFUND_PERCENT } from './rule-text';

export interface IntroStep {
  title: string;
  text: string;
}

/** Schritte in Reihenfolge; der letzte ist der Abschluss. */
export const INTRO_STEPS: readonly IntroStep[] = [
  {
    title: '1 von 3: Baue einen Lift',
    text: 'Das Spiel startet pausiert: Leertaste oder ein Tempo-Knopf links setzt es in Gang. Wähle unten „Lift“ (Taste L). Klicke erst die Talstation im Tal an, dann die Bergstation weiter oben am Hang. Mit der Maus kannst du die Ansicht verschieben (rechte Maustaste ziehen) und mit dem Mausrad zoomen.',
  },
  {
    title: '2 von 3: Baue eine Piste',
    text: `Wähle unten „Piste“ (Taste P). Klicke an der Bergstation des Lifts (höchstens ${CONNECTION_RADIUS_TEXT} m daneben, sonst bleibt die Piste ohne Anschluss) und dann in Schritten talwärts bis zur Talstation. Doppelklick oder Enter schließt die Piste ab. Grün in der Vorschau heißt: baubar.`,
  },
  {
    title: '3 von 3: Geschafft!',
    text: 'Ab jetzt kommen Gäste. Mit Leertaste hältst du das Spiel an, mit den Tempo-Knöpfen links beschleunigst du es. Achte auf die Warnungen links, baue weitere Lifte, Pisten und Hütten und behalte dein Konto im Blick. Alles Weitere steht unter „Hilfe“.',
  },
];

/** Welcher Schritt der Einführung dran ist (Index in `INTRO_STEPS`), aus dem Zustand. */
export function introStepIndex(state: Pick<GameState, 'lifts' | 'pistes'>): number {
  if (state.lifts.length === 0) return 0;
  // Erst wenn eine Piste an einer Berg- oder Mittelstation beginnt, ist der Lift angebunden (sonst bleibt der Schritt stehen).
  return state.pistes.some((piste) => startsAtStation(state, piste.points[0])) ? 2 : 1;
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
  drive: 'Fahren: eine Stelle im Gelände anklicken (nicht im Fels), dort startest du als Skifahrer; Escape führt zurück.',
  demolish: `Abreißen: Anlage anklicken (${REFUND_PERCENT} % der Baukosten kommen zurück).`,
};
