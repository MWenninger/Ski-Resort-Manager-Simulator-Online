import { describe, expect, it } from 'vitest';
import { DAY_SECONDS, OPEN_SECONDS } from '../core/day';
import type { GameEvent } from '../core/events';
import type { Game } from '../core/game';
import { ensureHotels } from '../core/hotel';
import type { Vec2 } from '../core/state';
import { buildTestResort } from '../testing/test-resort';

// Fingerabdruck des Spielverlaufs (Qualitätssicherung): Umbauten an Simulation,
// Wirtschaft und Gäste dürfen das Verhalten nicht verändern. Der Test fährt ein festes
// Test-Resort (Seed 4242, alle Lifttypen, Hütten, Parkplatz) über anderthalb Spieltage und
// vergleicht Kennzahlen und einen Hash des ganzen Zustands mit festgehaltenen Werten.
//
// Ändert sich das Spielverhalten ABSICHTLICH (Balancing, neue Regel, Zustandsfeld), dann
// stimmen die Werte nicht mehr: erst die Ursache verstehen, dann die Werte unten aus der
// Fehlermeldung übernehmen und die Änderung begründen. Bei reinen Umbauten
// (Aufteilen von Dateien, Umbenennen, Verschieben) dürfen sie sich NIE ändern.
//
// Zwei Szenarien:
// 1. Basis (`EXPECTED`): das reine Test-Resort aus `buildTestResort`.
//    Dass sie bis heute gleich sind, belegt, dass die Fehlerkorrekturen dort nichts verändert haben.
// 2. Reich (`EXPECTED_RICH`): dasselbe Resort plus die drei Start-Hotels (`ensureHotels`, wie beim
//    Spielstart in `src/app/session.ts`) und ein gestapelter Sessellift mit Umstieg an der Bergstation des
//    ersten Lifts. Damit sind Hotels, Übernachtungsgäste, Ticket-Buchungen (Fehler bei der Buchung) und der Umstieg
//    im Fingerabdruck sichtbar. Die Hilfen stehen in dieser Datei, `buildTestResort` bleibt unverändert.
//    Beide Szenarien wurden in Version 1.6.1 bewusst neu festgehalten (neuer Berg); davor galten die Werte von 1.5.14 bzw. 1.5.22. In 1.6.2 änderte sich nur der Zustandshash (neues optionales Feld Guest.ticketPaid), alle Kennzahlen blieben. In 1.6.14 neu festgehalten: Wiederholungs-Malus für den zuletzt gefahrenen Lift (Guest.lastLiftId, REPEAT_LIFT_WEIGHT 0,5); mit Faktor 1,0 änderte sich nur der Zustandshash. Die Höhenregel des Fußwegs (max(10 m, 30 % des Abstands)) änderte allein nichts. In 1.6.16 neu festgehalten: Liftwahl nach dem Gebiet hinter dem Lift (liftAppeal mit AREA_CROWD_AVOIDANCE) und Ausstieg an der Mittelstation nach der Gesamtlast oben und unten. In Paket B1 des Maßstabs (Mensch 1,8 m) neu festgehalten: Fahrlinie mit echten Maßen (Seil 4,5/6 m, Sitzabstand 2,0/3,3 m, Mindestluft 4,5/5 m, Stationslängen 5/12/20/22/22 m) und Ebnen der Stationen schon auf üblichen Hängen (Deck 2,0/2,7 m); `built` blieb 5/15/3/10, der Umstieg wird weiter gebaut. In Paket C1 des Maßstabs ein zweites Mal neu festgehalten: Gäste-Schlange auf echte Abstände (Reihe 1,0 m, Seite 0,7 m, Start 3,5 m), Hotel 30 × 13 m (Tür 11,5 m vor der Mitte), Mindestabstände und Pistenränder der Gebäude, Sitzradius an der Hütte 10 bis 15 m; `built` weiter 5/15/3/10, der Umstieg wird gebaut.

