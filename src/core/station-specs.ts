// Maße der Liftstationen je Lifttyp, reine Zahlen ohne Three.js: die Darstellung
// (src/resort/lift-render.ts, lift-stations.ts) baut danach die Station, die Tests prüfen hier die Zusammenhänge
// zwischen Seilhöhe, Deck (Plattform, auf der Gäste stehen bzw. sitzen) und Dach.
//
// Inzwischen (Maßstab: ein Mensch ist 1,8 m) haben Seil, Deck und Halle echte Maße. Inzwischen
// (Station am Boden) liegt das Deck nur `STATION_DECK_RISE` (0,35 m) über dem ebenen Gelände; Seil in der Station
// 2,85 m (Sessel: Sitzpunkt 0,85 m) bzw. 3,65 m (Gondel: Kabinenboden auf dem Deck), es steigt erst hinter der Halle auf die
// normale Seilhöhe (geometry.ts). Die Halle ist so hoch, dass die stehenden Figuren (1,8 m) unter Sturz und Dach Platz haben und
// das Seil mit Scheibe und Aufhängung unter der Wandoberkante bleibt (vorher Deck 2,0/2,7 m, Wand 5,5/7,5 m).
import { DRAG_ROPE_HEIGHT, LIFT_LINE_SPECS, STATION_LENGTH } from './geometry';
import { CHAIR_DECK_DROP } from './station-height';
import type { LiftType } from './state';

export { CHAIR_DECK_DROP } from './station-height';

/** Gäste je Fahrzeug (bestimmt den Abstand der Fahrzeuge und die Gruppe an der Einstiegslinie). */
export const SEATS_PER_CARRIER: Readonly<Record<LiftType, number>> = {
  drag: 2,
  chair4: 4,
  chair6: 6,
  chair8: 8,
  gondola: 8,
};
/** Platz des Fahrmodus-Spielers im Fahrzeug: der äußerste rechte (Gäste-Darstellung und Fahrerfigur lesen dieselbe Regel). */
export function playerSeatIndex(type: LiftType): number {
  return SEATS_PER_CARRIER[type] - 1;
}
/**
 * Seitlicher Abstand der Plätze in einem Sessel bzw. am Bügel (m): ein Platz eines echten Sessels (4er rund 2,3 m breit; seit
 * Paket B1, vorher 1,25 für 2,5-fach große Figuren); bestimmt die Sesselbreite in lift-vehicles.ts.
 */
export const SEAT_WIDTH = 0.58;

/**
 * Seitlicher Versatz der beiden Seilstränge von der Liftmitte (m). Rechtsverkehr: Bergfahrt rechts, Talfahrt links
 * (jeweils in Fahrtrichtung). Die Fahrzeuge hängen direkt unter ihrem Strang; der Versatz ist größer als die halbe
 * Fahrzeugbreite plus Abstand, damit sich entgegenkommende Fahrzeuge nicht durchdringen: 2 · Versatz ≥ Fahrzeugbreite + 0,8 m
 * (Sessel `SEATS_PER_CARRIER` · `SEAT_WIDTH`, Kabine `GONDOLA_CABIN_WIDTH`, Bügel 1,1 m). Inzwischen echte Spurweiten
 * (4,0 bis 5,6 m; vorher 1,9/3,4/4,8/6,2/4,4).
 */
export const CABLE_OFFSET: Readonly<Record<LiftType, number>> = {
  drag: 1,
  chair4: 2,
  chair6: 2.4,
  chair8: 2.8,
  gondola: 2.3,
};

export interface StationSpec {
  /** Breite quer zur Fahrtrichtung (m). */
  readonly width: number;
  /** Länge in Fahrtrichtung (m), = `STATION_LENGTH` aus geometry.ts (waagerechte Stationsstrecke der Fahrlinie). */
  readonly length: number;
  /** Höhe der Wandoberkante (Halle) über dem Gelände in Stationsmitte (m). */
  readonly wall: number;
  /** Höhe des Dachgewölbes über den Wänden (m). */
  readonly roof: number;
  /**
   * Höhe des Decks über dem Gelände (m): Plattform, auf der die Gäste stehen und einsteigen; = Seilhöhe in der Station − Sitz-
   * bzw. Kabinenbodenabstand (Sessel zusätzlich `CHAIR_DECK_DROP`) = `STATION_DECK_RISE`. Schlepplift: 0 (die Gäste
   * starten auf dem Boden, das Häuschen steht daneben).
   */
  readonly deck: number;
  /** Höhe des Seils (der Umlenkscheibe) in Stationsmitte über dem Gelände (m): Fahrlinie bzw. beim Schlepplift das Förderseil. */
  readonly cableHeight: number;
  /**
   * Seitlicher Versatz des Gebäudes von der Fahrlinie (m) zum Talfahrt-Strang hin (nur Schlepplift: das Häuschen steht
   * neben dem Strang, das Seil läuft nicht über das Dach). Sonst 0.
   */
  readonly houseOffset: number;
  /**
   * Kleine Bauart (nur Schlepplift): Häuschen mit Stahlportal statt Halle mit Dach, Rippen und Treppe. Die Darstellung
   * (src/resort/station-render.ts) liest dieses Feld, nicht mehr die Wandhöhe: eine Maßänderung kippt die Bauart nicht.
   */
  readonly compact: boolean;
}

