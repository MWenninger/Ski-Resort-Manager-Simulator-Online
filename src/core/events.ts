// Ereignisse: melden, was in der Simulation passiert ist. Werden sofort und
// synchron an alle Zuhörer verteilt. Wirtschaft und HUD hören darauf.
//
// Einige Ereignisse hört im Spiel niemand (liftFeederChanged, guestTurnedAway, guestLeft, loanChanged, seasonEnded):
// Sie sind für Oberfläche, Erweiterungen und Tests gedacht. Das Saisonende erkennt
// src/app/session.ts über state.season.ended. Neue Ereignisse nur anlegen, wenn sie jemand hört oder braucht.
import type { SeasonSummary } from './season';
import type { DaySummary, GameSpeed, Id, LiftType, MoneyKind, MoneyReason, SkillLevel, Vec2 } from './state';

export type GameEvent =
  | { type: 'liftBuilt'; liftId: Id; cost: number }
  | { type: 'pisteBuilt'; pisteId: Id; cost: number }
  /** Piste geändert (Punkte, Breite); cost = Mehrpreis (≥ 0), die Wirtschaft bucht ihn wie einen Bau. */
  | { type: 'pisteEdited'; pisteId: Id; cost: number }
  /** Ausbau eines Lifts (z. B. chair4 → chair6); die Wirtschaft bucht cost wie einen Bau. */
  | { type: 'liftUpgraded'; liftId: Id; cost: number; from: LiftType; to: LiftType }
  | { type: 'liftFeederChanged'; liftId: Id; feeder: boolean }
  /** Talfahrt einer Gondel erlaubt bzw. gesperrt (Kommando setDescent); die Gäste-Simulation baut ihr Netz sofort neu. */
  | { type: 'liftDescentChanged'; liftId: Id; allowed: boolean }
  /** Hütte gebaut; die Wirtschaft bucht cost wie einen Bau. */
  | { type: 'hutBuilt'; hutId: Id; cost: number }
  /** Berghütte ausgebaut auf Stufe `level` mit `seats` Plätzen; die Wirtschaft bucht cost wie einen Bau. */
  | { type: 'hutUpgraded'; hutId: Id; level: number; seats: number; cost: number }
  /** Ein Gast hat in einer Hütte gegessen und income Euro bezahlt (die Wirtschaft bucht es als 'huts'). */
  | { type: 'hutVisited'; guestId: Id; hutId: Id; income: number }
  /** Garage gebaut; die Wirtschaft bucht cost wie einen Bau. */
  | { type: 'garageBuilt'; garageId: Id; cost: number }
  /** Raupe gekauft (cats = Raupen in der Garage danach); die Wirtschaft bucht cost wie einen Bau. */
  | { type: 'catBought'; garageId: Id; cost: number; cats: number }
  /** Raupe verkauft; die Wirtschaft bucht refund als Erlös. */
  | { type: 'catSold'; garageId: Id; refund: number; cats: number }
  /** Nachtarbeit der Raupen: verbrauchte Pistenmeter, Zahl der angefassten Pisten, Zahl der Raupen. */
  | { type: 'pistesGroomed'; meters: number; pistes: number; cats: number }
  /** Gelände geformt (Kommando terraform); die Wirtschaft bucht cost wie einen Bau. volume = bewegte Erde in m³. */
  | { type: 'terrainShaped'; cost: number; volume: number }
  /** Ein Block der Kartenerweiterung gekauft (Id `"spalte,reihe"`, src/core/land.ts); die Wirtschaft bucht cost wie einen Bau. */
  | { type: 'landBought'; blockId: string; cost: number }
  /** Parkplatz ausgebaut auf capacity Plätze; die Wirtschaft bucht cost wie einen Bau. */
  | { type: 'parkingUpgraded'; capacity: number; cost: number }
  /** Hotel gebaut; die Wirtschaft bucht cost wie einen Bau. */
  | { type: 'hotelBuilt'; hotelId: Id; cost: number }
  /** Hotel ausgebaut auf beds Betten; die Wirtschaft bucht cost wie einen Bau. */
  | { type: 'hotelUpgraded'; hotelId: Id; beds: number; cost: number }
  /** Ein Gast konnte nicht kommen, weil der Parkplatz (Tagesgast) bzw. die Betten (Hotelgast) voll sind (kostet etwas Zufriedenheit). */
  | { type: 'guestTurnedAway'; reason: 'parkingFull' | 'bedsFull' }
  /** refund: Erstattung in Euro (≥ 0) */
  | { type: 'demolished'; targetId: Id; kind: 'lift' | 'piste' | 'hut' | 'garage' | 'hotel' | 'parking'; refund: number; /** nur bei Liften: Talstation, ggf. Mittelstation und Bergstation (Einstieg der Talfahrt; der Lift ist beim Ereignis schon aus dem Zustand) */ bottom?: Vec2; middle?: Vec2; top?: Vec2 }
  /** Letzte Bauaktion rückgängig gemacht (Kommando undoLastBuild); refund = voller bezahlter Betrag (> 0 oder 0), die Wirtschaft bucht ihn. Stationen wie bei `demolished`. */
  | { type: 'buildUndone'; targetId: Id; kind: 'lift' | 'piste' | 'hut' | 'garage' | 'hotel'; refund: number; bottom?: Vec2; middle?: Vec2; top?: Vec2 }
  /** `hotelId`: Hotelgast (kam nicht über den Parkplatz, zahlt keine Parkgebühr); fehlt bei Tagesgästen. */
  | { type: 'guestArrived'; guestId: Id; hotelId?: Id }
  /** `firstRide`: erste Fahrt dieses Gasts (noch keine Abfahrt beendet); fehlt bei von außen gesendeten Ereignissen, dann sucht die Wirtschaft den Gast. */
  | { type: 'guestBoardedLift'; guestId: Id; liftId: Id; firstRide?: boolean }
  | { type: 'guestFinishedRun'; guestId: Id; pisteId: Id }
  | { type: 'guestLeft'; guestId: Id }
  /**
   * Ein Gast gibt auf und geht, obwohl seine Aufenthaltszeit noch läuft (zu lange Schlange oder keine passende Piste).
   * skill: Können des Gastes (die Warnung sagt, welche Pisten ihm fehlen); liftId: Lift, an dem es fehlte, falls bekannt.
   */
  | { type: 'guestGaveUp'; guestId: Id; reason: 'wait' | 'nothingSuitable'; skill?: SkillLevel; liftId?: Id }
  /** von `src/economy/` nach jeder Buchung; kind nennt bei Bau und Abriss die Art der Anlage */
  | { type: 'moneyChanged'; balance: number; delta: number; reason: MoneyReason; kind?: MoneyKind }
  | { type: 'speedChanged'; speed: GameSpeed }
  /** Betriebsschluss: Tagesbilanz ist abgeschlossen und steht in state.economy.dayHistory */
  | { type: 'dayEnded'; summary: DaySummary }
  /** Nach der Nacht: neuer Skitag beginnt um 8:30 */
  | { type: 'dayStarted'; day: number }
  /** Kredit aufgenommen (delta > 0) oder getilgt (delta < 0); loan = neue Restschuld */
  | { type: 'loanChanged'; loan: number; delta: number }
  /** Letzter Skitag (29. Februar) ist nach Betriebsschluss vorbei; das Spiel steht (state.season.ended) */
  | { type: 'seasonEnded'; summary: SeasonSummary }
  /** Neue Saison hat begonnen (Befehl startNextSeason) */
  | { type: 'seasonStarted'; number: number }
  /**
   * Die Änderungsschicht des Geländes ist neu (Terraforming); bounds = betroffenes Rechteck in Metern, revision = neue
   * Revision (gleich state.terrain.revision und terrain.revision). Caches hängen die Revision in ihren Schlüssel.
   */
  | { type: 'terrainChanged'; bounds: { x0: number; z0: number; x1: number; z1: number }; revision: number };

export type GameEventType = GameEvent['type'];
export type EventOf<T extends GameEventType> = Extract<GameEvent, { type: T }>;

type Handler = (event: GameEvent) => void;

export class EventBus {
  private readonly handlers = new Map<GameEventType, Set<Handler>>();
  private readonly anyHandlers = new Set<Handler>();

  /** Zuhörer anmelden; die Rückgabe meldet ihn wieder ab. */
  on<T extends GameEventType>(type: T, handler: (event: EventOf<T>) => void): () => void {
    // Die Map ist nach type sortiert, deshalb passt der Typ hier immer.
    const wrapped: Handler = (event) => handler(event as EventOf<T>);
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(wrapped);
    return () => set.delete(wrapped);
  }

  /** Zuhörer für alle Ereignisse. */
  onAny(handler: (event: GameEvent) => void): () => void {
    this.anyHandlers.add(handler);
    return () => this.anyHandlers.delete(handler);
  }

  emit(event: GameEvent): void {
    const set = this.handlers.get(event.type);
    if (set) for (const handler of [...set]) handler(event);
    for (const handler of [...this.anyHandlers]) handler(event);
  }

  clear(): void {
    this.handlers.clear();
    this.anyHandlers.clear();
  }
}
