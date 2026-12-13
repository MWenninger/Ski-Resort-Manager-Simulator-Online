// Skidorf mit Hotels: Werte, Dorfzone, Start-Hotels und Betten. Reine Funktionen des Zustands (kein Three.js, kein DOM).
//
// Rund 30 % der Gäste übernachten (LODGING_SHARE). Sie brauchen ein freies Bett, erscheinen am Hotel, gehen zu Fuß zur
// Talstation und reisen am Ende ihres Aufenthalts über das Hotel wieder ab. Ein Bett ist belegt, solange sein Gast im
// Gebiet ist (wie ein Parkplatz). Fehlen Betten, kommen diese Gäste nicht (Bremse „Betten“ in src/economy/demand.ts); die
// übrigen sind Tagesgäste über den Parkplatz. Einnahme: HOTEL_NIGHT_PRICE je belegtem Bett bei Betriebsschluss.
import type { Quote } from './commands';
import { BUILDING_CLEARANCE, PARKING_CLEARANCE, PISTE_MARGIN, buildingConflict } from './building-rules';
import { LAND_NOT_OWNED, ownsPoint, type LandState } from './land';
import { PARKING_BLOCK_WIDTH, PARKING_BLOCKS_PER_ROW } from './parking';
import { nextName } from './names';
import type { GameState, Guest, Hotel, Id, Vec2 } from './state';
import type { Terrain } from './terrain';

/** Anteil der Gäste, die übernachten wollen. */
export const LODGING_SHARE = 0.3;
/** Betten eines neuen Hotels; ein Ausbau bringt HOTEL_BED_STEP Betten, höchstens HOTEL_MAX_UPGRADES Stufen (150 → 225 → 300 Betten). */
export const HOTEL_START_BEDS = 150;
export const HOTEL_BED_STEP = 75;
export const HOTEL_MAX_UPGRADES = 2;
export const HOTEL_MAX_BEDS = HOTEL_START_BEDS + HOTEL_MAX_UPGRADES * HOTEL_BED_STEP;
/** So viele Hotels stehen beim Spielstart im Dorf (je 150 Betten, gratis wie der Parkplatz). */
export const HOTEL_START_COUNT = 3;
/**
 * Preise (Euro). Orientierung (für 150 Betten, den Startstand): 150 Betten bringen bei Vollbelegung
 * 12.000 € je Skitag. Bau (120.000 €) und Ausbau (60.000 € je 75 Betten) kosten rund 800 bis 1.000 € je Bett, der Betrieb
 * 60 € je Hotel und 0,50 € je Bett und Stunde (nur im Skitag, 8 Stunden), also 1.080 € je Tag; netto bleiben bei einem
 * 150-Betten-Hotel rund 10.900 €/Tag bei voller, 8.500 €/Tag bei 80 % und 6.100 €/Tag bei 60 % Belegung: Amortisation in
 * ca. 11, 14 bzw. 20 Tagen. Ein Ausbau um 75 Betten (60.000 €) bringt bei Vollbelegung netto 5.700 €/Tag (ca. 11 Tage).
 * Betten für den Höchstandrang (2.400 Gäste/Std., 30 % Hotelgäste, im Mittel 2,5 Std. Aufenthalt = `AVERAGE_STAY_HOURS`):
 * rund 1.800 Betten, also 6 Hotels mit 300 oder 12 mit 150 Betten; die drei Start-Hotels (450 Betten) tragen 180 Hotelgäste je Std.
 */
export const HOTEL_BUILD_COST = 120_000;
export const HOTEL_UPGRADE_COST = 60_000;
export const HOTEL_NIGHT_PRICE = 80;
export const HOTEL_OPERATING_COST_BASE_PER_HOUR = 60;
export const HOTEL_OPERATING_COST_PER_BED_PER_HOUR = 0.5;
/** Anteil des Bau- und Ausbauwerts, der beim Abriss erstattet wird (wie bei Hütte und Garage). */
export const HOTEL_REFUND_RATE = 0.25;

/**
 * Grundriss eines Hotels in echten Metern (Breite × Tiefe, Maßstab Welle C1: vorher 36 × 20 m mit Vergrößerungsfaktor). Das
 * Modell (src/resort/hotel-render.ts) baut genau diese Maße; Stockwerk 3,0 m, Satteldach 2,2 m Anstieg über der Traufe.
 */
export const HOTEL_WIDTH = 30;
export const HOTEL_DEPTH = 13;
/** Höhe eines Stockwerks (m) und Anstieg des Satteldachs über der Traufe (m). */
export const HOTEL_FLOOR_HEIGHT = 3.0;
export const HOTEL_ROOF_RISE = 2.2;
/**
 * Lücke zwischen den Grundrissen zweier Hotels (m, Rechteck gegen Rechteck mit Drehung, siehe `hotelsTooClose`): Die Gebäude
 * dürfen knapp nebeneinander stehen (mit dem überstehenden Dach bleiben rund 5 m).
 */
