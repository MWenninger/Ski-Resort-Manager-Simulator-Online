// Spielzustand: alles, was gespeichert wird. Nur reine Daten, JSON-fähig
// (keine Klassen, Maps, Sets, Funktionen, undefined-Werte in Arrays).
// Koordinaten in Metern. Karte: x von -Breite/2 bis +Breite/2, z von -Tiefe/2 bis +Tiefe/2 (siehe Terrain),
// y ist die Höhe. Das Tal liegt Richtung +z, der Gipfel Richtung -z.
// Zeit immer in Spielsekunden.
import type { GameDifficulty } from './difficulty';
import type { LandState } from './land';

/**
 * Version des Zustandsformats; bei Änderungen erhöhen. Bis Version 1.0 ohne neue Migration: ältere Spielstände werden abgelehnt. 9: Konnektoren entfallen. 10: Ziehwege (Pistenart
 * `kind`) entfallen. 11: Kesselberg (später wieder entfernt). 12: 8er-Sessel. 13: Kesselberg entfernt, Gelände wieder wie zuvor, gleicher Seed ergibt anderes Gelände als in Version 11 und 12. 16: Änderungsschicht des Geländes `terrain`. 17: Schwierigkeitsgrad `difficulty`. 18: Zufahrtsstraßen `roads` entfallen. 19: Berg oben flacher, gleicher Seed ergibt anderes Gelände. 20: Felsstreifen und Steigungsgrenze 110 %, wieder anderes Gelände. 21: neuer Berg nach Variante B (T1 bis T3, Gefälle je Spalte mit Steilstufen und Plateaus, nirgends über 90 % unterhalb der 250-m-Linie, Zonengrenzen 250 m tiefer), gleicher Seed ergibt ein anderes Gelände. 22: Gäste ereignisbasiert: Bewegungsstart und Ankunftszeit je Aktivität, `Guest.wake`, `loadSnapshot`. 23: Skidorf mit Hotels: `hotels`, `Guest.hotelId`, `lodgingCarry`, `economy.overnightShare`. 24: Karte 6.000 m × 4.000 m mit Kartenerweiterung zum Kaufen: Gelände seitlich erweitert (Raster 601 × 401, Schlüssel der Änderungsschicht verschoben) und Landbesitz `land`. 25: Hüttentypen: `Hut.type`. 26: nur noch Berghütte und Gipfelrestaurant, Sitzplätze und Ausbaustufe der Berghütte: `Hut.level`. 27: Berg ohne Schwarz in der unteren Kartenhälfte (Steilstufen nur oberhalb z = 0, Begrenzer 36 % darunter), gleicher Seed ergibt ein anderes Gelände.
 */
export const STATE_VERSION = 27;

export type Id = string;

export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Alle erlaubten Tempostufen, aufsteigend (Prüfung im setSpeed-Pfad, Knöpfe im HUD). */
export const GAME_SPEEDS = [0, 1, 3, 5, 10] as const;

/** 0 = Pause, 1 = normal, 3/5/10 = schneller (aus `GAME_SPEEDS` abgeleitet). */
export type GameSpeed = (typeof GAME_SPEEDS)[number];

/** Pisten-Schwierigkeit aus dem Gefälle: blau < 25 %, rot ≤ 40 %, schwarz darüber. */
export type Difficulty = 'blue' | 'red' | 'black';

/** Können eines Gastes; bestimmt, welche Pisten er fährt. */
export type SkillLevel = 'beginner' | 'intermediate' | 'expert';

/** Alle Können-Stufen in fester Reihenfolge (Anfänger, Mittel, Experte). */
export const SKILLS: readonly SkillLevel[] = ['beginner', 'intermediate', 'expert'];

/**
 * Lifttyp. Werte (Kapazität, Tempo, Längen, Preise) stehen in `src/resort/rules.ts` (LIFT_TYPE_SPECS),
 * Seilhöhen und Fahrlinie in `src/core/geometry.ts` (LIFT_LINE_SPECS).
 *   drag    Schlepplift: Gäste werden am Boden gezogen, Seil folgt dem Gelände
 *   chair4  4er-Sessellift
 *   chair6  6er-Sessellift
 *   chair8  8er-Sessellift
 *   gondola Gondelbahn, optional mit Mittelstation
 */