/** Die Scheibe sitzt so weit über der Seilhöhe (m): das Seil läuft auf dem Rand der Scheibe. */
export const WHEEL_RISE = 0.15;
/** Mindesthöhe des Sockels, auf dem das Häuschen steht (m), wenn das Deck 0 ist (Schlepplift). */
export const MIN_PLINTH = 0.3;
/** Schlepplift: halbe Spannweite des Stahlportals über der Umlenkscheibe (m, zwischen den Pfosten, quer zur Fahrtrichtung). */
export const DRAG_PORTAL_HALF_SPAN = 1.5;
/** Schlepplift: Abstand zwischen Pfosten und Innenwand des Häuschens (m). */
export const DRAG_PORTAL_GAP = 0.4;
/** Schlepplift: Breite des Häuschens (m). */
const DRAG_HOUSE_WIDTH = 2.8;

/**
 * Höhe des Decks einer Seilbahn: Seilhöhe in der Station minus Abstand des Gastes (Sitzpunkt bzw. Kabinenboden) zur Fahrlinie;
 * bei den Sesselliften zusätzlich `CHAIR_DECK_DROP` tiefer (der Sitz schwebt in Kniehöhe über dem Deck). Ergibt inzwischen
 * `STATION_DECK_RISE` (Wächter in station-layout.test.ts).
 */
function deckOf(type: LiftType): number {
  const spec = LIFT_LINE_SPECS[type];
  const drop = type === 'chair4' || type === 'chair6' || type === 'chair8' ? CHAIR_DECK_DROP : 0;
  return spec.stationHeight - spec.riderOffset - drop;
}

/** Luft (m) zwischen Seil und Wandoberkante: Scheibe, Nabe und Träger (Sessel), dazu das Gehänge der Kabinen (Gondel). */
const CABLE_WALL_GAP: Readonly<Record<LiftType, number>> = { drag: 0, chair4: 1.15, chair6: 1.15, chair8: 1.15, gondola: 1.55 };

/**
 * Wandhöhe der Halle: das Größere aus Deck + Kopffreiheit (lichte Höhe unter dem Sturz 0,9 · (Wand − Deck) ≥
 * `HALL_HEADROOM`) und Seilhöhe in der Station + `CABLE_WALL_GAP`, auf 5 cm aufgerundet (Sessel 4,0 m, Gondel 5,2 m).
 */
function wallOf(type: LiftType): number {
  const deck = deckOf(type);
  const byHead = deck + HALL_HEADROOM / (1 - LINTEL_SHARE);
  const byCable = LIFT_LINE_SPECS[type].stationHeight + CABLE_WALL_GAP[type];
  return Math.ceil(Math.max(byHead, byCable) * 20 - 1e-9) / 20;
}

/**
 * Maßstab der Gäste-Figuren (src/skiers/figures-render.ts): Entwurfshöhe 2,3 Einheiten × 0,78 = 1,79 m (Plan Maßstab, ein
 * Mensch ist 1,8 m). `FIGURE_SCALE` bestimmt nur die Figurengröße; die Sitzkette (`SEAT_CUSHION_HEIGHT`, `CHAIR_DECK_DROP`,
 * `HALL_HEADROOM`, Wand, Deck) hat inzwischen eigene echte Maße, die Tests prüfen die Zusammenhänge.
 */
export const FIGURE_SCALE = 0.78;
/** Gezeichnete Höhe einer stehenden Figur (m): 2,3 (src/skiers/figure.ts, Mütze) × `FIGURE_SCALE`. */
export const STANDING_FIGURE_HEIGHT = 2.3 * FIGURE_SCALE;
/**
 * Höhe der Sitzfläche (Polster) über dem Sitzpunkt der Fahrlinie (m, `riderPoint`): Der Sessel (src/resort/lift-vehicles.ts)
 * hat sein Polster hier, die sitzende Figur (src/skiers/figure.ts) setzt das Gesäß hierauf. Inzwischen 0,18 m (= Hüfthöhe
 * der sitzenden Figur 0,22 Entwurfseinheiten × `FIGURE_SCALE`; vorher 0,55).
 */
