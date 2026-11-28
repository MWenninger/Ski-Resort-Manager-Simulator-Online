// Kommandos: die einzige Art, den Spielzustand von außen zu ändern.
// Die Oberfläche und die Bau-Werkzeuge erzeugen sie, Game.execute prüft und führt sie aus.
import type { Difficulty, GameSpeed, HutType, Id, LiftType, Vec2 } from './state';

export type Command =
  /** middle: Mittelstation, nur bei liftType 'gondola' erlaubt. */
  | { type: 'buildLift'; liftType: LiftType; bottom: Vec2; top: Vec2; middle?: Vec2 }
  /** Ausbau auf einen größeren Sessellift: chair4 → chair6 oder chair8, chair6 → chair8 (LIFT_UPGRADE_TARGETS) */
  | { type: 'upgradeLift'; liftId: Id; toType: LiftType }
  /** Zubringer-Markierung eines Lifts setzen */
  | { type: 'setFeeder'; liftId: Id; feeder: boolean }
  /** Talfahrt einer Gondel erlauben bzw. sperren (`Lift.descentAllowed`); nur für Lifttypen mit Talfahrt (Gondel) */
  | { type: 'setDescent'; liftId: Id; allowed: boolean }
  /**
   * points von oben nach unten. width in Metern (Standard 30). Der Anfang rastet an Bergstationen und an
   * anderen Pisten ein (Abzweig). Ziehwege (früher `kind: 'connector'`) entfielen.
   */
  /** snap: false schaltet das automatische Andocken an Stationen und Pisten aus (Standard: an) */
  | { type: 'buildPiste'; points: Vec2[]; width?: number; snap?: boolean }
  /** Piste ändern: neuer Linienzug und neue Breite; gezahlt wird nur der Mehrpreis. */
  | { type: 'editPiste'; pisteId: Id; points: Vec2[]; width?: number; snap?: boolean }
  /** Hütte bauen: frei neben Pisten oder Stationen (Regeln und Preis in src/resort/huts.ts); `hutType` fehlt = Berghütte */
  | { type: 'buildHut'; position: Vec2; rotation?: number; hutType?: HutType }
  /** Garage für Pistenraupen bauen (Regeln und Preis in src/resort/garage.ts) */
  | { type: 'buildGarage'; position: Vec2; rotation?: number }
  /** Raupe kaufen und in die Garage stellen (höchstens GARAGE_CAPACITY je Garage, src/core/garage.ts) */
  | { type: 'buyCat'; garageId: Id }
  /** Raupe verkaufen (Erlös: Hälfte des Kaufpreises) */
  | { type: 'sellCat'; garageId: Id }
  /**
   * Gelände formen (Regeln und Preis in src/resort/terraform.ts): Pinselstrich entlang `points`
   * (höchstens 40 Punkte), Radius 20 bis 80 m. `level` zieht auf `targetHeight` (Standard: Höhe am ersten Punkt),
   * `raise`/`lower` ändern je Strich um ±1,5 m.
   */
  | { type: 'terraform'; mode: 'level' | 'raise' | 'lower'; points: Vec2[]; radius: number; targetHeight?: number }
  /** Berghütte um eine Stufe ausbauen: +40 Plätze, größeres Modell (höchstens Stufe 3, Preis und Plätze in src/core/huts.ts) */
  | { type: 'upgradeHut'; hutId: Id }
  /** Hotel bauen: nur in der Dorfzone neben dem Parkplatz (Regeln und Preis in src/core/hotel.ts) */
  | { type: 'buildHotel'; position: Vec2; rotation?: number }
  /** Hotel um eine Stufe ausbauen: +75 Betten, zwei Stockwerke mehr (höchstens 2 Stufen, src/core/hotel.ts) */
  | { type: 'upgradeHotel'; hotelId: Id }
  /** Block der Kartenerweiterung kaufen (`blockId` = `"spalte,reihe"`, Regeln in src/core/land.ts, Preis in src/resort/land.ts) */
  | { type: 'buyLand'; blockId: string }
  /** Parkplatz um eine Stufe ausbauen (Plätze und Preis in src/core/parking.ts) */
  | { type: 'upgradeParking' }
  /** Lift, Piste, Hütte, Garage oder Hotel umbenennen (1 bis 24 Zeichen) */
  | { type: 'renameObject'; id: Id; name: string }
  /** Lift, Piste, Hütte, Garage, Hotel (außer den Start-Hotels) abreißen; der Parkplatz lässt sich nicht abreißen (die Prüfung lehnt ihn ab) */
  | { type: 'demolish'; targetId: Id }
  /**
   * Die letzte Bauaktion rückgängig machen (src/resort/undo.ts): Lift, Piste, Hütte, Garage oder Hotel wird entfernt und der
   * volle bezahlte Betrag erstattet. Nur direkt nach dem Bau (keine andere Aktion dazwischen, höchstens `UNDO_WINDOW_SECONDS`).
   */
  | { type: 'undoLastBuild' }
  | { type: 'setSpeed'; speed: GameSpeed }
  | { type: 'setTicketPrice'; price: number }
  /** Kredit aufnehmen: amount Euro, Restschuld darf `difficultySpec(state).loanLimit` nicht übersteigen (src/core/difficulty.ts, src/economy/loan.ts) */
  | { type: 'borrow'; amount: number }
  /** Kredit tilgen: amount Euro, höchstens die Restschuld; kostet Kontostand */
  | { type: 'repay'; amount: number }
  /** Nach Saisonende: weitere Saison spielen, Datum springt auf den 1. Januar (src/economy/season.ts) */
  | { type: 'startNextSeason' };

export type CommandType = Command['type'];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;

/** Prüfergebnis vor dem Ausführen; auch für die Bau-Vorschau. */
export interface Quote {
  ok: boolean;
  /** Kosten in Euro; negativ = Erstattung (z. B. beim Abriss). */
  cost: number;
  /** Ablehnungsgrund auf Deutsch, für die Anzeige. Nur bei ok = false. */
  reason?: string;
  /** Nur bei buildLift und ok mit Zuschlägen: Hinweis zu Stützen und Steilheit im Preis („inkl. Stützen +… €“). */
  costNote?: string;
  /** Nur bei terraform und ok: bewegte Erde in m³ (Kosten = Volumen × Preis, mindestens Mindestpreis). */
  volume?: number;
  /** Nur bei buildPiste und ok: Schwierigkeit aus dem steilsten Abschnitt (für die Vorschau). */
  difficulty?: Difficulty;
  /** Nur bei buildPiste und ok: Linienzug nach dem Einrasten an Stationen. */
  points?: Vec2[];
  /** Nur bei buildPiste und ok: Länge in Metern. */
  length?: number;
  /** Nur bei buildPiste/editPiste und ok: Breite in Metern. */
  width?: number;
  /** Nur bei buildPiste/editPiste: Prüfung je Abschnitt zwischen zwei gesetzten Punkten (auch bei ok = false), für die Live-Vorschau. */
  segments?: PisteSegment[];
}

/** Ein Abschnitt einer Piste zwischen zwei Klickpunkten mit seinem Prüfergebnis. */
export interface PisteSegment {
  from: Vec2;
  to: Vec2;
  ok: boolean;
  /** Gefälle des Abschnitts (0.3 = 30 %), steilster gemittelter Teil. */
  slope: number;
  difficulty: Difficulty;
  /** Grund, wenn der Abschnitt nicht baubar ist (zu steil, nicht bebaubar, bergauf, außerhalb). */
  reason?: string;
}

export type CommandResult = { ok: true; id?: Id } | { ok: false; reason: string };