/** FNV-1a über den Text, 32 Bit (klein, ohne Abhängigkeit, reicht als Fingerabdruck). */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function runUntil(game: Game, time: number): void {
  while (game.state.time < time) game.step(1);
}

interface Fingerprint {
  built: { lifts: number; pistes: number; huts: number; parkingUpgrades: number };
  time: number;
  rngState: number;
  balance: number;
  guests: number;
  seasonGuests: number;
  events: Record<string, number>;
  stateHash: string;
}

function measure(): Fingerprint {
  const resort = buildTestResort();
  const { game } = resort;
  const events: Record<string, number> = {};
  game.events.onAny((event: GameEvent) => {
    events[event.type] = (events[event.type] ?? 0) + 1;
  });
  // Über Betriebsschluss, Tagesabrechnung und Nacht bis in den zweiten Skitag.
  runUntil(game, DAY_SECONDS + OPEN_SECONDS + 2 * 3600);
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(events).sort()) sorted[key] = events[key] ?? 0;
  return {
    built: resort.built,
    time: game.state.time,
    rngState: game.state.rngState,
    balance: game.state.economy.balance,
    guests: game.state.guests.length,
    seasonGuests: game.state.season.totals.guests,
    events: sorted,
    stateHash: fnv1a(JSON.stringify(game.state)),
  };
}

/** Festgehaltene Werte (ohne Wartebereich, Ebnung nur Halle, Rampe, Podest, 2026-12-12; Ausstieg quer, 2026-12-09 abends; Rampe quer, kleinere Ebene an der Bergstation, 2026-12-09; Station am Boden, Z2–Z5, 2026-12-06; davor Paket C1 des Maßstabs, B1, 1.6.16, 1.6.1 neuer Berg, 1.5.14). */
const EXPECTED: Fingerprint = {
  built: { lifts: 5, pistes: 15, huts: 3, parkingUpgrades: 10 },
  time: 124200,
  rngState: 627270098,
  balance: 45933821.00000149,
  guests: 3276,
  seasonGuests: 9704,
  events: {
    dayEnded: 1,
    dayStarted: 1,
    guestArrived: 12081,
    guestBoardedLift: 145531,
    guestFinishedRun: 147720,
    guestLeft: 8805,
    guestTurnedAway: 451,
    hutVisited: 2710,
    moneyChanged: 19264,
  },
  stateHash: '897fa47d',
};

interface RichFingerprint extends Fingerprint {
  extra: {
    hotels: number;
    stackedBuilt: boolean;
    firstRides: number;
    ticketIncome: number;
    seasonHotelIncome: number;
    hotelGuests: number;
  };
}

/** Zusatzlift oberhalb der Bergstation des ersten Lifts (Umstieg im Verbindungsradius); erste baubare Kombination. */
function buildStackedLift(game: Game): boolean {
  const first = game.state.lifts[0];
  if (!first) return false;
  for (const dx of [30, -30, 45, -45, 20]) {
    for (const length of [450, 350, 250, 150]) {
      const bottom: Vec2 = { x: first.top.x + dx, z: first.top.z - 10 };
      const top: Vec2 = { x: bottom.x, z: bottom.z - length };
      if (!game.execute({ type: 'buildLift', liftType: 'chair4', bottom, top }).ok) continue;
      for (const offset of [60, -60, 110, -110, 160]) {
        for (const sway of [0, 25, -25, 50]) {
          const points: Vec2[] = [];
          const steps = Math.max(2, Math.round(length / 150));
          for (let i = 0; i <= steps; i++) {
            const f = i / steps;
            points.push({ x: bottom.x + offset + sway * Math.sin(f * Math.PI * 2), z: top.z + length * f - 10 });
          }
          if (game.execute({ type: 'buildPiste', points }).ok) return true;
        }
      }
      return true;
    }
  }
  return false;
}