export const SEAT_CUSHION_HEIGHT = 0.18;
/** Kopffreiheit (m) über dem Deck, die die Halle unter dem Sturz mindestens bietet (stehende Figur 1,8 m plus Luft; inzwischen, vorher 6,2). */
export const HALL_HEADROOM = 2.6;
/** Anteil der Hallenhöhe über dem Deck, den der Sturz (dunkles Band unter dem Dachrand) einnimmt (lift-stations.ts). */
export const LINTEL_SHARE = 0.1;

/**
 * Stationsmaße je Typ (inzwischen echte Maße, inzwischen Station am Boden). Seilhöhe und Deck folgen aus `LIFT_LINE_SPECS`
 * (`stationHeight`; 4er, 6er, 8er: Seil 2,85 m, Deck 0,35 m = Sitzpunkt 0,85 m − `CHAIR_DECK_DROP`; Gondel: Seil 3,65 m, Deck
 * 0,35 m = Kabinenboden). Die Wandhöhe (`wallOf`) ist das Größere aus (a) Deck + Kopffreiheit: lichte Höhe unter dem Sturz
 * 0,9 · (Wand − Deck) ≥ `HALL_HEADROOM` (2,6 m), also Wand ≥ Deck + 2,9 m (3,25 m), und (b) Seil + Luft für Scheibe und
 * Aufhängung (Sessel 2,85 m + 1,15 m = 4,0 m, Gondel 3,65 m + 1,55 m = 5,2 m).
 * Die Breite fasst beide Stränge samt Fahrzeug und Rand: Breite ≥ 2 · (`CABLE_OFFSET` + halbe Fahrzeugbreite) + 0,6 m (4er
 * 6,9 m, 6er 8,9 m, 8er 10,8 m, Gondel 7,2 m). Schlepplift (Häuschen und Portal) bleibt bis Paket B2 wie bisher.
 */
export const STATION_SPECS: Readonly<Record<LiftType, StationSpec>> = {
  drag: {
    width: DRAG_HOUSE_WIDTH,
    length: STATION_LENGTH.drag,
    wall: 2.8,
    roof: 0.4,
    deck: 0,
    cableHeight: DRAG_ROPE_HEIGHT,
    houseOffset: DRAG_PORTAL_HALF_SPAN + DRAG_PORTAL_GAP + DRAG_HOUSE_WIDTH / 2,
    compact: true,
  },
  chair4: { width: 7, length: STATION_LENGTH.chair4, wall: wallOf('chair4'), roof: 1.5, deck: deckOf('chair4'), cableHeight: LIFT_LINE_SPECS.chair4.stationHeight, houseOffset: 0, compact: false },
  chair6: { width: 9, length: STATION_LENGTH.chair6, wall: wallOf('chair6'), roof: 1.6, deck: deckOf('chair6'), cableHeight: LIFT_LINE_SPECS.chair6.stationHeight, houseOffset: 0, compact: false },
  chair8: { width: 11, length: STATION_LENGTH.chair8, wall: wallOf('chair8'), roof: 1.8, deck: deckOf('chair8'), cableHeight: LIFT_LINE_SPECS.chair8.stationHeight, houseOffset: 0, compact: false },
  gondola: { width: 9, length: STATION_LENGTH.gondola, wall: wallOf('gondola'), roof: 1.6, deck: deckOf('gondola'), cableHeight: LIFT_LINE_SPECS.gondola.stationHeight, houseOffset: 0, compact: false },
};

/** Lichte Höhe der Halle über dem Deck bzw. Sockel bis zur Unterkante des Sturzes (m). */
export function hallClearHeight(type: LiftType): number {
  const spec = STATION_SPECS[type];
  return (spec.wall - Math.max(spec.deck, MIN_PLINTH)) * (1 - LINTEL_SHARE);
}

/** Umlenkscheibe: Höhe (absolut) bei Seilhöhe `cableY` und Radius = seitlicher Versatz der Seilstränge `cableOffset`. */
export function stationWheel(cableY: number, cableOffset: number): { readonly y: number; readonly radius: number } {
  return { y: cableY + WHEEL_RISE, radius: cableOffset };
}

/** Abstand zwischen Seil und Wandoberkante der Station (m, in Stationsmitte); beim Schlepplift ohne Bedeutung. */
export function cableGap(type: LiftType): number {
  const spec = STATION_SPECS[type];
  return spec.wall - spec.cableHeight;
}

/** Die Einstiegslinie liegt so weit (m) hinter dem Ende der Wendekurve (`LOAD_ALONG` = `CABLE_OFFSET` + dieser Wert; inzwischen, vorher 1). */
export const LOAD_LEAD = 0.6;

