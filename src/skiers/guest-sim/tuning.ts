// Stellgrößen der Gästesimulation (Konstanten und kleine reine Formeln), aus sim.ts herausgelöst.
import { seatSpacing } from '../../core/geometry';
import type { SkillLevel } from '../../core/state';
import type { LiftInfo } from '../network';

/** Höchstens so viele Gäste gleichzeitig im Gebiet. */
export const MAX_GUESTS = 6000;
/** Längere erwartete Wartezeit (Spielsekunden) nimmt kein Gast in Kauf. */
export const MAX_WAIT = 15 * 60;
/** Wer so lange schon ansteht, gibt auf und geht. */
export const GIVE_UP_WAIT = 2 * MAX_WAIT;
/**
 * Talweg-Suche nur so lange nach dem Aufenthaltsende (Spielsekunden); danach R6 mit beliebiger Strecke
 * bzw. der gerade Fußweg. Sicherung gegen Schleifen zusätzlich zur Regel „nur echt kleinere Restzeit“: jede Entscheidung
 * auf dem Talweg kostet Spielzeit (Fahrt, Abfahrt, Fußweg), also endet der Heimweg spätestens nach diesem Fenster.
 */
export const EXIT_SEARCH_WINDOW = 2 * 3600;
/** Aufenthaltsdauer in Spielstunden. */
export const STAY_HOURS: readonly [number, number] = [1.5, 3.5];
/**
 * Anteile der Könnensstufen bei der Ankunft (inzwischen 30/45/25 %, vorher 35/45/20 %). Zusammen mit PISTE_PREFERENCE
 * (src/skiers/network.ts) ergibt das bei freien Pisten etwa 40 % blaue, 40 % rote und 20 % schwarze Abfahrten.
 */
export const SKILL_WEIGHTS: readonly (readonly [SkillLevel, number])[] = [
  ['beginner', 0.3],
  ['intermediate', 0.45],
  ['expert', 0.25],
];
/**
 * Grundtempo auf der Piste in m/s, je Gast fest innerhalb der Spanne. Effektives Tempo einer ganzen Abfahrt mit
 * Pausen, Stehenbleiben und Kurven (halbiert von 5–8 / 8–12 / 11–16, sonst blieben die Pisten auch
 * hinter voll ausgelasteten Gondeln halb leer).
 */
export const SKI_SPEED: Record<SkillLevel, readonly [number, number]> = {
  beginner: [2.5, 4],
  intermediate: [4, 6],
  expert: [5.5, 8],
};
/** Ab diesem Gefälle bremsen Anfänger deutlich. */
export const BEGINNER_STEEP = 0.2;
/**
 * Tempofaktor nach Gefälle (speedFactor in timing.ts): Anfänger über BEGINNER_STEEP verlieren BEGINNER_BRAKE je
 * Gefälle-Einheit, höchstens bis BEGINNER_MIN_FACTOR; alle anderen fahren SLOPE_BASE_FACTOR plus SLOPE_GAIN × Gefälle,
 * das Gefälle zählt dabei höchstens bis SLOPE_GAIN_CAP.
 */
export const BEGINNER_MIN_FACTOR = 0.45;
export const BEGINNER_BRAKE = 2.5;
export const SLOPE_BASE_FACTOR = 0.9;
export const SLOPE_GAIN_CAP = 0.6;
export const SLOPE_GAIN = 0.3;
/** Fahrzeit (Spielsekunden) eines Lifts ohne Tempo: praktisch nie am Ziel. */
export const NO_SPEED_RIDE_SECONDS = 1e7;
/**
 * Untergrenze des Tempos auf der Piste (m/s), damit niemand stehen bleibt. Inzwischen dürfen Pisten fast
 * waagerecht sein (ab 2 m Höhenunterschied); das Tempo hängt aber kaum am Gefälle: bei 0 % fahren Anfänger
 * 2,5–4 m/s, Fortgeschrittene 3,6–5,4 m/s, Experten 4,95–7,2 m/s (200 m flach also in höchstens 80 Spielsekunden).
 * Die Grenze sichert das ab (langsamster Fall: Anfänger am Steilhang 1,125 m/s).
 * Achtung: wirkt nicht in der Simulation (die Abfahrtszeit kommt aus `runProfile` ohne Untergrenze); nur `skiSpeed`
 * (timing.ts) benutzt sie, und das nur in Tests.
 */