export type LiftType = 'drag' | 'chair4' | 'chair6' | 'chair8' | 'gondola';

/**
 * Hüttentyp (Werte, Preise und Regeln je Typ in src/core/huts.ts):
 *   lodge      Berghütte (überall, drei Größen: 40/80/120 Plätze)
 *   summit     Gipfelrestaurant (nur über der Baumgrenze, fest 120 Plätze)
 */
export type HutType = 'lodge' | 'summit';

/**
 * Einstiege eines Lifts, gezählt je Spielminute (für die Live-Auslastung).
 * Schreibt `src/resort/usage.ts` aus dem Ereignis guestBoardedLift.
 */
export interface LiftUsage {
  /** Ringpuffer mit 60 Einträgen: Einstiege der Spielminute m stehen an Index m % 60. */
  perMinute: number[];
  /** Spielminute (floor(time / 60)) des zuletzt beschriebenen Eintrags. */
  lastMinute: number;
  /** Ab dieser Spielzeit wird gezählt (Bau, Ausbau zählt weiter). */
  since: number;
}

export interface Lift {
  id: Id;
  type: LiftType;
  /** Talstation */
  bottom: Vec2;
  /** Mittelstation (nur Gondel, optional). Das Seil läuft Tal → Mitte → Berg in zwei geraden Abschnitten. */
  middle?: Vec2;
  /** Bergstation */
  top: Vec2;
  /** Beförderte Gäste pro Spielminute. */
  capacityPerMinute: number;
  /** Seilgeschwindigkeit in m/s. */
  speed: number;
  /** Spielzeit beim Bau. */
  builtAt: number;
  /**
   * Zubringer: Gäste starten nur an Zubringern (ohne Zubringer kommen keine Gäste). Beim Bau true,
   * wenn die Talstation in der Zone 'valley' liegt; änderbar mit dem Kommando setFeeder.
   */
  feeder: boolean;
  usage: LiftUsage;
  /** Anzeigename („Sessellift 3“); fehlt er, gilt `liftName` (src/core/names.ts). */
  name?: string;
  /**
   * Talfahrt erlaubt (nur Gondeln): Heimgehende ohne Piste ins Tal fahren mit der Gondel talwärts. Fehlt das
   * Feld, gilt erlaubt; nur `false` sperrt die Talfahrt (optional, damit Spielstände der Version 26 unverändert laden).
   * Das Netz (`src/skiers/network.ts`) legt dafür den Einstieg `<id>:down` an der Bergstation an.
   */
  descentAllowed?: boolean;
}

/** Leere Zählung ab Spielzeit `time`. */
export function createLiftUsage(time: number): LiftUsage {
  return { perMinute: new Array<number>(60).fill(0), lastMinute: Math.floor(time / 60), since: time };
}

export interface Piste {
  id: Id;
  /** Linienzug von oben nach unten, mindestens 2 Punkte. */
  points: Vec2[];
  difficulty: Difficulty;
  /** Breite in Metern. */
  width: number;
  builtAt: number;
  /** Abfahrten je Spielminute (für „Fahrten/h“ im Info-Fenster); wird bei der ersten Abfahrt angelegt. Schreibt `src/resort/`. */
  usage?: LiftUsage;
  /** Anzeigename („Rot 2“); bleibt beim Bearbeiten erhalten. */
  name?: string;
  /** Pistenzustand 0 bis 100 (100 = frisch präpariert); sinkt durch Abfahrten, steigt durch Pflege (src/core/piste-condition.ts). */
  condition: number;
}

/** Hütte: Gäste kehren ein, geben Geld aus und werden zufriedener. */
export interface Hut {
  id: Id;
  /** Anzeigename („Berghütte 1“); fehlt er, dann gilt hutName (aus Typ und Id-Nummer). */
  name?: string;
  /** Typ der Hütte (fest nach dem Bau). */
  type: HutType;
  /** Ausbaustufe, 1 bis `hutMaxLevel(type)` (Berghütte 1 bis 3, Gipfelrestaurant nur 1); bestimmt Plätze, Betriebskosten und Modell. */
  level: number;
  position: Vec2;
  /** Drehung um die Hochachse in Bogenmaß (Blick der Front); fehlt bei Alt-Spielständen und bedeutet 0. */
  rotation?: number;
  builtAt: number;
}