/**
 * Einstiegslinie: Die Fahrzeuge werden bei `along = +LOAD_ALONG` (m bergauf von der Stationsmitte, in Fahrtrichtung
 * hinter der Wendekurve) beladen: seitlicher Seilversatz plus `LOAD_LEAD`, also die Sessel kommen aus der Wende (sie liegt in der
 * Talstation hinter der Mitte, bei `along` zwischen 0 und `−CABLE_OFFSET`), bevor die Gruppe einsteigt ( D,
 * Paket Q4). Drehkreuz und Wartelinie der Zone liegen bei `−LOAD_ALONG − QUEUE_GATE_SETBACK`, also hinter der
 * Station; von dort geht die Gruppe an der Seitenwand nach vorn.
 *
 * Bergstation: die Ausstiegslinie liegt spiegelbildlich bei `along = −LOAD_ALONG` (vor der Mitte, noch vor der
 * Wendekurve, die dort in Fahrtrichtung hinter der Mitte bis `+CABLE_OFFSET` reicht), siehe `exitRampLayout`.
 */
export const LOAD_ALONG: Readonly<Record<LiftType, number>> = {
  drag: CABLE_OFFSET.drag + LOAD_LEAD,
  chair4: CABLE_OFFSET.chair4 + LOAD_LEAD,
  chair6: CABLE_OFFSET.chair6 + LOAD_LEAD,
  chair8: CABLE_OFFSET.chair8 + LOAD_LEAD,
  gondola: CABLE_OFFSET.gondola + LOAD_LEAD,
};

/** Seitliche Lage (`side`) der Plätze einer Gruppe an der Einstiegslinie (Bergfahrt-Strang, Mitte = Seilversatz). */
export function loadingSeatOffsets(type: LiftType): number[] {
  const seats = SEATS_PER_CARRIER[type];
  const offsets: number[] = [];
  for (let seat = 0; seat < seats; seat++) offsets.push(CABLE_OFFSET[type] + (seat - (seats - 1) / 2) * SEAT_WIDTH);
  return offsets;
}

// ---------------------------------------------------------------------------------------------------------------------
// Massive Teile der Station neben der Halle: dieselben Maße lesen die Zeichnung
// (`src/resort/station-render.ts`, `queue-zone-render.ts`) und die Hindernisse des Fahrmodus (`core/station-solids.ts`).
// ---------------------------------------------------------------------------------------------------------------------

/** Rechteck in Stationskoordinaten (`side` rechts positiv, `along` in Fahrtrichtung bergauf; beide ab der Stationsmitte), `side0 < side1`, `along0 < along1`. */
export interface StationRect {
  readonly side0: number;
  readonly side1: number;
  readonly along0: number;
  readonly along1: number;
}

/** Technik- und Schalterraum auf dem Gelände neben der rechten Wand: Breite quer, Länge längs (m); Vorderkante (in Fahrtrichtung) `TECH_ROOM_FRONT_OVERHANG` hinter dem Hallenende, also hinter der kürzeren Ausstiegsrampe. */
export const TECH_ROOM_WIDTH = 2.4;
export const TECH_ROOM_LENGTH = 3.0;
/** Der Raum ragt so weit (m) über das bergseitige Hallenende hinaus; so liegt er hinter der Ausstiegsrampe der Bergstation und überschneidet sie nicht. */
export const TECH_ROOM_FRONT_OVERHANG = 1.0;
/** Mitte des Technikraums in `along` für eine Hallenlänge `length` (m). */
export function techRoomAlongMid(length: number): number {
  return length / 2 + TECH_ROOM_FRONT_OVERHANG - (TECH_ROOM_LENGTH + TECH_ROOM_BASE_MARGIN) / 2;
}
/** Der Betonsockel des Raums steht rundum so weit (m) über die Wände hinaus (gesamt `TECH_ROOM_BASE_MARGIN` je Maß: Breite + 0,08). */
export const TECH_ROOM_BASE_MARGIN = 0.08;

/**
 * Grundriss des Technikraums samt Betonsockel (Stationskoordinaten) oder null bei der kleinen Bauart (Schlepplift: Häuschen mit
 * Portal). Der Raum steht rechts der Halle, seine Wand liegt an der Hallenwand (Mitte bei `halbe Breite + TECH_ROOM_WIDTH / 2`).
 */
export function techRoomRect(type: LiftType): StationRect | null {
  const spec = STATION_SPECS[type];
  if (spec.compact) return null;
  const sideMid = spec.width / 2 + TECH_ROOM_WIDTH / 2;
  const alongMid = techRoomAlongMid(spec.length);
  const halfSide = (TECH_ROOM_WIDTH + TECH_ROOM_BASE_MARGIN) / 2;
  const halfAlong = (TECH_ROOM_LENGTH + TECH_ROOM_BASE_MARGIN) / 2;
  return { side0: sideMid - halfSide, side1: sideMid + halfSide, along0: alongMid - halfAlong, along1: alongMid + halfAlong };
}
