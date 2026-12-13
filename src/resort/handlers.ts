// Kommando-Handler für Lifte, Pisten, Hütten, Garagen, Hotels, Parkplatz, Land und Gelände. Buchen kein Geld: die Wirtschaft hört auf die Ereignisse.
import type { CommandHandler, SimContext } from '../core/game';
import { createLiftUsage, type GameState, type Piste } from '../core/state';
import { cleanName, GARAGE_NAME_LABEL, HOTEL_NAME_LABEL, hutNameLabel, LIFT_NAME_LABELS, nextName, pisteNameLabel, renameForDifficulty } from '../core/names';
import { evaluateParkingUpgrade, PARKING_UPGRADE_STEP } from '../core/parking';
import { HOTEL_BED_STEP, HOTEL_DEMOLISH_REASON, evaluateHotel, evaluateHotelUpgrade, HOTEL_START_BEDS } from '../core/hotel';
import { MAX_CONDITION } from '../core/piste-condition';
import { evaluateBuyCat, evaluateGarage, evaluateSellCat } from './garage';
import { catSellValue } from '../core/garage';
import { DEFAULT_HUT_TYPE, hutSeats } from '../core/huts';
import { evaluateHut, evaluateHutUpgrade } from './huts';
import { commitTerrainDeltas, deltaBounds } from '../core/terrain-edits';
import { evaluateTerraform, planTerraform, refreshPisteDifficulties } from './terraform';
import { planLiftLeveling } from './station-leveling';
import { DESCENT_LIFT_TYPES } from '../core/lift-ids';
import {
  LIFT_TYPE_SPECS,
  PISTE_WIDTH,
  type PisteOptions,
  demolishRefund,
  type DemolishTarget,
  evaluateLift,
  evaluatePiste,
  evaluateUpgrade,
  findTarget,
} from './rules';

export const buildLiftHandler: CommandHandler<'buildLift'> = {
  type: 'buildLift',
  quote: (ctx, command) =>
    evaluateLift(ctx.terrain, ctx.state.lifts, {
      type: command.liftType,
      bottom: command.bottom,
      top: command.top,
      ...(command.middle ? { middle: command.middle } : {}),
    }, { huts: ctx.state.huts, garages: ctx.state.garages, hotels: ctx.state.hotels, parking: ctx.state.parking, land: ctx.state.land }),
  apply: (ctx, command, quote) => {
    const id = ctx.newId('lift');
    const spec = LIFT_TYPE_SPECS[command.liftType];
    const { bottom, top, middle } = command;
    ctx.state.lifts.push({
      id,
      type: command.liftType,
      bottom: { x: bottom.x, z: bottom.z },
      ...(middle ? { middle: { x: middle.x, z: middle.z } } : {}),
      top: { x: top.x, z: top.z },
      capacityPerMinute: spec.capacityPerMinute,
      speed: spec.speed,
      builtAt: ctx.state.time,
      // Zubringer, wenn die Talstation im Tal liegt (Wirkung siehe Gäste-Simulation).
      feeder: ctx.terrain.zoneAt(bottom.x, bottom.z) === 'valley',
      usage: createLiftUsage(ctx.state.time),
      name: nextName(ctx.state, LIFT_NAME_LABELS[command.liftType]),
    });
    ctx.events.emit({ type: 'liftBuilt', liftId: id, cost: quote.cost });
    levelNewLift(ctx, id);
    return id;
  },
};

/**
 * Was die Herrichtung beim Bau eines Lifts an der Änderungsschicht geändert hat: die alten Werte der betroffenen Rasterpunkte
 * (0 = vorher unverändert) und die Revision danach. Rückgängig (undo.ts) setzt sie zurück. Nur im Speicher, nicht im Zustand
 * (wie die Merkinformation des Rückgängig); je Spielstand höchstens ein Eintrag.
 */