function measureRich(): RichFingerprint {
  const resort = buildTestResort();
  const { game, terrain } = resort;
  ensureHotels(game.state, terrain);
  const stackedBuilt = buildStackedLift(game);
  const events: Record<string, number> = {};
  let firstRides = 0;
  let ticketIncome = 0;
  game.events.onAny((event: GameEvent) => {
    events[event.type] = (events[event.type] ?? 0) + 1;
    if (event.type === 'guestBoardedLift' && event.firstRide) firstRides++;
    if (event.type === 'moneyChanged' && event.reason === 'tickets') ticketIncome += event.delta;
  });
  runUntil(game, DAY_SECONDS + OPEN_SECONDS + 2 * 3600);
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(events).sort()) sorted[key] = events[key] ?? 0;
  return {
    built: resort.built,
    time: game.state.time,
    rngState: game.state.rngState,
    balance: game.state.economy.balance,
    guests: game.state.guests.length,
    seasonGuests: game.state.season.totals.guests,
    events: sorted,
    stateHash: fnv1a(JSON.stringify(game.state)),
    extra: {
      hotels: game.state.hotels.length,
      stackedBuilt,
      firstRides,
      ticketIncome: Math.round(ticketIncome * 100) / 100,
      seasonHotelIncome: game.state.season.totals.hotelIncome ?? 0,
      hotelGuests: game.state.guests.filter((guest) => guest.hotelId !== undefined).length,
    },
  };
}

/** Festgehaltene Werte des reichen Szenarios (ohne Wartebereich, Ebnung nur Halle, Rampe, Podest, 2026-12-12; Ausstieg quer, 2026-12-09 abends; Rampe quer, kleinere Ebene an der Bergstation, 2026-12-09; Station am Boden, Z2–Z5, 2026-12-06; davor Paket C1 des Maßstabs, B1, 1.6.16, 1.6.1 neuer Berg, 1.5.22). */
const EXPECTED_RICH: RichFingerprint = {
  built: { lifts: 5, pistes: 15, huts: 3, parkingUpgrades: 10 },
  time: 124200,
  rngState: -322114118,
  balance: 45607059.00000149,
  guests: 3007,
  seasonGuests: 9043,
  events: {
    dayEnded: 1,
    dayStarted: 1,
    guestArrived: 11245,
    guestBoardedLift: 146848,
    guestFinishedRun: 149023,
    guestLeft: 8238,
    guestTurnedAway: 146,
    hutVisited: 2706,
    moneyChanged: 17607,
  },
  stateHash: 'f4df49ee',
  extra: { hotels: 3, stackedBuilt: true, firstRides: 11098, ticketIncome: 443920, seasonHotelIncome: 36000, hotelGuests: 439 },
};

describe('Fingerabdruck des Spielverlaufs', () => {
  it('Test-Resort über anderthalb Spieltage ergibt die festgehaltenen Werte', () => {
    const first = measure();
    expect(first).toEqual(EXPECTED);
  }, 60_000);

  it('zwei Läufe mit gleichem Seed liefern denselben Fingerabdruck', () => {
    const a = measure();
    const b = measure();
    expect(b).toEqual(a);
    expect(a.guests).toBeGreaterThan(0);
    expect(a.seasonGuests).toBeGreaterThan(0);
    // Zwei volle Läufe: unter Volllast von `npm test` reichten 60 s nicht mehr (einzeln ~35 s); nur das Zeitlimit, keine Werte.
  }, 150_000);

  it('reiches Szenario (Hotels, Umstieg, Tickets) ergibt die festgehaltenen Werte', () => {
    const first = measureRich();
    expect(first).toEqual(EXPECTED_RICH);
  }, 60_000);

  it('reiches Szenario: zwei Läufe mit gleichem Seed liefern denselben Fingerabdruck', () => {
    const a = measureRich();
    const b = measureRich();
    expect(b).toEqual(a);
    expect(a.extra.hotels).toBeGreaterThan(0);
    expect(a.extra.stackedBuilt).toBe(true);
    expect(a.extra.firstRides).toBeGreaterThan(0);
  }, 150_000);
});
