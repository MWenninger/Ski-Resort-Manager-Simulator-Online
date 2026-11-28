// Wächter für STATE_VERSION: Die Schlüsselstruktur eines voll besetzten Zustands (alle optionalen Felder gesetzt,
// alle Aktivitätsarten der Gäste) wird mit einer eingecheckten Liste verglichen. Ändert sich ein Feld ohne neue
// STATE_VERSION, schlägt der Test fehl; ältere Spielstände würden sonst stillschweigend falsch geladen.
import { describe, expect, it } from 'vitest';
import { createInitialState } from './initial-state';
import { createLiftUsage, STATE_VERSION, type Guest, type GameState } from './state';

/** Version, zu der `EXPECTED_SHAPE` gehört. Beim Erhöhen von STATE_VERSION zusammen mit der Liste anpassen. */
const SHAPE_VERSION = 27;

/** Pfade mit frei benannten Schlüsseln (Ids, Rasterindizes, Namen): nur der Pfad zählt, nicht die Schlüssel darunter. */
const OPEN_MAPS = new Set(['terrain.deltas', 'nameCounters', 'loadSnapshot.pistes']);

const guestBase: Omit<Guest, 'id' | 'activity'> = {
  skill: 'intermediate',
  position: { x: 1, y: 2, z: 3 },
  arrivedAt: 1,
  departAt: 2,
  runs: 3,
  lastPisteId: 'piste-1',
  lastLiftId: 'lift-1',
  mood: 70,
  ate: true,
  wake: 5,
  hotelId: 'hotel-1',
  ticketPaid: true,
};

/** Ein Zustand, in dem jedes Feld des Formats (auch jedes optionale) gesetzt ist. */
function fullState(): GameState {
  const state = createInitialState(7, { balance: 1000, ticketPrice: 50 });
  state.lifts.push({
    id: 'lift-1',
    type: 'gondola',
    bottom: { x: 0, z: 0 },
    middle: { x: 0, z: -100 },
    top: { x: 0, z: -200 },
    capacityPerMinute: 100,
    speed: 5,
    builtAt: 0,
    feeder: true,
    usage: createLiftUsage(0),
    name: 'Gondel 1',
    descentAllowed: false,
  });
  state.pistes.push({
    id: 'piste-1',
    points: [{ x: 0, z: 0 }, { x: 0, z: 100 }],
    difficulty: 'red',
    width: 30,
    builtAt: 0,
    usage: createLiftUsage(0),
    name: 'Rot 1',
    condition: 90,
  });
  state.huts.push({ id: 'hut-1', name: 'Berghütte 1', type: 'lodge', level: 2, position: { x: 1, z: 1 }, rotation: 0.5, builtAt: 0 });
  state.garages.push({ id: 'garage-1', name: 'Garage 1', position: { x: 2, z: 2 }, rotation: 0.5, cats: 1, builtAt: 0 });
  state.hotels.push({ id: 'hotel-1', name: 'Hotel 1', position: { x: 3, z: 3 }, rotation: 0.5, beds: 150, builtAt: 0, starter: true });
  state.parking = { position: { x: 4, z: 4 }, capacity: 100 };
  state.parkingRemoved = false;
  state.nameCounters = { Blau: 1 };
  state.arrivalCarry = 0.5;
  state.lodgingCarry = 0.5;
  state.loadSnapshot = { slot: 1, pistes: { 'piste-1': 3 }, liftUtilization: 0.5 };
  state.terrain = { revision: 1, deltas: { '1,2': 1.5 } };
  state.land = { blocks: ['0,0'] };
  const economy = state.economy;
  economy.history.push({ time: 1, amount: 5, reason: 'tickets' });
  economy.carCarry = 0.5;
  economy.overnightShare = 0.3;
  economy.today = { ...economy.today, parkingIncome: 1, hotelIncome: 1, garageCost: 1 };
  economy.dayHistory.push({ ...economy.today, result: 1, balance: 2, loan: 0, satisfaction: 70 });
  state.season.totals = { ...state.season.totals, parkingIncome: 1, hotelIncome: 1 };
  // Gäste in allen Aktivitätsarten, jede mit allen optionalen Feldern
  const activities: Guest['activity'][] = [
    { kind: 'walking', target: { x: 1, z: 1 }, from: { x: 0, z: 0 }, since: 1 },
    { kind: 'queueing', liftId: 'lift-1', since: 1 },
    { kind: 'riding', liftId: 'lift-1', progress: 0.5, since: 1, until: 2 },
    { kind: 'skiing', pisteId: 'piste-1', progress: 0.5, since: 1, until: 2, part: 1 },
    {
      kind: 'eating', hutId: 'hut-1', target: { x: 1, z: 1 }, until: 5, from: { x: 0, z: 0 }, since: 1,
      resume: { pisteId: 'piste-1', progress: 0.5, part: 1 },
    },
    { kind: 'leaving', target: { x: 1, z: 1 }, from: { x: 0, z: 0 }, since: 1 },
  ];
  activities.forEach((activity, i) => state.guests.push({ ...guestBase, id: `guest-${i}`, activity }));
  return state;
}