export interface LiftLevelingRecord {
  readonly liftId: string;
  readonly revision: number;
  readonly previous: Readonly<Record<string, number>>;
}
export const liftLevelingRecords = new WeakMap<object, LiftLevelingRecord>();

/**
 * Herrichtung des Geländes unter den Stationen des neuen Lifts (station-leveling.ts): ebene Fläche mit Einschnitt und
 * kleiner Aufschüttung. Im Baupreis enthalten (kein `terrainShaped`, keine Buchung); ist sie nicht möglich, bleibt das Gelände,
 * wie es ist. `commitTerrainDeltas` meldet `terrainChanged` (Kacheln, Wald, Netz der Gäste).
 */
function levelNewLift(ctx: SimContext, liftId: string): void {
  liftLevelingRecords.delete(ctx.state);
  const lift = ctx.state.lifts.find((l) => l.id === liftId);
  if (!lift) return;
  const leveling = planLiftLeveling(ctx.terrain, ctx.state, lift);
  if (Object.keys(leveling.changes).length === 0) return;
  const before = ctx.state.terrain.deltas;
  const previous: Record<string, number> = {};
  for (const key of Object.keys(leveling.changes)) previous[key] = before[key] ?? 0;
  const result = commitTerrainDeltas(ctx, leveling.changes);
  if (!result.ok) return;
  liftLevelingRecords.set(ctx.state, { liftId, revision: ctx.state.terrain.revision, previous });
  const bounds = deltaBounds(leveling.changes);
  if (bounds) refreshPisteDifficulties(ctx.terrain, ctx.state, bounds);
}

/**
 * Rückgängig eines Liftbaus: die Herrichtung zurücknehmen, wenn sie zu diesem Lift gehört und die Schicht seither unverändert
 * ist. Liefert, ob etwas zurückgesetzt wurde.
 */
export function revertLiftLeveling(ctx: SimContext, liftId: string): boolean {
  const record = liftLevelingRecords.get(ctx.state);
  if (!record || record.liftId !== liftId) return false;
  liftLevelingRecords.delete(ctx.state);
  if (ctx.state.terrain.revision !== record.revision) return false;
  const result = commitTerrainDeltas(ctx, record.previous, 'set');
  if (!result.ok) return false;
  const bounds = deltaBounds(record.previous);
  if (bounds) refreshPisteDifficulties(ctx.terrain, ctx.state, bounds);
  return true;
}

/** Ausbau (chair4 → chair6/chair8, chair6 → chair8): Kapazität und Tempo aus LIFT_TYPE_SPECS, Strecke und Zählung bleiben. */
export const upgradeLiftHandler: CommandHandler<'upgradeLift'> = {
  type: 'upgradeLift',
  quote: (ctx, command) => evaluateUpgrade(ctx.terrain, ctx.state.lifts, command.liftId, command.toType),
  apply: (ctx, command, quote) => {
    const lift = ctx.state.lifts.find((l) => l.id === command.liftId);
    if (!lift) return undefined;
    const from = lift.type;
    const spec = LIFT_TYPE_SPECS[command.toType];
    lift.type = command.toType;
    lift.capacityPerMinute = spec.capacityPerMinute;
    lift.speed = spec.speed;
    ctx.events.emit({ type: 'liftUpgraded', liftId: lift.id, cost: quote.cost, from, to: command.toType });
    return undefined;
  },
};

export const setFeederHandler: CommandHandler<'setFeeder'> = {
  type: 'setFeeder',
  quote: (ctx, command) =>
    ctx.state.lifts.some((l) => l.id === command.liftId)
      ? { ok: true, cost: 0 }
      : { ok: false, cost: 0, reason: 'Lift nicht gefunden' },
  apply: (ctx, command) => {
    const lift = ctx.state.lifts.find((l) => l.id === command.liftId);
    if (!lift || lift.feeder === command.feeder) return undefined;
    lift.feeder = command.feeder;
    ctx.events.emit({ type: 'liftFeederChanged', liftId: lift.id, feeder: lift.feeder });
    return undefined;
  },
};

