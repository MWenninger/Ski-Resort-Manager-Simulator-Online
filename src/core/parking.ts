// Parkplatz: Plätze, Gebühr, Ausbau und Form der Parkfläche. Reine Funktionen des Zustands (kein Three.js, kein DOM).
import type { Quote } from './commands';
import { liftStations } from './geometry';
import type { GameState, Guest, ParkingLot, Vec2 } from './state';
import type { Terrain } from './terrain';

/** Plätze eines neuen Parkplatzes. */
export const PARKING_START_CAPACITY = 100;
/** Ein Ausbau bringt so viele Plätze, kostet so viel (Euro) und geht bis zu dieser Obergrenze. */
export const PARKING_UPGRADE_STEP = 100;
export const PARKING_UPGRADE_COST = 40_000;
export const PARKING_MAX_CAPACITY = 2000;
/** Ein Platz gehört einem Auto; im Schnitt kommen so viele Gäste in einem Auto. */
export const GUESTS_PER_CAR = 3;
/** Parkgebühr je Auto, einmal bei der Ankunft (Euro). */
export const PARKING_FEE = 6;
/** Betriebskosten des Parkplatzes je Spielstunde (nur im Skitag). */
export const PARKING_OPERATING_COST_PER_HOUR = 100;
/**
 * Form des Parkplatzes (seit 0.9.41): Rechtecke („Blöcke“) zu je 100 Plätzen, 50 m breit und 60 m tief (10 Spalten zu 5 m,
 * 10 Reihen zu 6 m = 30 m² je Platz). Der erste Block liegt mittig auf `position`; weitere kommen in Reihen zu je drei
 * Blöcken auf der vom Berg abgewandten Seite (+z): Block 0 mittig, Block 1 rechts daneben, Block 2 links daneben, dann
 * die nächste Reihe weiter weg vom Berg. 2000 Plätze (20 Blöcke) brauchen 7 Reihen und passen in die Karte.
 */
export const PARKING_BLOCK_WIDTH = 50;
export const PARKING_BLOCK_DEPTH = 60;
export const PARKING_BLOCKS_PER_ROW = 3;
/** Plätze je Block und Maße eines Platzes (m). */
export const PARKING_BLOCK_SPACES = 100;
export const PARKING_SLOT_WIDTH = 5;
export const PARKING_SLOT_DEPTH = 6;
/** Breite der öffentlichen Anfahrtsstraße (m): Darstellung und Schneise im Wald. Hier, damit auch das Gelände sie liest. */
export const ROAD_WIDTH = 8;
/** Durchschnittliche Aufenthaltsdauer in Stunden (für die Obergrenze des Andrangs, siehe demand.ts). */
export const AVERAGE_STAY_HOURS = 2.5;
/** So viel Zufriedenheit kostet ein abgewiesener Gast (Punkte): Parkplatz voll oder, für Hotelgäste, keine Betten frei. */
export const TURNED_AWAY_PENALTY = 0.05;

/** Neuer Parkplatz mit Startgröße. */
export function createParking(position: Vec2): ParkingLot {
  return { position: { x: position.x, z: position.z }, capacity: PARKING_START_CAPACITY };
}

/** Legt den Parkplatz am Ankunftspunkt an, wenn der Spielstand keinen hat (neues Spiel, Alt-Spielstand). */
export function ensureParking(state: Pick<GameState, 'parking' | 'parkingRemoved'>, terrain: Terrain): void {
  // Der Parkplatz lässt sich nicht abreißen. Nur Spielstände bis 0.4.6, in denen er noch abgerissen werden konnte,
  // tragen parkingRemoved; dort bleibt er weg (Altverhalten). Spielstände ohne Markierung bekommen einen.
  if (!state.parkingRemoved) state.parking ??= createParking(terrain.arrival);
}

/**
 * Anteil des Ausbauwerts, der beim Abriss des Parkplatzes erstattet würde. Der Parkplatz lässt sich inzwischen
 * nicht mehr abreißen (demolish lehnt ab); Wert und parkingRefund bleiben für demolishRefund in src/resort/rules.ts.
 */
export const PARKING_REFUND_RATE = 0.25;

/** Wert der Ausbauten: bezahlte Ausbaustufen (der Startplatz selbst war gratis). */
export function parkingValue(parking: Pick<ParkingLot, 'capacity'>): number {
  const steps = Math.max(0, Math.round((parking.capacity - PARKING_START_CAPACITY) / PARKING_UPGRADE_STEP));
  return steps * PARKING_UPGRADE_COST;
}