/** Garage: Stellplätze für Pistenraupen, die über Nacht die Pisten präparieren (src/core/garage.ts). */
export interface Garage {
  id: Id;
  /** Anzeigename („Garage 1“). */
  name: string;
  position: Vec2;
  /** Drehung um die Hochachse in Bogenmaß; fehlt bei Alt-Spielständen und bedeutet 0. */
  rotation?: number;
  /** Raupen in dieser Garage (höchstens GARAGE_CAPACITY). */
  cats: number;
  builtAt: number;
}

/**
 * Hotel im Skidorf (src/core/hotel.ts): Hotelgäste übernachten hier, erscheinen morgens am Hotel und reisen
 * darüber wieder ab. Betten in Stufen (Start 150, je Ausbau +75, höchstens 2 Ausbauten: 150 → 225 → 300); je Stufe zwei Stockwerke mehr.
 */
export interface Hotel {
  id: Id;
  /** Anzeigename („Hotel 1“). */
  name: string;
  /** Mittelpunkt des Grundrisses. */
  position: Vec2;
  /** Drehung um die Hochachse in Bogenmaß (Blick der Front); fehlt = 0. */
  rotation?: number;
  /** Betten (Start 150, Ausbau in Stufen zu je 75). */
  beds: number;
  /** Spielzeit beim Bau. */
  builtAt: number;
  /** Start-Hotel (beim Spielstart angelegt): lässt sich nicht abreißen, nur ausbauen. */
  starter?: boolean;
}

/**
 * Parkplatz im Tal: Gäste kommen hier an und gehen hier ab. Fehlt bei Alt-Spielständen bis zum Laden
 * (die Sitzung legt ihn dann am Ankunftspunkt an, siehe src/core/parking.ts). Er lässt sich nicht abreißen,
 * nur ausbauen. Ohne Parkplatz (nur alte Spielstände mit parkingRemoved) gibt es keine Platzgrenze, keine
 * Gebühr.
 */
export interface ParkingLot {
  /** Mittelpunkt */
  position: Vec2;
  /** Plätze (Autos); Standard 100, Ausbau in Stufen (upgradeParking). */
  capacity: number;
}

/**
 * Was ein Gast gerade tut. Inzwischen (ereignisbasierte Simulation) werden Bewegungen nicht mehr jede Spielsekunde
 * fortgeschrieben: Beim Start einer Bewegung stehen Startzeit (`since`) und Ankunftszeit (`until`) fest, die
 * Position folgt daraus für die aktuelle Zeit (`src/skiers/motion.ts`); `Guest.position` gilt nur für ruhende Gäste
 * (Schlange, Hütte) und als Startpunkt der Bewegung. Fehlen die Zeitfelder (Gast von außen eingefügt), setzt die
 * Simulation sie beim ersten Blick auf den Gast (`Guest.wake` fehlt dann ebenfalls).
 */
export type GuestActivity =
  /** zu Fuß im Tal unterwegs, z. B. zur Talstation; geht ab `from` zur Zeit `since` geradeaus zu `target` */
  | { kind: 'walking'; target: Vec2; from?: Vec2; since?: number }
  /**
   * steht an der Talstation an; Reihenfolge der Schlange nach `since`. `liftId` kann auch ein Abschnitt ab der
   * Mittelstation (`<id>:middle`) oder die Talfahrt einer Gondel sein (`<id>:down`, Schlange an der Bergstation).
   */
  | { kind: 'queueing'; liftId: Id; since: number }
  /**
   * sitzt im Lift; progress 0 = unten, 1 = oben; `progress` gilt zur Zeit `since`, oben angekommen zur Zeit `until`.
   * Bei der Talfahrt (`liftId` = `<id>:down`) läuft `progress` von 0 = Bergstation bis 1 = Tal(station).
   */
  | { kind: 'riding'; liftId: Id; progress: number; since?: number; until?: number }
  /**
   * fährt ab; progress 0 = oben, 1 = unten, gemessen entlang des Linienzugs. `progress` gilt zur Zeit `since`,
   * unten angekommen ist er zur Zeit `until` (gleichmäßig dazwischen). `part`: Teilpiste einer Strecke über
   * mehrere Pisten („a>b“), an der der Gast gerade fährt (Index in der Strecken-Id; fehlt = 0).
   */
  | { kind: 'skiing'; pisteId: Id; progress: number; since?: number; until?: number; part?: number }
  /**
   * kehrt in eine Hütte ein: geht ab `from` (Zeit `since`) zu `target`, isst dann bis `until` (null = noch unterwegs) und fährt
   * danach auf `resume` weiter (Piste und Fortschritt, wo er die Abfahrt unterbrochen hat).
   */
  | { kind: 'eating'; hutId: Id; target: Vec2; until: number | null; resume: { pisteId: Id; progress: number; part?: number } | null; from?: Vec2; since?: number }
  /** geht zum Ausgang im Tal und verschwindet dort; geht ab `from` (Zeit `since`) */
  | { kind: 'leaving'; target: Vec2; from?: Vec2; since?: number };