/** Ablehnung, wenn der Lift keine Talfahrt haben kann (nur Gondeln). */
export const DESCENT_TYPE_REASON = 'Talfahrt gibt es nur bei Gondeln';

/**
 * Talfahrt erlauben bzw. sperren. Nur für Lifttypen mit Talfahrt (DESCENT_LIFT_TYPES); das Netz der Gäste
 * baut sich über den Hash neu. Beim Sperren verlassen Wartende die Schlange, Fahrende fahren zu Ende (src/skiers/sim.ts).
 */
export const setDescentHandler: CommandHandler<'setDescent'> = {
  type: 'setDescent',
  quote: (ctx, command) => {
    const lift = ctx.state.lifts.find((l) => l.id === command.liftId);
    if (!lift) return { ok: false, cost: 0, reason: 'Lift nicht gefunden' };
    if (!DESCENT_LIFT_TYPES.includes(lift.type)) return { ok: false, cost: 0, reason: DESCENT_TYPE_REASON };
    return { ok: true, cost: 0 };
  },
  apply: (ctx, command) => {
    const lift = ctx.state.lifts.find((l) => l.id === command.liftId);
    if (!lift || !DESCENT_LIFT_TYPES.includes(lift.type)) return undefined;
    // Fehlt das Feld, gilt die Talfahrt als erlaubt: nur bei einer echten Änderung schreiben und melden.
    if ((lift.descentAllowed !== false) === command.allowed) return undefined;
    lift.descentAllowed = command.allowed;
    ctx.events.emit({ type: 'liftDescentChanged', liftId: lift.id, allowed: command.allowed });
    return undefined;
  },
};

export const buildPisteHandler: CommandHandler<'buildPiste'> = {
  type: 'buildPiste',
  quote: (ctx, command) => evaluatePiste(ctx.terrain, ctx.state.lifts, command.points, pisteOptions(ctx.state, command)),
  apply: (ctx, command, quote) => {
    // Punkte und Schwierigkeit neu rechnen: dasselbe Ergebnis wie in quote, aber ohne sich auf Zusatzfelder zu verlassen.
    const evaluated = evaluatePiste(ctx.terrain, ctx.state.lifts, command.points, pisteOptions(ctx.state, command));
    if (!evaluated.ok || !evaluated.points || !evaluated.difficulty) return undefined;
    const id = ctx.newId('piste');
    ctx.state.pistes.push({
      id,
      points: evaluated.points,
      difficulty: evaluated.difficulty,
      name: nextName(ctx.state, pisteNameLabel(evaluated.difficulty)),
      width: evaluated.width ?? PISTE_WIDTH,
      builtAt: ctx.state.time,
      condition: MAX_CONDITION,
    });
    ctx.events.emit({ type: 'pisteBuilt', pisteId: id, cost: quote.cost });
    return id;
  },
};

function pisteOptions(
  state: Pick<GameState, 'pistes' | 'huts' | 'garages' | 'hotels' | 'land'>,
  command: { width?: number; snap?: boolean },
  editing?: Piste,
): PisteOptions {
  const pistes = state.pistes;
  return {
    buildings: { huts: state.huts, garages: state.garages, hotels: state.hotels },
    land: state.land,
    pistes: editing ? pistes.filter((p) => p.id !== editing.id) : pistes,
    ...(command.width !== undefined ? { width: command.width } : {}),
    ...(command.snap !== undefined ? { snap: command.snap } : {}),
    ...(editing ? { editing } : {}),
  };
}