export const HOTEL_GAP = 8;
/** Mindestabstand des Hotelmittelpunkts zu Stationen, Hütten, Garagen und zum Parkplatz (m). */
export const HOTEL_STATION_CLEARANCE = BUILDING_CLEARANCE['hotel|station'];
export const HOTEL_BUILDING_CLEARANCE = BUILDING_CLEARANCE['hotel|hut'];
export const HOTEL_PARKING_CLEARANCE = PARKING_CLEARANCE.hotel;
/** Abstand des Hotelmittelpunkts zur Pistenmittellinie über die halbe Pistenbreite hinaus (m). */
export const HOTEL_PISTE_MARGIN = PISTE_MARGIN.hotel;
/** Größtes Gefälle am Standort (0.25 = 25 %). */
export const HOTEL_MAX_SLOPE = 0.25;

/**
 * Dorfzone: 600 × 300 m im Tal, westlich neben dem Parkplatz (die Anfahrtsstraße läuft nach Osten, der Parkplatz wächst
 * nach +z). Nur dort lassen sich Hotels bauen. Die Lage folgt allein aus der Position des Parkplatzes (ändert sich nie).
 */
export const VILLAGE_WIDTH = 600;
export const VILLAGE_DEPTH = 300;
/** Abstand der Dorfzone zur Parkfläche (m). */
export const VILLAGE_GAP = 30;
/** Ein Hotel steht mit seinem Mittelpunkt mindestens so weit (m) innerhalb des Zonenrands. */
export const VILLAGE_MARGIN = 15;