/** Sortierte Liste aller Pfade `a.b[].c : typ`; Arrays als `[]`, vereinigt über alle Elemente. */
function shapeOf(value: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown, path: string): void => {
    if (Array.isArray(v)) {
      out.add(`${path}[]`);
      for (const item of v) walk(item, `${path}[]`);
    } else if (v !== null && typeof v === 'object') {
      if (OPEN_MAPS.has(path)) {
        out.add(`${path}{}`);
        return;
      }
      for (const [key, child] of Object.entries(v)) walk(child, path === '' ? key : `${path}.${key}`);
    } else {
      out.add(`${path}: ${v === null ? 'null' : typeof v}`);
    }
  };
  walk(value, '');
  return [...out].sort();
}

const EXPECTED_SHAPE: string[] = [
  'arrivalCarry: number',
  'difficulty: string',
  'economy.arrivalsPerHour: number',
  'economy.balance: number',
  'economy.carCarry: number',
  'economy.dayHistory[]',
  'economy.dayHistory[].balance: number',
  'economy.dayHistory[].day: number',
  'economy.dayHistory[].garageCost: number',
  'economy.dayHistory[].guests: number',
  'economy.dayHistory[].hotelIncome: number',
  'economy.dayHistory[].hutIncome: number',
  'economy.dayHistory[].interest: number',
  'economy.dayHistory[].loan: number',
  'economy.dayHistory[].operationCost: number',
  'economy.dayHistory[].parkingIncome: number',
  'economy.dayHistory[].result: number',
  'economy.dayHistory[].satisfaction: number',
  'economy.dayHistory[].ticketIncome: number',
  'economy.history[]',
  'economy.history[].amount: number',
  'economy.history[].reason: string',
  'economy.history[].time: number',
  'economy.loan: number',
  'economy.overnightShare: number',
  'economy.ticketPrice: number',
  'economy.today.day: number',
  'economy.today.garageCost: number',
  'economy.today.guests: number',
  'economy.today.hotelIncome: number',
  'economy.today.hutIncome: number',
  'economy.today.interest: number',
  'economy.today.operationCost: number',
  'economy.today.parkingIncome: number',
  'economy.today.ticketIncome: number',
  'economy.totalExpenses: number',
  'economy.totalIncome: number',
  'garages[]',
  'garages[].builtAt: number',
  'garages[].cats: number',
  'garages[].id: string',
  'garages[].name: string',
  'garages[].position.x: number',
  'garages[].position.z: number',
  'garages[].rotation: number',
  'guests[]',
  'guests[].activity.from.x: number',
  'guests[].activity.from.z: number',
  'guests[].activity.hutId: string',
  'guests[].activity.kind: string',
  'guests[].activity.liftId: string',
  'guests[].activity.part: number',
  'guests[].activity.pisteId: string',
  'guests[].activity.progress: number',
  'guests[].activity.resume.part: number',
  'guests[].activity.resume.pisteId: string',
  'guests[].activity.resume.progress: number',
  'guests[].activity.since: number',
  'guests[].activity.target.x: number',
  'guests[].activity.target.z: number',
  'guests[].activity.until: number',
  'guests[].arrivedAt: number',
  'guests[].ate: boolean',
  'guests[].departAt: number',
  'guests[].hotelId: string',
  'guests[].ticketPaid: boolean',
  'guests[].id: string',
  // optionales Feld ohne Versionssprung (Liftwechsel); ältere Stände laden ohne Malus
  'guests[].lastLiftId: string',
  'guests[].lastPisteId: string',
  'guests[].mood: number',
  'guests[].position.x: number',
  'guests[].position.y: number',
  'guests[].position.z: number',
  'guests[].runs: number',
  'guests[].skill: string',
  'guests[].wake: number',
  'hotels[]',
  'hotels[].beds: number',
  'hotels[].builtAt: number',
  'hotels[].id: string',
  'hotels[].name: string',
  'hotels[].position.x: number',
  'hotels[].position.z: number',
  'hotels[].rotation: number',
  'hotels[].starter: boolean',
  'huts[]',
  'huts[].builtAt: number',
  'huts[].id: string',
  'huts[].level: number',
  'huts[].name: string',
  'huts[].position.x: number',
  'huts[].position.z: number',
  'huts[].rotation: number',
  'huts[].type: string',
  'land.blocks[]',
  'land.blocks[]: string',
  'lifts[]',
  'lifts[].bottom.x: number',
  'lifts[].bottom.z: number',
  'lifts[].builtAt: number',
  'lifts[].capacityPerMinute: number',
  'lifts[].descentAllowed: boolean',
  'lifts[].feeder: boolean',
  'lifts[].id: string',
  'lifts[].middle.x: number',
  'lifts[].middle.z: number',
  'lifts[].name: string',
  'lifts[].speed: number',
  'lifts[].top.x: number',
  'lifts[].top.z: number',
  'lifts[].type: string',
  'lifts[].usage.lastMinute: number',
  'lifts[].usage.perMinute[]',
  'lifts[].usage.perMinute[]: number',
  'lifts[].usage.since: number',
  'loadSnapshot.liftUtilization: number',
  'loadSnapshot.pistes{}',
  'loadSnapshot.slot: number',
  'lodgingCarry: number',
  'nameCounters{}',
  'nextId: number',
  'parking.capacity: number',
  'parking.position.x: number',
  'parking.position.z: number',
  'parkingRemoved: boolean',
  'pistes[]',
  'pistes[].builtAt: number',
  'pistes[].condition: number',
  'pistes[].difficulty: string',
  'pistes[].id: string',
  'pistes[].name: string',
  'pistes[].points[]',
  'pistes[].points[].x: number',
  'pistes[].points[].z: number',
  'pistes[].usage.lastMinute: number',
  'pistes[].usage.perMinute[]',
  'pistes[].usage.perMinute[]: number',
  'pistes[].usage.since: number',
  'pistes[].width: number',
  'rngState: number',
  'satisfaction: number',
  'season.ended: boolean',
  'season.number: number',
  'season.startDay: number',
  'season.totals.days: number',
  'season.totals.guests: number',
  'season.totals.hotelIncome: number',
  'season.totals.hutIncome: number',
  'season.totals.interest: number',
  'season.totals.operationCost: number',
  'season.totals.parkingIncome: number',
  'season.totals.satisfactionSum: number',
  'season.totals.ticketIncome: number',
  'seed: number',
  'speed: number',
  'terrain.deltas{}',
  'terrain.revision: number',
  'time: number',
  'version: number',
];