/** Piste ändern (Punkte verschieben/verlängern, Breite): Linienzug, Breite und Schwierigkeit neu; Kosten = Mehrpreis. */
export const editPisteHandler: CommandHandler<'editPiste'> = {
  type: 'editPiste',
  quote: (ctx, command) => {
    const piste = ctx.state.pistes.find((p) => p.id === command.pisteId);
    if (!piste) return { ok: false, cost: 0, reason: 'Piste nicht gefunden' };
    return evaluatePiste(ctx.terrain, ctx.state.lifts, command.points, pisteOptions(ctx.state, command, piste));
  },
  apply: (ctx, command, quote) => {
    const piste = ctx.state.pistes.find((p) => p.id === command.pisteId);
    if (!piste) return undefined;
    const evaluated = evaluatePiste(ctx.terrain, ctx.state.lifts, command.points, pisteOptions(ctx.state, command, piste));
    if (!evaluated.ok || !evaluated.points || !evaluated.difficulty) return undefined;
    const oldDifficulty = piste.difficulty;
    piste.points = evaluated.points;
    piste.difficulty = evaluated.difficulty;
    renameForDifficulty(ctx.state, piste, oldDifficulty);
    piste.width = evaluated.width ?? piste.width;
    ctx.events.emit({ type: 'pisteEdited', pisteId: piste.id, cost: quote.cost });
    return piste.id;
  },
};

/** Begründung, wenn der Spieler den Parkplatz abreißen will (Abriss-Kommando und Vorschau). */
export const PARKING_DEMOLISH_REASON = 'Der Parkplatz lässt sich nicht abreißen, nur ausbauen.';

/** Entfernt die Anlage aus dem Zustand (Abriss und Rückgängig); false beim Parkplatz, der bleibt. */
export function removeTarget(state: GameState, target: DemolishTarget): boolean {
  if (target.kind === 'lift') state.lifts.splice(state.lifts.indexOf(target.lift), 1);
  else if (target.kind === 'hut') state.huts.splice(state.huts.indexOf(target.hut), 1);
  else if (target.kind === 'garage') state.garages.splice(state.garages.indexOf(target.garage), 1);
  else if (target.kind === 'hotel') state.hotels.splice(state.hotels.indexOf(target.hotel), 1);
  else if (target.kind === 'piste') state.pistes.splice(state.pistes.indexOf(target.piste), 1);
  else return false;
  return true;
}

export const demolishHandler: CommandHandler<'demolish'> = {
  type: 'demolish',
  quote: (ctx, command) => {
    const target = findTarget(ctx.state.lifts, ctx.state.pistes, command.targetId, ctx.state.huts, ctx.state.parking, ctx.state.garages, ctx.state.hotels);
    if (!target) return { ok: false, cost: 0, reason: 'Nicht gefunden' };
    // Die Start-Hotels bleiben stehen wie der Parkplatz: ohne sie gäbe es keine Betten und keine Hotelgäste.
    if (target.kind === 'hotel' && target.hotel.starter) return { ok: false, cost: 0, reason: HOTEL_DEMOLISH_REASON };
    // Der Parkplatz bleibt immer stehen: ohne ihn gäbe es keine Platzgrenze und keine Gebühr (Schlupfloch).
    if (target.kind === 'parking') return { ok: false, cost: 0, reason: PARKING_DEMOLISH_REASON };
    return { ok: true, cost: -demolishRefund(ctx.terrain, target) };
  },
  apply: (ctx, command, quote) => {
    const target = findTarget(ctx.state.lifts, ctx.state.pistes, command.targetId, ctx.state.huts, ctx.state.parking, ctx.state.garages, ctx.state.hotels);
    if (!target) return undefined;
    // Nicht erreichbar für den Parkplatz: quote lehnt den Abriss ab.
    if (!removeTarget(ctx.state, target)) return undefined;
    ctx.events.emit({
      type: 'demolished',
      targetId: command.targetId,
      kind: target.kind,
      refund: -quote.cost,
      ...(target.kind === 'lift' ? { bottom: target.lift.bottom, top: target.lift.top, ...(target.lift.middle ? { middle: target.lift.middle } : {}) } : {}),
    });
    return undefined;
  },
};