export interface Guest {
  id: Id;
  skill: SkillLevel;
  activity: GuestActivity;
  /**
   * Position für die Darstellung. Gültig für ruhende Gäste (Schlange, Hütte) und als Startpunkt der laufenden
   * Bewegung; Gehende, Fahrende und Abfahrende liefert `src/skiers/motion.ts` für die aktuelle Zeit.
   */
  position: Vec3;
  arrivedAt: number;
  /** Spielzeit, ab der der Gast nach der nächsten Abfahrt geht. */
  departAt: number;
  /** Anzahl beendeter Abfahrten. */
  runs: number;
  /** Die zuletzt befahrene Piste (für Abwechslung bei der Pistenwahl). Fehlt bei Gästen aus Version-1-Spielständen. */
  lastPisteId?: Id;
  /**
   * Der zuletzt bergauf gefahrene Lift (echte Lift-Id, auch bei Einstieg an der Mittelstation; Talfahrten zählen nicht),
   * für Abwechslung bei der Liftwahl (`REPEAT_LIFT_WEIGHT`). Fehlt = noch keine Fahrt bzw. älterer Spielstand: kein Malus.
   * Schreibt `src/skiers/`.
   */
  lastLiftId?: Id;
  /** Stimmung 0 bis 100; fehlt = START_MOOD (75). Schreibt `src/skiers/`, aus dem Durchschnitt wird GameState.satisfaction. */
  mood?: number;
  /** Schon in einer Hütte eingekehrt (höchstens einmal je Aufenthalt). */
  ate?: boolean;
  /** Ab dieser Spielzeit muss die Simulation den Gast wieder ansehen (Ende der Bewegung, Aufgeben …); fehlt = sofort. Schreibt `src/skiers/`. */
  wake?: number;
  /** Hotelgast (übernachtet): das Hotel, in dem er wohnt; kam nicht über den Parkplatz und reist über das Hotel ab. Fehlt = Tagesgast. */
  hotelId?: Id;
  /** Das Tagesticket ist schon bezahlt (erste Fahrt an einem Zubringer); verhindert die zweite Zahlung, wenn der Gast vor seiner ersten beendeten Abfahrt neu am Zubringer einsteigt (Abriss, Umleitung). Fehlt = noch nicht bezahlt. Schreibt `src/skiers/`. */
  ticketPaid?: boolean;
}

/** Stimmung eines neuen Gastes und Startwert der Zufriedenheit. */
export const START_MOOD = 75;

/** Art der Anlage hinter einer Buchung (Bau, Abriss, Gelände, Land). */
export type MoneyKind = 'lift' | 'piste' | 'hut' | 'garage' | 'hotel' | 'parking' | 'terraform' | 'land';

export type MoneyReason = 'construction' | 'demolition' | 'tickets' | 'huts' | 'parking' | 'hotels' | 'operation' | 'interest' | 'loan';

export interface MoneyEntry {
  time: number;
  /** positiv = Einnahme, negativ = Ausgabe */
  amount: number;
  reason: MoneyReason;
}