export const MIN_SKI_SPEED = 1;
/** Gäste ohne Möglichkeit schauen sich so weit um (m), bevor sie gehen. */
export const BROWSE_DISTANCE = 30;
/**
 * Aufstellung der Schlange auf echte Abstände (Maßstab, Welle C1): Gäste pro Reihe (fünf nebeneinander, 3,5 m breit),
 * Reihenabstand 1,0 m (Wartende dicht hintereinander), Abstand der ersten Reihe zur Station 3,5 m, Seitenabstand 0,7 m.
 * Das Ende einer Schlange mit 100 Wartenden liegt damit rund 24 m (vorher 59 m) vor der Station.
 */
export const QUEUE_ROW = 5;
export const QUEUE_ROW_SPACING = 1.0;
export const QUEUE_START = 3.5;
export const QUEUE_SIDE_SPACING = 0.7;
/** Faktor auf das Gewicht der zuletzt gefahrenen Piste. */
export const REPEAT_PISTE_WEIGHT = 0.4;
/**
 * Faktor auf das Gewicht des zuletzt gefahrenen Lifts (`Guest.lastLiftId`) bei der Liftwahl, nur wenn mehr als ein
 * Lift zur Wahl steht: Gäste wechseln öfter den Lift, statt an einem hängen zu bleiben .
 */
export const REPEAT_LIFT_WEIGHT = 0.5;
/**
 * Gewicht eines Umstiegs (Fußweg von der Bergstation zu einem anderen Lift) gegenüber den Pisten an der
 * Bergstation: Der Umstieg zählt wie eine weitere Piste. Sein Gewicht ist TRANSFER_WEIGHT × die beste passende
 * Piste am Ziellift nach Vorliebe, Belegung und Zustand (transferAppeal), dazu Gehzeit und Wartezeit wie bei der
 * Liftwahl. Vorher war das Gewicht fest 3 (ohne Belegung und Ziel): Gegen eine blaue Piste (Anfänger 1) stiegen an
 * einer Bergstation mit oberem Lift rund drei Viertel aller Gäste um, die untere Strecke blieb leer.
 */
export const TRANSFER_WEIGHT = 1;
/**
 * Liftwahl: gewichtete Zufallswahl, Gewicht = exp(−Gehzeit / WALK_TAU) × exp(−Wartezeit / WAIT_TAU).
 * Nähere Lifte mit kürzerer Schlange sind wahrscheinlicher, aber nie die einzige Wahl; eine Schlange von
 * 10 Minuten senkt das Gewicht auf etwa 8 %. Bei der Ankunft zählt zusätzlich die Kapazität des Zubringers.
 */
export const WALK_TAU = 600;
export const WAIT_TAU = 240;
/**
 * Lastverteilung: Volle Pisten werden gemieden. Das Gewicht einer Piste wird mit
 * crowdFactor(Belegung) = exp(−CROWD_AVOIDANCE × Belegung²) multipliziert (Belegung = Gäste / Platz, siehe load.ts):
 * leer 1, halb voll 0,69, 80 % 0,38, voll 0,22, 150 % 0,03. Das gilt für die Wahl einer Piste (pisteOptions) und
 * für Umstiege; bei der Liftwahl im Tal zählt stattdessen die Gesamtlast des Gebiets (AREA_CROWD_AVOIDANCE).
 */