/** Drehwinkel für den Zustand: auf (−π, π] gebracht, nur gesetzt, wenn er nicht 0 ist (alte Spielstände bleiben gleich). */
function rotationField(rotation: number | undefined): { rotation?: number } {
  if (rotation === undefined || !Number.isFinite(rotation)) return {};
  const wrapped = Math.atan2(Math.sin(rotation), Math.cos(rotation));
  return Math.abs(wrapped) < 1e-6 ? {} : { rotation: wrapped };
}

export const buildHutHandler: CommandHandler<'buildHut'> = {
  type: 'buildHut',
  quote: (ctx, command) => evaluateHut(ctx.terrain, ctx.state, command.position, command.hutType),
  apply: (ctx, command, quote) => {
    const id = ctx.newId('hut');
    const type = command.hutType ?? DEFAULT_HUT_TYPE;
    ctx.state.huts.push({ id, name: nextName(ctx.state, hutNameLabel(type)), type, level: 1, position: { x: command.position.x, z: command.position.z }, ...rotationField(command.rotation), builtAt: ctx.state.time });
    ctx.events.emit({ type: 'hutBuilt', hutId: id, cost: quote.cost });
    return id;
  },
};

export const upgradeHutHandler: CommandHandler<'upgradeHut'> = {
  type: 'upgradeHut',
  quote: (ctx, command) => evaluateHutUpgrade(ctx.state, command.hutId),
  apply: (ctx, command, quote) => {
    const hut = ctx.state.huts.find((h) => h.id === command.hutId);
    if (!hut) return undefined;
    hut.level += 1;
    ctx.events.emit({ type: 'hutUpgraded', hutId: hut.id, level: hut.level, seats: hutSeats(hut.type, hut.level), cost: quote.cost });
    return undefined;
  },
};

export const buildGarageHandler: CommandHandler<'buildGarage'> = {
  type: 'buildGarage',
  quote: (ctx, command) => evaluateGarage(ctx.terrain, ctx.state, command.position),
  apply: (ctx, command, quote) => {
    const id = ctx.newId('garage');
    ctx.state.garages.push({
      id,
      name: nextName(ctx.state, GARAGE_NAME_LABEL),
      position: { x: command.position.x, z: command.position.z },
      ...rotationField(command.rotation),
      cats: 0,
      builtAt: ctx.state.time,
    });
    ctx.events.emit({ type: 'garageBuilt', garageId: id, cost: quote.cost });
    return id;
  },
};

export const buildHotelHandler: CommandHandler<'buildHotel'> = {
  type: 'buildHotel',
  quote: (ctx, command) => evaluateHotel(ctx.terrain, ctx.state, command.position, command.rotation ?? 0),
  apply: (ctx, command, quote) => {
    const id = ctx.newId('hotel');
    ctx.state.hotels.push({
      id,
      name: nextName(ctx.state, HOTEL_NAME_LABEL),
      position: { x: command.position.x, z: command.position.z },
      ...rotationField(command.rotation),
      beds: HOTEL_START_BEDS,
      builtAt: ctx.state.time,
    });
    ctx.events.emit({ type: 'hotelBuilt', hotelId: id, cost: quote.cost });
    return id;
  },
};

export const upgradeHotelHandler: CommandHandler<'upgradeHotel'> = {
  type: 'upgradeHotel',
  quote: (ctx, command) => evaluateHotelUpgrade(ctx.state, command.hotelId),
  apply: (ctx, command, quote) => {
    const hotel = ctx.state.hotels.find((h) => h.id === command.hotelId);
    if (!hotel) return undefined;
    hotel.beds += HOTEL_BED_STEP;
    ctx.events.emit({ type: 'hotelUpgraded', hotelId: hotel.id, beds: hotel.beds, cost: quote.cost });
    return undefined;
  },
};