export interface EconomyState {
  /** Kontostand in Euro; darf negativ werden (pleite: kein Bauen mehr). */
  balance: number;
  /** Preis für ein Tagesticket in Euro, wird bei Ankunft bezahlt. */
  ticketPrice: number;
  /** Ankünfte pro Spielstunde; setzt `src/economy/`, liest `src/skiers/`. */
  arrivalsPerHour: number;
  /** Letzte Buchungen (gekürzt von `src/economy/`), für die Anzeige von Einnahmen und Ausgaben. */
  history: MoneyEntry[];
  totalIncome: number;
  totalExpenses: number;
  /** Restschuld bei der Bank in Euro (≥ 0). Aufnehmen/Tilgen über die Kommandos borrow/repay. */
  loan: number;
  /** Zahlen des laufenden Skitags; wird bei Betriebsschluss in dayHistory abgeschlossen. */
  today: DayAccumulator;
  /** Tagesbilanzen der letzten Tage, älteste zuerst (gekürzt von `src/economy/`). */
  dayHistory: DaySummary[];
  /**
   * Bruchteil eines Autos, das noch keine Parkgebühr gezahlt hat (ein Auto je GUESTS_PER_CAR Ankünfte), 0 bis unter 1.
   * Im Zustand, damit Speichern und Laden den Verlauf nicht ändert. Fehlt = 0 (ältere Spielstände, ohne neue STATE_VERSION).
   */
  carCarry?: number;
  /**
   * Anteil der Ankünfte, die Hotelgäste sind (0 bis 1); setzt `src/economy/` aus `arrivalsLimits`, liest `src/skiers/`.
   * Fehlt = 0 (alle Gäste kommen über den Parkplatz); ohne Hotels immer 0.
   */
  overnightShare?: number;
}

/** Laufende Summen des aktuellen Skitags. */
export interface DayAccumulator {
  /** Tagesnummer (1 = erster Tag), siehe src/core/day.ts */
  day: number;
  /** Angekommene Gäste */
  guests: number;
  ticketIncome: number;
  /** Einnahmen aus Hütten (Buchungsgrund 'huts') */
  hutIncome: number;
  /** Parkgebühren (Buchungsgrund 'parking'); fehlt bei älteren Bilanzen = 0 */
  parkingIncome?: number;
  /** Übernachtungen (Buchungsgrund 'hotels', einmal bei Betriebsschluss); fehlt bei älteren Bilanzen und ohne Hotels = 0 */
  hotelIncome?: number;
  /** Betriebskosten der Lifte als positive Zahl */
  operationCost: number;
  /** Davon Betriebskosten der Garagen und Raupen (bereits in operationCost enthalten); fehlt ohne Garage und bei älteren Bilanzen */
  garageCost?: number;
  /** Zinsen als positive Zahl */
  interest: number;
}

/** Abgeschlossener Skitag. */
export interface DaySummary extends DayAccumulator {
  /** Einnahmen − Betrieb − Zinsen (Bau und Abriss zählen nicht mit). */
  result: number;
  /** Kontostand und Restschuld nach der Zinsbuchung. */
  balance: number;
  loan: number;
  /** Zufriedenheit der Gäste (0 bis 100) bei Betriebsschluss. Fehlt bei älteren Bilanzen. */
  satisfaction?: number;
}

/** Summen der laufenden Saison (aus den abgeschlossenen Skitagen). */
export interface SeasonTotals {
  /** Abgeschlossene Skitage */
  days: number;
  guests: number;
  ticketIncome: number;
  hutIncome: number;
  /** Parkgebühren; fehlt bei Saisons aus älteren Spielständen = 0 */
  parkingIncome?: number;
  /** Übernachtungen; fehlt bei Saisons aus älteren Spielständen = 0 */
  hotelIncome?: number;
  operationCost: number;
  interest: number;
  /** Summe der täglichen Zufriedenheit (Mittel = satisfactionSum / days) */
  satisfactionSum: number;
}

/** Wintersaison: Start 1. Januar, Ende am 29. Februar (siehe src/core/season.ts). */
export interface SeasonState {
  /** Saison 1, 2, 3 … */
  number: number;
  /** Tagesnummer (dayNumber aus day.ts), an der die Saison am 1. Januar begann. */
  startDay: number;
  /** Der letzte Skitag ist vorbei; das Spiel steht, bis der Spieler beendet oder die nächste Saison startet. */
  ended: boolean;
  totals: SeasonTotals;
}

export function createSeasonTotals(): SeasonTotals {
  return { days: 0, guests: 0, ticketIncome: 0, hutIncome: 0, parkingIncome: 0, operationCost: 0, interest: 0, satisfactionSum: 0 };
}

/** Neue Saison `number`, deren erster Skitag die Tagesnummer `startDay` hat. */
export function createSeason(number: number, startDay: number): SeasonState {
  return { number, startDay, ended: false, totals: createSeasonTotals() };
}