/** Erstattung beim Abriss des Parkplatzes (Euro, ≥ 0); wird nicht mehr gebucht, siehe PARKING_REFUND_RATE. */
export function parkingRefund(parking: Pick<ParkingLot, 'capacity'>): number {
  return Math.round(parkingValue(parking) * PARKING_REFUND_RATE);
}

/** Achsenparalleles Rechteck der Parkfläche in Metern. */
export interface ParkingRect {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

/** Zahl der Blöcke (je 100 Plätze, mindestens einer). */
export function parkingBlockCount(capacity: number): number {
  return Math.max(1, Math.ceil(capacity / PARKING_BLOCK_SPACES));
}

/** Die Blöcke der Parkfläche in der Reihenfolge, in der sie beim Ausbau entstehen. */
export function parkingBlocks(parking: Pick<ParkingLot, 'position' | 'capacity'>): ParkingRect[] {
  const columns = [0, 1, -1];
  const blocks: ParkingRect[] = [];
  for (let k = 0; k < parkingBlockCount(parking.capacity); k++) {
    const row = Math.floor(k / PARKING_BLOCKS_PER_ROW);
    const column = columns[k % PARKING_BLOCKS_PER_ROW] ?? 0;
    const cx = parking.position.x + column * PARKING_BLOCK_WIDTH;
    const cz = parking.position.z + row * PARKING_BLOCK_DEPTH;
    blocks.push({ x0: cx - PARKING_BLOCK_WIDTH / 2, z0: cz - PARKING_BLOCK_DEPTH / 2, x1: cx + PARKING_BLOCK_WIDTH / 2, z1: cz + PARKING_BLOCK_DEPTH / 2 });
  }
  return blocks;
}

/** Umschließendes Rechteck der ganzen Parkfläche. */
export function parkingBounds(parking: Pick<ParkingLot, 'position' | 'capacity'>): ParkingRect {
  const blocks = parkingBlocks(parking);
  return {
    x0: Math.min(...blocks.map((b) => b.x0)),
    z0: Math.min(...blocks.map((b) => b.z0)),
    x1: Math.max(...blocks.map((b) => b.x1)),
    z1: Math.max(...blocks.map((b) => b.z1)),
  };
}

/** Waagerechter Abstand eines Punkts zu einem Rechteck (0 darin oder auf dem Rand). */
export function distanceToRect(rect: { readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number }, point: Vec2): number {
  return Math.hypot(Math.max(rect.x0 - point.x, 0, point.x - rect.x1), Math.max(rect.z0 - point.z, 0, point.z - rect.z1));
}

/** Abstand eines Punkts zur Parkfläche (0 auf der Fläche). */
export function distanceToParking(parking: Pick<ParkingLot, 'position' | 'capacity'>, point: Vec2): number {
  let best = Infinity;
  for (const block of parkingBlocks(parking)) {
    best = Math.min(best, distanceToRect(block, point));
  }
  return best;
}

/** Länge der öffentlichen Anfahrtsstraße ab dem Parkplatz in Metern (nur Darstellung, siehe src/resort/parking-render.ts). */
export const ACCESS_ROAD_LENGTH = 900;

/** Eingang der Anfahrtsstraße: Ostrand der östlichsten Fläche der ersten Reihe, auf Höhe der Mitte. */
export function parkingEntrance(parking: Pick<ParkingLot, 'position' | 'capacity'>): Vec2 {
  const first = parkingBlocks(parking).slice(0, PARKING_BLOCKS_PER_ROW);
  return { x: Math.max(...first.map((b) => b.x1)), z: parking.position.z };
}

/** Linienzug der öffentlichen Anfahrtsstraße vom Eingang nach Osten (leicht geschwungen), vom Eingang weg gezählt. */
export function accessRoadPoints(parking: Pick<ParkingLot, 'position' | 'capacity'>): Vec2[] {
  const entrance = parkingEntrance(parking);
  const points: Vec2[] = [];
  const step = 20;
  for (let d = 0; d <= ACCESS_ROAD_LENGTH; d += step) {
    const sway = Math.sin(d / 140) * 12 * Math.min(1, d / 120);
    points.push({ x: entrance.x + d, z: entrance.z + sway });
  }
  return points;
}

/** Zahl der Gäste, die höchstens gleichzeitig kommen können. */
export function parkingGuestLimit(parking: ParkingLot): number {
  return parking.capacity * GUESTS_PER_CAR;
}

/** Belegte Plätze: ein Auto je GUESTS_PER_CAR Gäste im Gebiet (aufgerundet). */
export function parkedCars(guestCount: number): number {
  return Math.ceil(guestCount / GUESTS_PER_CAR);
}

/** Tagesgäste im Gebiet (alle ohne Hotel): nur sie parken. Ohne Hotelgäste ist es die ganze Gästeliste. */
export function parkingGuestCount(guests: readonly Pick<Guest, 'hotelId'>[]): number {
  let n = 0;
  for (const guest of guests) if (guest.hotelId === undefined) n++;
  return n;
}

/** Ist der Parkplatz voll (keine weiteren Tagesgäste)? Ohne Parkplatz nie. Hotelgäste belegen keinen Platz. */
export function isParkingFull(state: Pick<GameState, 'parking' | 'guests'>): boolean {
  const parking = state.parking;
  return parking !== undefined && parkingGuestCount(state.guests) >= parkingGuestLimit(parking);
}

/** Zufälliger Punkt auf der Parkfläche (u1 wählt den Block und die Spalte, u2 die Reihe); u1 und u2 aus [0, 1). */
export function pointOnParking(parking: ParkingLot, u1: number, u2: number): Vec2 {
  const blocks = parkingBlocks(parking);
  const scaled = Math.min(Math.max(u1, 0), 0.999999) * blocks.length;
  const index = Math.min(blocks.length - 1, Math.floor(scaled));
  const block = blocks[index];
  if (!block) return { x: parking.position.x, z: parking.position.z };
  const local = scaled - index;
  return {
    x: block.x0 + PARKING_BLOCK_WIDTH * (0.05 + 0.9 * local),
    z: block.z0 + PARKING_BLOCK_DEPTH * (0.05 + 0.9 * Math.min(Math.max(u2, 0), 1)),
  };
}

/** Prüfung für den Ausbau des Parkplatzes um eine Stufe. */
/** Mindestabstand (m) der erweiterten Parkfläche zu Stationen, Hütten und Garagen. */
export const PARKING_UPGRADE_CLEARANCE = 30;

export function evaluateParkingUpgrade(state: Pick<GameState, 'parking'> & Partial<Pick<GameState, 'lifts' | 'huts' | 'garages'>>): Quote {
  const parking = state.parking;
  if (!parking) return { ok: false, cost: 0, reason: 'Kein Parkplatz vorhanden' };
  if (parking.capacity >= PARKING_MAX_CAPACITY) return { ok: false, cost: 0, reason: 'Der Parkplatz ist voll ausgebaut' };
  // Die neuen Reihen wachsen vom Berg weg: nicht über Stationen, Hütten und Garagen hinweg.
  // Geprüft werden nur die neuen Blöcke (die Fläche, die schon steht, ist längst bebaut und bewertet).
  const grown = { position: parking.position, capacity: parking.capacity + PARKING_UPGRADE_STEP };
  const fresh = parkingBlocks(grown).slice(parkingBlocks(parking).length);
  const blocked = (point: Vec2): boolean =>
    fresh.some((block) => distanceToRect(block, point) < PARKING_UPGRADE_CLEARANCE);
  if ((state.lifts ?? []).some((lift) => liftStations(lift).some(blocked))) return { ok: false, cost: 0, reason: 'Der Ausbau würde bis an eine Liftstation reichen' };
  if ((state.huts ?? []).some((hut) => blocked(hut.position))) return { ok: false, cost: 0, reason: 'Der Ausbau würde bis an eine Hütte reichen' };
  if ((state.garages ?? []).some((garage) => blocked(garage.position))) return { ok: false, cost: 0, reason: 'Der Ausbau würde bis an eine Garage reichen' };
  return { ok: true, cost: PARKING_UPGRADE_COST };
}

/** Belegung des Parkplatzes aus einer Gästeliste (nur Tagesgäste, Hotelgäste parken nicht); Hilfsfunktion für Anzeigen. */
export function occupancy(parking: ParkingLot, guests: readonly Guest[]): { cars: number; capacity: number } {
  return { cars: parkedCars(parkingGuestCount(guests)), capacity: parking.capacity };
}
