// Abstandsregeln zwischen Gebäuden: eine Tabelle der Mindestabstände und eine gemeinsame Prüfung für
// Hütte, Garage und Hotel (Station und Piste kommen als Gegenüber vor). Reine Funktionen ohne Three.js und DOM.
//
// Die Abstände gelten von beiden Seiten gleich: Hütte→Garage und Garage→Hütte lesen denselben Tabelleneintrag (vorher zwei
// Konstanten, die gleich sein mussten). Reihenfolge der Prüfung und Meldungstexte sind je Gebäudeart unverändert; die
// Werte stehen hier, die alten Namen (`HUT_STATION_CLEARANCE` usw.) bleiben in huts.ts, garage.ts und hotel.ts erhalten.
import { distance, liftStations } from './geometry';
import { distanceToParking } from './parking';
import { closestPointOnPolyline } from './polyline';
import type { Garage, Hotel, Hut, Lift, ParkingLot, Piste, Vec2 } from './state';

/** Gebäudearten, die sich gegenseitig auf Abstand halten (`station` = Lift-Station, auch Mittelstation). */
export type BuildingKind = 'station' | 'hut' | 'garage' | 'hotel';

/** Arten, die über `buildingConflict` gesetzt werden. */
export type PlacedKind = 'hut' | 'garage' | 'hotel';

/**
 * Mindestabstand der Mittelpunkte (m) je Paar; Schlüssel `a|b` mit a ≤ b (alphabetisch), symmetrisch. Hotel gegen Hotel steht
 * nicht darin: Hotels prüfen ihre Grundrisse als gedrehte Rechtecke (`hotelsTooClose` in hotel.ts), Station gegen Station
 * regelt `LIFT_STATION_MIN_DISTANCE` in resort/lift-rules.ts.
 */
export const BUILDING_CLEARANCE = {
  /** Garage und Hotel (Gebäude gegen Gebäude). */
  'garage|hotel': 35,
  /** Garage (22 × 9 m) und Hütte (10 bis 18 m breit): halbe Längen 11 + 9 plus rund 8 m Lücke (Maßstab, Welle C1: Werte alle auf echte Gebäudemaße, vorher für die 2,2-fach vergrößerten Gebäude). */
  'garage|hut': 30,
  'garage|station': 30,
  /** Zwischen zwei Garagen. */
  'garage|garage': 36,
  'hotel|hut': 30,
  'hotel|station': 32,
  /** Zwischen zwei Hütten. */
  'hut|hut': 28,
  'hut|station': 28,
} as const;

/** Mindestabstand zur Parkfläche (m) je Gebäudeart (Station: nur nicht auf der Fläche, siehe `stationBuildingConflict` in resort/lift-rules.ts). */
export const PARKING_CLEARANCE = { hut: 11, garage: 20, hotel: 16 } as const;

/** Abstand zum Pistenrand (m) über die halbe Pistenbreite hinaus: nicht auf der Piste (gleiche Werte gelten umgekehrt für den Pistenbau). */
export const PISTE_MARGIN = { hut: 10, garage: 15, hotel: 19 } as const;

/** Mindestabstand zweier Gebäudearten (symmetrisch); `undefined`, wenn das Paar nicht in der Tabelle steht. */
export function buildingClearance(a: BuildingKind, b: BuildingKind): number | undefined {
  const key = a <= b ? `${a}|${b}` : `${b}|${a}`;
  return (BUILDING_CLEARANCE as Readonly<Record<string, number>>)[key];
}

/** Bestehende Bauten, gegen die geprüft wird. Fehlende Listen zählen als leer (ältere Aufrufer). */
export interface PlacementWorld {
  readonly lifts: readonly Lift[];
  readonly pistes: readonly Pick<Piste, 'points' | 'width'>[];
  readonly huts?: readonly Pick<Hut, 'position'>[] | undefined;
  readonly garages?: readonly Pick<Garage, 'position'>[] | undefined;
  readonly hotels?: readonly Pick<Hotel, 'position' | 'rotation'>[] | undefined;
  readonly parking?: Pick<ParkingLot, 'position' | 'capacity'> | undefined;
}

