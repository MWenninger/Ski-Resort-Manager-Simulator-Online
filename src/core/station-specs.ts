// Maße der Liftstationen je Lifttyp, reine Zahlen ohne Three.js: die Darstellung
// (src/resort/lift-render.ts, lift-stations.ts) baut danach die Station, die Tests prüfen hier die Zusammenhänge
// zwischen Seilhöhe, Deck (Plattform, auf der Gäste stehen bzw. sitzen) und Dach.
//
// Das Seil liegt wieder hoch (Sessel 12 m, Gondel 16 m) und die Station ist entsprechend hoch
// gebaut: Das Deck ist so hoch wie der Sitzpunkt (Seilhöhe − Sitzabstand), die Halle ist so hoch, dass die stehenden
// Figuren (gezeichnet 5,75 m) unter Sturz und Dach Platz haben, ohne verkleinert zu werden, und das Seil tritt unter
// der Wandoberkante aus.
import { DRAG_ROPE_HEIGHT, LIFT_LINE_SPECS, STATION_LENGTH } from './geometry';
import type { LiftType } from './state';

/** Gäste je Fahrzeug (bestimmt den Abstand der Fahrzeuge und die Gruppe an der Einstiegslinie). */
export const SEATS_PER_CARRIER: Readonly<Record<LiftType, number>> = {
  drag: 2,
  chair4: 4,
  chair6: 6,
  chair8: 8,
  gondola: 8,
};
/** Seitlicher Abstand der Plätze in einem Sessel bzw. am Bügel (m): Schulterbreite der Figuren (Maßstab 2,5 → rund 1,3 m); bestimmt die Sesselbreite in lift-vehicles.ts. */
export const SEAT_WIDTH = 1.25;

/**
 * Seitlicher Versatz der beiden Seilstränge von der Liftmitte (m). Rechtsverkehr: Bergfahrt rechts, Talfahrt links
 * (jeweils in Fahrtrichtung). Die Fahrzeuge hängen direkt unter ihrem Strang; der Versatz ist größer als die halbe
 * Fahrzeugbreite plus Abstand, damit sich entgegenkommende Fahrzeuge nicht durchdringen.
 */