describe('Zustandsformat: Wächter für STATE_VERSION', () => {
  it('die Liste gehört zur aktuellen STATE_VERSION', () => {
    expect(
      STATE_VERSION,
      `STATE_VERSION ist ${STATE_VERSION}, die Liste in state-shape.test.ts gilt für ${SHAPE_VERSION}: nach dem Erhöhen EXPECTED_SHAPE und SHAPE_VERSION aktualisieren.`,
    ).toBe(SHAPE_VERSION);
  });

  it('die Schlüsselstruktur eines voll besetzten Zustands stimmt mit der eingecheckten Liste überein', () => {
    const actual = shapeOf(fullState());
    const missing = EXPECTED_SHAPE.filter((p) => !actual.includes(p));
    const added = actual.filter((p) => !EXPECTED_SHAPE.includes(p));
    const hint =
      'Das Zustandsformat (src/core/state.ts) hat sich geändert, ohne dass STATE_VERSION erhöht wurde. ' +
      'Gewollt: STATE_VERSION erhöhen (löscht alle Spielstände, vorher abstimmen), dann SHAPE_VERSION und EXPECTED_SHAPE hier anpassen. ' +
      'Nur ein neues optionales Feld mit sicherem Standard (fehlt = alter Wert), das ältere Spielstände unverändert laden: ' +
      'EXPECTED_SHAPE ergänzen und die Änderung begründen.\n' +
      `Fehlt jetzt: ${JSON.stringify(missing)}\nNeu: ${JSON.stringify(added)}`;
    expect(actual.length, hint).toBeGreaterThan(0);
    expect(added, hint).toEqual([]);
    expect(missing, hint).toEqual([]);
  });

  it('der Gast-Zustand deckt alle Aktivitätsarten ab', () => {
    const kinds = new Set(fullState().guests.map((g) => g.activity.kind));
    expect([...kinds].sort()).toEqual(['eating', 'leaving', 'queueing', 'riding', 'skiing', 'walking']);
  });
});