export const CROWD_AVOIDANCE = 1.5;
/**
 * Liftwahl im Tal und an Pistenenden (liftAppeal) und Ausstieg an der Mittelstation (chooseAtMiddle): Faktor nach der
 * Gesamtlast des Gebiets hinter dem Lift bzw. der Station (Gäste / Platz aller Pisten dort, areaLoad),
 * exp(−AREA_CROWD_AVOIDANCE × Last²): 20 % 0,73, 30 % 0,49, 50 % 0,14, ab AREA_LOAD_CAP 70 % fest 0,02. Steiler als
 * CROWD_AVOIDANCE, weil die Gebietslast ein Mittel ist (einzelne Pisten liegen darüber) und weil Fußweg (WALK_TAU) und
 * REPEAT_LIFT_WEIGHT die Gäste sonst beim nächsten Lift halten: an einem Beispielberg verließen vorher zwei Drittel
 * der Gäste den abgelegenen Sessellift 5 nach einer Abfahrt. Gemessen (Beispielberg, 2 Skitage, mit Mittelstation,
 * Vorform ohne crowdFactor im Mittel): 4 → Sessellift 5 58 %, 6 → 64 %, 8 → 72 %, 12 → 80 % seiner Kapazität; mit der
 * endgültigen Formel bei 8 ebenfalls 72 %. Die Obergrenze AREA_LOAD_CAP hält den Unterschied zwischen einem leeren und
 * einem überfüllten Gebiet bei rund Faktor 50 (etwa eine um 15 Minuten längere Schlange); ohne sie standen am Testgebiet
 * Schlangen bis 12 Minuten an mehreren Liften, mit ihr nur noch am kleinen Schlepplift (900 P/h, Pisten fast leer: bis
 * 12 Minuten statt 4,6); mit 0,5 reichte die Wirkung auf dem Beispielberg nicht (Sessellift 5 66 %). Unterschiede zwischen
 * überfüllten Pisten zählen darüber weiter mit crowdFactor.
 */
export const AREA_CROWD_AVOIDANCE = 8;
export const AREA_LOAD_CAP = 0.7;
/**
 * Anziehung eines Lifts, der nur über einen Umstieg zu passenden Pisten führt (keine eigene passende Piste),
 * und Untergrenze der Anziehung jedes passenden Lifts, damit überfüllte Lifte nie ganz aus der Wahl fallen.
 */
export const TRANSFER_APPEAL = 0.5;
export const MIN_APPEAL = 0.05;

/**
 * Zufriedenheit: Die Stimmung sinkt nur, wenn die Lifte insgesamt voll sind (Gesamtauslastung der letzten
 * Spielstunde, totalLiftUtilization in src/resort/usage.ts) und irgendwo eine Schlange von mindestens
 * LIFT_FULL_MIN_WAIT steht. Dann verliert jeder Gast im Gebiet je Spielminute bis zu MOOD_LIFT_FULL_LOSS Punkte:
 * ab LIFT_FULL_THRESHOLD anteilig, ab LIFT_FULL_SATURATED voll. Pistenüberlast und einzelne lange Schlangen allein
 * senken die Stimmung nicht mehr (vorher: −0,1 je Sekunde auf überfüllter Piste, −0,02 je Sekunde nach 5 Minuten
 * Warten). Startwerte fürs Balancing.
 */
export const LIFT_FULL_THRESHOLD = 0.9;
export const LIFT_FULL_SATURATED = 0.97;
export const LIFT_FULL_MIN_WAIT = 3 * 60;
export const MOOD_LIFT_FULL_LOSS = 0.1;
/** Stimmung pro beendeter Abfahrt und für eine andere Piste als zuletzt. */
export const MOOD_RUN_GAIN = 0.8;
export const MOOD_VARIETY_GAIN = 0.7;
/** Stimmung nach dem Einkehren in einer Hütte. */
export const MOOD_HUT_GAIN = 12;
/** Aufgeben drückt die Zufriedenheit sofort um so viele Punkte (inzwischen 0,5, vorher 2,5). */
export const GIVE_UP_PENALTY = 0.5;
/** Die Zufriedenheit folgt dem Durchschnitt der Stimmungen mit dieser Zeitkonstante (Spielsekunden). */
export const SATISFACTION_SMOOTHING = 900;
/**
 * Seitlicher Versatz auf der Piste: höchstens dieser Anteil der Pistenbreite zu jeder Seite (Spur der Abfahrer und
 * Spielraum der Hütten-Fenster, beide müssen gleich sein).
 */