export const CABLE_OFFSET: Readonly<Record<LiftType, number>> = {
  drag: 1.9,
  chair4: 3.4,
  chair6: 4.8,
  chair8: 6.2,
  gondola: 4.4,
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
   * Höhe des Decks über dem Gelände (m): Plattform, auf der die Gäste stehen und einsteigen; = Seilhöhe − Sitz- bzw.
   * Kabinenbodenabstand. Schlepplift: 0 (die Gäste starten auf dem Boden, das Häuschen steht daneben).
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
export const MIN_PLINTH = 0.6;
/** Schlepplift: halbe Spannweite des Stahlportals über der Umlenkscheibe (m, zwischen den Pfosten, quer zur Fahrtrichtung). */
export const DRAG_PORTAL_HALF_SPAN = 4;
/** Schlepplift: Abstand zwischen Pfosten und Innenwand des Häuschens (m). */
export const DRAG_PORTAL_GAP = 0.6;
/** Schlepplift: Breite des Häuschens (m). */
const DRAG_HOUSE_WIDTH = 6;

/**
 * Höhe des Decks einer Seilbahn: Seilhöhe minus Abstand des Gastes (Sitzpunkt bzw. Kabinenboden) zur Fahrlinie; bei den
 * Sesselliften zusätzlich `CHAIR_DECK_DROP` tiefer (der Sitz schwebt in Kniehöhe über dem Deck).
 */
function deckOf(type: LiftType): number {
  const spec = LIFT_LINE_SPECS[type];
  const drop = type === 'chair4' || type === 'chair6' || type === 'chair8' ? CHAIR_DECK_DROP : 0;
  return spec.lineHeight - spec.riderOffset - drop;
}

/** Vergrößerung der Gäste-Figuren (src/skiers/view.ts), damit sie von oben gut erkennbar sind; überall gleich, auch in der Station. */
export const FIGURE_SCALE = 2.5;
/** Gezeichnete Höhe einer stehenden Figur (m): 2,3 (src/skiers/figure.ts, Mütze) × `FIGURE_SCALE`. */
export const STANDING_FIGURE_HEIGHT = 2.3 * FIGURE_SCALE;
/**
 * Höhe der Sitzfläche (Polster) über dem Sitzpunkt der Fahrlinie (m, `riderPoint`): Der Sessel (src/resort/lift-vehicles.ts)
 * hat sein Polster hier, die sitzende Figur (src/skiers/figure.ts) setzt das Gesäß hierauf.
 */
export const SEAT_CUSHION_HEIGHT = 0.55;
/**
 * Sessellifte: so weit liegt das Deck unter dem Sitzpunkt der Fahrlinie (m). Vorher lag das Deck
 * genau auf Sitzhöhe: Stiefel, Ski und Stöcke der Sitzenden (bis 0,9 m unter dem Sitzpunkt, src/skiers/figure.ts) steckten in
 * der Halle im Deck, und die stehende Gruppe an der Einstiegslinie ragte mit der Mütze (5,7 m) durch das Bergfahrt-Seil (Deck +
 * `SEAT_OFFSET` 4,6 m). Mit 1,25 m hängen die Stockspitzen rund 0,35 m über dem Deck, das Seil liegt 5,85 m über dem Deck und
 * damit über den Mützen (Figur 5,75 m), und der Sitz schwebt in Kniehöhe (Polster 1,8 m über dem Deck bei gezeichneter Hüfthöhe
 * 2,4 m). Die Fahrlinie (Seil, Sitzpunkt, Simulation) bleibt unverändert; nur Deck, Treppe und Rampe liegen tiefer.
 */
export const CHAIR_DECK_DROP = 1.25;
/** Kopffreiheit (m) über dem Deck, die die Halle unter dem Sturz mindestens bietet (stehende Figur plus Luft). */
export const HALL_HEADROOM = 6.2;
/** Anteil der Hallenhöhe über dem Deck, den der Sturz (dunkles Band unter dem Dachrand) einnimmt (lift-stations.ts). */
export const LINTEL_SHARE = 0.1;

/**
 * Stationsmaße je Typ. Seilhöhe und Deck folgen aus `LIFT_LINE_SPECS` (4er, 6er, 8er: Seil 12 m, Deck 6,15 m = Sitzhöhe 7,4 m
 * − `CHAIR_DECK_DROP`; Gondel: Seil 16 m, Deck 9,7 m). Die Wandhöhe ist das Größere aus (a) Deck + Kopffreiheit: lichte Höhe unter dem Sturz
 * 0,9 · (Wand − Deck) ≥ `HALL_HEADROOM` (6,2 m), also Wand ≥ Deck + 6,9 m (Sessel 13,05 m, Gondel 16,6 m), und (b) Seil + Luft
 * für Scheibe und Aufhängung (Sessel ≥ 13 m, Gondel 16 m + 1,5 m = 17,5 m). Gewählt: 4er 14,5 m, 6er 15 m, 8er 15,5 m
 * (größere Stationen etwas höher), Gondel 17,5 m.
 */
export const STATION_SPECS: Readonly<Record<LiftType, StationSpec>> = {
  drag: {
    width: DRAG_HOUSE_WIDTH,
    length: STATION_LENGTH.drag,
    wall: 3.5,
    roof: 2,
    deck: 0,
    cableHeight: DRAG_ROPE_HEIGHT,
    houseOffset: DRAG_PORTAL_HALF_SPAN + DRAG_PORTAL_GAP + DRAG_HOUSE_WIDTH / 2,
    compact: true,
  },
  chair4: { width: 18, length: STATION_LENGTH.chair4, wall: 14.5, roof: 4, deck: deckOf('chair4'), cableHeight: LIFT_LINE_SPECS.chair4.lineHeight, houseOffset: 0, compact: false },
  chair6: { width: 23, length: STATION_LENGTH.chair6, wall: 15, roof: 4.5, deck: deckOf('chair6'), cableHeight: LIFT_LINE_SPECS.chair6.lineHeight, houseOffset: 0, compact: false },
  chair8: { width: 29, length: STATION_LENGTH.chair8, wall: 15.5, roof: 5, deck: deckOf('chair8'), cableHeight: LIFT_LINE_SPECS.chair8.lineHeight, houseOffset: 0, compact: false },
  gondola: { width: 22, length: STATION_LENGTH.gondola, wall: 17.5, roof: 4.5, deck: deckOf('gondola'), cableHeight: LIFT_LINE_SPECS.gondola.lineHeight, houseOffset: 0, compact: false },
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

/**
 * Einstiegslinie: Die Fahrzeuge werden bei `along = +LOAD_ALONG` (m bergauf von der Stationsmitte, in Fahrtrichtung
 * hinter der Wendekurve) beladen: seitlicher Seilversatz plus 1 m, also die Sessel kommen aus der Wende (sie liegt in der
 * Talstation hinter der Mitte, bei `along` zwischen 0 und `−CABLE_OFFSET`), bevor die Gruppe einsteigt. Drehkreuz und Wartelinie der Zone liegen bei `−LOAD_ALONG − QUEUE_GATE_SETBACK`, also hinter der
 * Station; von dort geht die Gruppe an der Seitenwand nach vorn.
 *
 * Bergstation: die Ausstiegslinie liegt spiegelbildlich bei `along = −LOAD_ALONG` (vor der Mitte, noch vor der
 * Wendekurve, die dort in Fahrtrichtung hinter der Mitte bis `+CABLE_OFFSET` reicht), siehe `exitRampLayout`.
 */
export const LOAD_ALONG: Readonly<Record<LiftType, number>> = {
  drag: CABLE_OFFSET.drag + 1,
  chair4: CABLE_OFFSET.chair4 + 1,
  chair6: CABLE_OFFSET.chair6 + 1,
  chair8: CABLE_OFFSET.chair8 + 1,
  gondola: CABLE_OFFSET.gondola + 1,
};

/** Seitliche Lage (`side`) der Plätze einer Gruppe an der Einstiegslinie (Bergfahrt-Strang, Mitte = Seilversatz). */
export function loadingSeatOffsets(type: LiftType): number[] {
  const seats = SEATS_PER_CARRIER[type];
  const offsets: number[] = [];
  for (let seat = 0; seat < seats; seat++) offsets.push(CABLE_OFFSET[type] + (seat - (seats - 1) / 2) * SEAT_WIDTH);
  return offsets;
}