export interface GameState {
  version: number;
  /** Bestimmt den Berg. */
  seed: number;
  /** Schwierigkeitsgrad der Wirtschaft, beim neuen Spiel gewählt (src/core/difficulty.ts). */
  difficulty: GameDifficulty;
  /** Zustand des Simulations-Zufalls (siehe rng.ts), damit Spielstände reproduzierbar weiterlaufen. */
  rngState: number;
  /** Spielzeit in Sekunden seit Spielbeginn. */
  time: number;
  speed: GameSpeed;
  /** Zähler für neue Ids (siehe SimContext.newId). */
  nextId: number;
  lifts: Lift[];
  pistes: Piste[];
  huts: Hut[];
  /** Garagen mit Raupen. */
  garages: Garage[];
  /** Hotels im Skidorf; die Start-Hotels legt die Sitzung beim Spielstart an (`ensureHotels`, src/core/hotel.ts). */
  hotels: Hotel[];
  /** Parkplatz; fehlt, bis die Sitzung ihn am Ankunftspunkt anlegt (siehe ensureParking). */
  parking?: ParkingLot;
  /**
   * Relikt aus Spielständen bis 0.4.6 (ältere Stände werden abgelehnt): Parkplatz abgerissen, ensureParking legt ihn
   * dann nicht wieder an. Fehlt = nein. Neu wird es nirgends gesetzt, der Parkplatz lässt sich nicht abreißen (nur ausbauen).
   */
  parkingRemoved?: boolean;
  /** Zähler für die Namen je Art („Blau“, „Sessellift“ …), siehe src/core/names.ts. */
  nameCounters?: Record<string, number>;
  guests: Guest[];
  /**
   * Zufriedenheit der Gäste, 0 bis 100: folgt träge dem Durchschnitt der Stimmungen im Gebiet, Aufgeben senkt sie.
   * Sie beeinflusst den Andrang (src/economy/demand.ts). Schreibt `src/skiers/`.
   */
  satisfaction: number;
  /**
   * Bruchteil einer Ankunft, der noch aussteht (0 bis unter 1), damit Speichern und Laden den Verlauf nicht ändert.
   * Schreibt `src/skiers/`. Fehlt = 0 (ältere Spielstände; optional, deshalb ohne neue STATE_VERSION).
   */
  arrivalCarry?: number;
  /**
   * Bruchteil eines Hotelgastes bei der Aufteilung der Ankünfte in Hotel- und Tagesgäste (0 bis unter 1), damit die
   * Aufteilung ohne Würfeln gleichmäßig läuft und Speichern und Laden nichts ändert. Schreibt `src/skiers/`. Fehlt = 0.
   */
  lodgingCarry?: number;
  /**
   * Auslastung der Pisten und der Lifte, alle fünf Spielsekunden neu gezählt (`slot` = Spielzeit / 5, abgerundet).
   * Im Zustand, damit Speichern und Laden den Verlauf nicht ändert. Schreibt `src/skiers/`.
   */
  loadSnapshot?: { slot: number; pistes: Record<Id, number>; liftUtilization: number };
  /** Wintersaison (Datum, Saisonsummen, Saisonende). */
  season: SeasonState;
  economy: EconomyState;
  /** Änderungsschicht über dem Seed-Gelände (Terraforming); Regeln in src/core/terrain-edits.ts. */
  terrain: TerrainLayer;
  /** Gekaufte Blöcke der Kartenerweiterung; die Grundkarte gehört immer dazu. Regeln in src/core/land.ts. */
  land: LandState;
}

/**
 * Dünn besetzte Höhenänderungen über dem Seed-Gelände. Schlüssel `"ix,iz"` = Rasterindex (10-m-Raster des
 * Geländes), Wert = Höhenänderung in Metern (auf 0,1 m gerundet, nie 0). `revision` zählt jede Änderung.
 */
export interface TerrainLayer {
  revision: number;
  deltas: Record<string, number>;
}

export interface InitialEconomy {
  balance: number;
  ticketPrice: number;
}

/** Leerer Tageszähler für Tag `day`. */
export function createDayAccumulator(day: number): DayAccumulator {
  return { day, guests: 0, ticketIncome: 0, hutIncome: 0, parkingIncome: 0, operationCost: 0, interest: 0 };
}