export interface VillageZone {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

/** Dorfzone zu einer Parkplatzposition. */
export function villageZone(parkingPosition: Vec2): VillageZone {
  // Die Parkfläche reicht in der ersten Reihe bis 1,5 Blockbreiten links der Mitte.
  const parkingWest = parkingPosition.x - (PARKING_BLOCKS_PER_ROW / 2) * PARKING_BLOCK_WIDTH;
  const x1 = parkingWest - VILLAGE_GAP;
  return { x0: x1 - VILLAGE_WIDTH, x1, z0: parkingPosition.z - VILLAGE_DEPTH / 2, z1: parkingPosition.z + VILLAGE_DEPTH / 2 };
}

/** Liegt der Punkt in der Dorfzone (mit `margin` Meter Abstand zum Rand nach innen)? */
export function isInVillage(zone: VillageZone, point: Vec2, margin = 0): boolean {
  return point.x >= zone.x0 + margin && point.x <= zone.x1 - margin && point.z >= zone.z0 + margin && point.z <= zone.z1 - margin;
}

/** Stufe eines Hotels: 0 = Start (150 Betten), bis HOTEL_MAX_UPGRADES. */
export function hotelStage(hotel: Pick<Hotel, 'beds'>): number {
  return Math.max(0, Math.min(HOTEL_MAX_UPGRADES, Math.round((hotel.beds - HOTEL_START_BEDS) / HOTEL_BED_STEP)));
}

/** Stockwerke eines Hotels: drei beim Start, je Ausbaustufe eines mehr (3, 4, 5). */
export function hotelFloors(hotel: Pick<Hotel, 'beds'>): number {
  return 3 + hotelStage(hotel);
}

/**
 * Stehen zwei Hotels zu dicht? Gebäude als gedrehte Rechtecke (`HOTEL_WIDTH` × `HOTEL_DEPTH`), Trennachsen-Test auf den vier
 * Kantenrichtungen; die Rechtecke bekommen zusammen `HOTEL_GAP` Meter Lücke. Gedreht wie die Darstellung (lokal +x ist
 * (cos r, −sin r), lokal +z ist (sin r, cos r)).
 */
export function hotelsTooClose(a: Pick<Hotel, 'position' | 'rotation'>, b: Pick<Hotel, 'position' | 'rotation'>): boolean {
  const axes = (r: number): Vec2[] => [{ x: Math.cos(r), z: -Math.sin(r) }, { x: Math.sin(r), z: Math.cos(r) }];
  const ra = a.rotation ?? 0;
  const rb = b.rotation ?? 0;
  const halfA = [HOTEL_WIDTH / 2, HOTEL_DEPTH / 2];
  const halfB = [HOTEL_WIDTH / 2, HOTEL_DEPTH / 2];
  const axesA = axes(ra);
  const axesB = axes(rb);
  const dx = b.position.x - a.position.x;
  const dz = b.position.z - a.position.z;
  const reach = (hotelAxes: Vec2[], half: number[], axis: Vec2): number => {
    let sum = 0;
    hotelAxes.forEach((own, i) => {
      sum += (half[i] ?? 0) * Math.abs(own.x * axis.x + own.z * axis.z);
    });
    return sum;
  };
  for (const axis of [...axesA, ...axesB]) {
    const centers = Math.abs(dx * axis.x + dz * axis.z);
    if (centers >= reach(axesA, halfA, axis) + reach(axesB, halfB, axis) + HOTEL_GAP) return false;
  }
  return true;
}

/** Alle Betten der Hotels. */
export function totalBeds(hotels: readonly Pick<Hotel, 'beds'>[]): number {
  let sum = 0;
  for (const hotel of hotels) sum += hotel.beds;
  return sum;
}

/** Betriebskosten aller Hotels je Spielstunde (Euro, vor dem Schwierigkeitsfaktor). */
export function hotelOperatingCostPerHour(hotels: readonly Pick<Hotel, 'beds'>[]): number {
  return hotels.length * HOTEL_OPERATING_COST_BASE_PER_HOUR + totalBeds(hotels) * HOTEL_OPERATING_COST_PER_BED_PER_HOUR;
}

/** Wert der Anlage: Bau plus bezahlte Ausbaustufen (die Start-Hotels waren gratis, ihr Ausbau nicht). */
export function hotelValue(hotel: Pick<Hotel, 'beds' | 'starter'>): number {
  return (hotel.starter ? 0 : HOTEL_BUILD_COST) + hotelStage(hotel) * HOTEL_UPGRADE_COST;
}

/** Erstattung beim Abriss (Euro, ≥ 0). */
export function hotelRefund(hotel: Pick<Hotel, 'beds' | 'starter'>): number {
  return Math.round(hotelValue(hotel) * HOTEL_REFUND_RATE);
}

/** Begründung, wenn der Spieler ein Start-Hotel abreißen will. */
export const HOTEL_DEMOLISH_REASON = 'Die Start-Hotels lassen sich nicht abreißen, nur ausbauen.';

/** Gäste im Gebiet, die in einem Hotel wohnen. */
export function lodgedGuestCount(guests: readonly Pick<Guest, 'hotelId'>[]): number {
  let n = 0;
  for (const guest of guests) if (guest.hotelId !== undefined) n++;
  return n;
}

/** Belegte Betten je Hotel (nur Hotels mit mindestens einem Gast). */
export function bedsInUse(guests: readonly Pick<Guest, 'hotelId'>[]): Map<Id, number> {
  const used = new Map<Id, number>();
  for (const guest of guests) {
    if (guest.hotelId !== undefined) used.set(guest.hotelId, (used.get(guest.hotelId) ?? 0) + 1);
  }
  return used;
}

/** Belegte Betten insgesamt, aber höchstens die vorhandenen (Gäste abgerissener Hotels zählen nicht). */
export function occupiedBeds(hotels: readonly Pick<Hotel, 'id' | 'beds'>[], guests: readonly Pick<Guest, 'hotelId'>[]): number {
  const used = bedsInUse(guests);
  let sum = 0;
  for (const hotel of hotels) sum += Math.min(hotel.beds, used.get(hotel.id) ?? 0);
  return sum;
}

/** Ist kein Bett mehr frei? Ohne Hotels nie (es gibt dann keine Hotelgäste, siehe `LODGING_SHARE`). */
export function areBedsFull(state: Pick<GameState, 'hotels' | 'guests'>): boolean {
  const hotels = state.hotels;
  if (hotels.length === 0) return false;
  return occupiedBeds(hotels, state.guests) >= totalBeds(hotels);
}

/** Das Hotel mit den meisten freien Betten (bei Gleichstand das erste); null, wenn alle voll sind. */
export function hotelWithFreeBed(hotels: readonly Hotel[], used: ReadonlyMap<Id, number>): Hotel | null {
  let best: Hotel | null = null;
  let bestFree = 0;
  for (const hotel of hotels) {
    const free = hotel.beds - (used.get(hotel.id) ?? 0);
    if (free > bestFree) {
      best = hotel;
      bestFree = free;
    }
  }
  return best;
}

/** Abstand (m) des Eingangs vor der Hotelfront (Vorplatz; Tür liegt `HOTEL_DEPTH / 2 + HOTEL_DOOR_OFFSET` = 11,5 m vor der Mitte). */
export const HOTEL_DOOR_OFFSET = 5;

/** Eingang des Hotels: vor der Front (+z, gedreht wie das Hotel) auf der Straßenseite. Hier erscheinen und gehen die Hotelgäste. */
export function hotelDoor(hotel: Pick<Hotel, 'position' | 'rotation'>): Vec2 {
  const rotation = hotel.rotation ?? 0;
  const front = HOTEL_DEPTH / 2 + HOTEL_DOOR_OFFSET;
  return { x: hotel.position.x + Math.sin(rotation) * front, z: hotel.position.z + Math.cos(rotation) * front };
}

/** Welt der Hotelprüfung: `land` ist Pflicht (Landbesitz prüft die Funktion selbst), `garages` und `parking` dürfen fehlen. */
type HotelWorld = Pick<GameState, 'lifts' | 'pistes' | 'huts' | 'hotels' | 'garages' | 'parking'> & { land: LandState };

/** Prüft und bepreist ein neues Hotel an `position` (nur in der Dorfzone, siehe `villageZone`). */
export function evaluateHotel(terrain: Terrain, world: HotelWorld, position: Vec2, rotation = 0): Quote {
  const fail = (reason: string): Quote => ({ ok: false, cost: 0, reason });
  if (!Number.isFinite(position.x) || !Number.isFinite(position.z) || !terrain.contains(position.x, position.z)) return fail('Außerhalb der Karte');
  if (!ownsPoint(world.land, position.x, position.z)) return fail(LAND_NOT_OWNED);
  const parking = world.parking;
  if (!parking) return fail('Ohne Parkplatz gibt es kein Skidorf');
  if (!isInVillage(villageZone(parking.position), position, VILLAGE_MARGIN)) return fail('Hotels stehen nur in der markierten Dorfzone neben dem Parkplatz');
  if (!terrain.isBuildable(position.x, position.z)) return fail('Hier kann nicht gebaut werden');
  if (terrain.slopeAt(position.x, position.z) > HOTEL_MAX_SLOPE) return fail('Zu steil für ein Hotel');
  const conflict = buildingConflict('hotel', position, world, { hotelTooClose: (hotel) => hotelsTooClose(hotel, { position, rotation }) });
  if (conflict) return fail(conflict);
  return { ok: true, cost: HOTEL_BUILD_COST };
}

/** Prüfung für den Ausbau eines Hotels um eine Stufe (+HOTEL_BED_STEP Betten). */
export function evaluateHotelUpgrade(state: Pick<GameState, 'hotels'>, hotelId: Id): Quote {
  const hotel = state.hotels.find((h) => h.id === hotelId);
  if (!hotel) return { ok: false, cost: 0, reason: 'Hotel nicht gefunden' };
  if (hotelStage(hotel) >= HOTEL_MAX_UPGRADES || hotel.beds >= HOTEL_MAX_BEDS) return { ok: false, cost: 0, reason: 'Das Hotel ist voll ausgebaut' };
  return { ok: true, cost: HOTEL_UPGRADE_COST };
}

/** Plätze der drei Start-Hotels: nahe am Parkplatz (am Ostrand der Zone), damit sie im baumfreien Bereich um den Ankunftsort stehen. */
export function starterHotelSpots(zone: VillageZone): Vec2[] {
  const midZ = (zone.z0 + zone.z1) / 2;
  const east = zone.x1 - 60;
  return [
    { x: east, z: midZ - 60 },
    { x: east, z: midZ + 60 },
    { x: east - 85, z: midZ },
  ];
}

/**
 * Legt die Start-Hotels in der Dorfzone an, wenn der Spielstand keine hat (neues Spiel; wie `ensureParking`). Ohne
 * Parkplatz gibt es kein Dorf und keine Hotels. Der Platz wird bei Bedarf in z verschoben, bis er baubar und flach ist.
 */
export function ensureHotels(
  state: Pick<GameState, 'hotels' | 'parking' | 'nextId' | 'nameCounters' | 'time'>,
  terrain: Terrain,
): void {
  if (state.hotels.length > 0 || !state.parking) return;
  const zone = villageZone(state.parking.position);
  const spots = starterHotelSpots(zone);
  for (const spot of spots.slice(0, HOTEL_START_COUNT)) {
    let best = spot;
    let bestSlope = Infinity;
    for (const dz of [0, 15, -15, 30, -30, 45, -45]) {
      const candidate = { x: spot.x, z: spot.z + dz };
      if (!terrain.isBuildable(candidate.x, candidate.z) || !isInVillage(zone, candidate, VILLAGE_MARGIN)) continue;
      const slope = terrain.slopeAt(candidate.x, candidate.z);
      if (slope < bestSlope) {
        bestSlope = slope;
        best = candidate;
        if (slope <= HOTEL_MAX_SLOPE / 2) break;
      }
    }
    state.hotels.push({
      id: `hotel-${state.nextId++}`,
      name: nextName(state, 'Hotel'),
      position: { x: best.x, z: best.z },
      beds: HOTEL_START_BEDS,
      builtAt: state.time,
      starter: true,
    });
  }
}