export const LANE_HALF_WIDTH_SHARE = 0.4;
/**
 * Platz eines Einkehrenden neben der Hütte: Abstand zur Hüttenmitte (m) mindestens MIN, dazu bis zu SPAN, fest je Gast.
 * MIN 10 liegt außerhalb des Grundrisses der größten Hütte (18 × 8 m, halbe Diagonale bis zur Ecke rund 9,9 m; Maßstab Welle C1,
 * vorher 5 m bei 2,2-fach vergrößerten Hütten).
 */
export const HUT_SEAT_RADIUS_MIN = 10;
export const HUT_SEAT_RADIUS_SPAN = 5;
/** Hunger: erst nach so langer Zeit im Gebiet, und nur dieser Anteil der Gäste kehrt ein. */
export const HUNGRY_AFTER = 45 * 60;
export const HUT_SHARE = 0.6;
/** Wie oft (Spielsekunden) die Auslastung der Pisten und der Lifte neu gezählt wird. */
export const LOAD_INTERVAL = 5;

/** Faktor auf das Gewicht einer Piste nach ihrer Belegung (Gäste / Platz), siehe CROWD_AVOIDANCE. */
export function crowdFactor(load: number): number {
  const l = Math.max(0, load);
  return Math.exp(-CROWD_AVOIDANCE * l * l);
}

/** Faktor auf die Anziehung eines Gebiets nach seiner Gesamtlast (Gäste / Platz), siehe AREA_CROWD_AVOIDANCE. */
export function areaCrowdFactor(load: number): number {
  const l = Math.min(AREA_LOAD_CAP, Math.max(0, load));
  return Math.exp(-AREA_CROWD_AVOIDANCE * l * l);
}

/**
 * Stimmungsverlust je Gast und Spielsekunde wegen voller Lifte (0, solange die Lifte nicht insgesamt voll sind
 * oder keine Schlange von mindestens LIFT_FULL_MIN_WAIT steht). `utilization` aus totalLiftUtilization,
 * `longestWait` die längste erwartete Wartezeit einer Schlange in Spielsekunden.
 */
export function liftFullMoodLoss(utilization: number, longestWait: number): number {
  if (utilization < LIFT_FULL_THRESHOLD || longestWait < LIFT_FULL_MIN_WAIT) return 0;
  const share = Math.min(1, (utilization - LIFT_FULL_THRESHOLD) / (LIFT_FULL_SATURATED - LIFT_FULL_THRESHOLD));
  return (MOOD_LIFT_FULL_LOSS / 60) * share;
}

/** Erwartete Wartezeit in Spielsekunden, wenn sich jemand hinten anstellt. */
export function expectedWait(queueLength: number, capacityPerMinute: number): number {
  if (capacityPerMinute <= 0) return Infinity;
  return ((queueLength + 1) * 60) / capacityPerMinute;
}

/** Abstand der Gäste auf dem Seil (Anteil der Seillänge), der genau die Kapazität ergibt (`seatSpacing` in core/geometry.ts). */
export function boardingSpacing(info: LiftInfo): number {
  const { capacityPerMinute, speed } = info.lift;
  return seatSpacing(speed, capacityPerMinute) / info.cableLength;
}

/** Zeit (Spielsekunden) zwischen zwei Prüfungen auf eine Hütte, solange die Abfahrt in Reichweite einer Hütte verläuft. */
export const HUT_CHECK_STEP = 1;
/** Abstand (m) der Messpunkte beim Aufsummieren der Abfahrtszeit bzw. bei der Hütten-Reichweite. */
export const PROFILE_SPACING = 10;
export const HUT_WINDOW_SPACING = 8;
/** Kleine Toleranz beim Vergleich von Fortschritten und Zeiten, damit Rundungsfehler keine Ereignisse wiederholen. */
export const EPS = 1e-9;