export const buyCatHandler: CommandHandler<'buyCat'> = {
  type: 'buyCat',
  quote: (ctx, command) => evaluateBuyCat(ctx.state, command.garageId),
  apply: (ctx, command, quote) => {
    const garage = ctx.state.garages.find((g) => g.id === command.garageId);
    if (!garage) return undefined;
    garage.cats++;
    ctx.events.emit({ type: 'catBought', garageId: garage.id, cost: quote.cost, cats: garage.cats });
    return undefined;
  },
};

export const sellCatHandler: CommandHandler<'sellCat'> = {
  type: 'sellCat',
  quote: (ctx, command) => evaluateSellCat(ctx.state, command.garageId),
  apply: (ctx, command) => {
    const garage = ctx.state.garages.find((g) => g.id === command.garageId);
    if (!garage || garage.cats <= 0) return undefined;
    garage.cats--;
    ctx.events.emit({ type: 'catSold', garageId: garage.id, refund: catSellValue(), cats: garage.cats });
    return undefined;
  },
};

export const upgradeParkingHandler: CommandHandler<'upgradeParking'> = {
  type: 'upgradeParking',
  quote: (ctx) => evaluateParkingUpgrade(ctx.state),
  apply: (ctx, _command, quote) => {
    const parking = ctx.state.parking;
    if (!parking) return undefined;
    parking.capacity += PARKING_UPGRADE_STEP;
    ctx.events.emit({ type: 'parkingUpgraded', capacity: parking.capacity, cost: quote.cost });
    return undefined;
  },
};

/** Lift, Piste oder Garage umbenennen: 1 bis MAX_NAME_LENGTH Zeichen. */
export const renameObjectHandler: CommandHandler<'renameObject'> = {
  type: 'renameObject',
  quote: (ctx, command) => {
    if (cleanName(command.name) === null) return { ok: false, cost: 0, reason: 'Der Name muss 1 bis 24 Zeichen lang sein' };
    const exists = ctx.state.lifts.some((l) => l.id === command.id) || ctx.state.pistes.some((p) => p.id === command.id) ||
      ctx.state.garages.some((g) => g.id === command.id) || ctx.state.huts.some((h) => h.id === command.id) || ctx.state.hotels.some((h) => h.id === command.id);
    return exists ? { ok: true, cost: 0 } : { ok: false, cost: 0, reason: 'Nicht gefunden' };
  },
  apply: (ctx, command) => {
    const name = cleanName(command.name);
    if (name === null) return undefined;
    const target = ctx.state.lifts.find((l) => l.id === command.id) ?? ctx.state.pistes.find((p) => p.id === command.id) ?? ctx.state.garages.find((g) => g.id === command.id) ?? ctx.state.huts.find((h) => h.id === command.id) ?? ctx.state.hotels.find((h) => h.id === command.id);
    if (target) target.name = name;
    return undefined;
  },
};

/**
 * Gelände formen: Quote prüft auch, ob alle Anlagen danach gültig bleiben (nichts wird zerstört). Apply legt die
 * Änderungen in die Schicht, rechnet die Schwierigkeit der betroffenen Pisten neu und meldet die Kosten.
 */
export const terraformHandler: CommandHandler<'terraform'> = {
  type: 'terraform',
  quote: (ctx, command) => evaluateTerraform(ctx.terrain, ctx.state, command),
  apply: (ctx, command, quote) => {
    const plan = planTerraform(ctx.terrain, ctx.state.terrain.deltas, command, ctx.state.land);
    if (!plan.ok) return undefined;
    const result = commitTerrainDeltas(ctx, plan.changes);
    if (!result.ok) return undefined;
    refreshPisteDifficulties(ctx.terrain, ctx.state, plan.bounds);
    ctx.events.emit({ type: 'terrainShaped', cost: quote.cost, volume: plan.volume });
    return undefined;
  },
};