export interface PlacementOptions {
  /** Nur für `hotel`: Grundriss-Prüfung gegen ein bestehendes Hotel (Rechtecke mit Drehung statt Mittelpunktabstand). */
  readonly hotelTooClose?: (hotel: Pick<Hotel, 'position' | 'rotation'>) => boolean;
}

type Target = 'piste' | 'station' | 'hut' | 'garage' | 'hotel' | 'parking';

/** Reihenfolge der Prüfung je Art; sie bestimmt, welcher Grund bei mehreren Treffern gemeldet wird (unverändert zu vorher). */
const CHECK_ORDER: Readonly<Record<PlacedKind, readonly Target[]>> = {
  hut: ['piste', 'station', 'garage', 'hotel', 'parking', 'hut'],
  garage: ['piste', 'station', 'hut', 'hotel', 'parking', 'garage'],
  hotel: ['parking', 'hotel', 'station', 'hut', 'garage', 'piste'],
};

/** Meldungstext für das Gegenüber `target` (gleichartig: „… anderen …“). */
function conflictReason(kind: PlacedKind, target: Target): string {
  const other = kind === target ? 'anderen ' : '';
  switch (target) {
    case 'piste':
      return 'Nicht auf einer Piste';
    case 'station':
      return 'Zu nah an einer Station';
    case 'hut':
      return `Zu nah an einer ${other}Hütte`;
    case 'garage':
      return `Zu nah an einer ${other}Garage`;
    case 'hotel':
      return `Zu nah an einem ${other}Hotel`;
    case 'parking':
      return kind === 'garage' ? 'Zu nah am Parkplatz' : 'Nicht auf dem Parkplatz';
  }
}

/**
 * Grund, warum ein Gebäude der Art `kind` an `position` zu nah an Piste, Station, Hütte, Garage, Hotel oder Parkplatz steht;
 * sonst `null`. Geländeprüfung, Landbesitz und die Sonderregeln der Art prüft der Aufrufer.
 */
export function buildingConflict(kind: PlacedKind, position: Vec2, world: PlacementWorld, options: PlacementOptions = {}): string | null {
  for (const target of CHECK_ORDER[kind]) {
    if (conflictsWith(kind, target, position, world, options)) return conflictReason(kind, target);
  }
  return null;
}

function conflictsWith(kind: PlacedKind, target: Target, position: Vec2, world: PlacementWorld, options: PlacementOptions): boolean {
  switch (target) {
    case 'piste':
      return world.pistes.some((piste) => {
        const hit = closestPointOnPolyline(piste.points, position);
        return hit !== null && hit.distance < piste.width / 2 + PISTE_MARGIN[kind];
      });
    case 'station': {
      const clearance = buildingClearance(kind, 'station') ?? 0;
      return world.lifts.some((lift) => liftStations(lift).some((station) => distance(station, position) < clearance));
    }
    case 'parking':
      return world.parking !== undefined && distanceToParking(world.parking, position) < PARKING_CLEARANCE[kind];
    case 'hotel':
      if (kind === 'hotel') return (world.hotels ?? []).some((hotel) => options.hotelTooClose?.(hotel) ?? false);
      return nearAny(world.hotels, position, buildingClearance(kind, 'hotel') ?? 0);
    case 'hut':
      return nearAny(world.huts, position, buildingClearance(kind, 'hut') ?? 0);
    case 'garage':
      return nearAny(world.garages, position, buildingClearance(kind, 'garage') ?? 0);
  }
}

function nearAny(buildings: readonly Pick<Hut, 'position'>[] | undefined, position: Vec2, clearance: number): boolean {
  return (buildings ?? []).some((building) => distance(building.position, position) < clearance);
}
