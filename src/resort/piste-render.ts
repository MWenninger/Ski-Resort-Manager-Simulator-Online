// Darstellung einer Piste: ein Band, das dem Gelände folgt. Heller Schneestreifen in der Mitte,
// farbige Randstreifen nach Schwierigkeit. Liest nur, schreibt nie in den Zustand.
import * as THREE from 'three';
import { createSurfaceMaterial, decalOffset } from '../render/surface-material';
import { ribbonGeometry, RIBBON_ROW_SPACING } from '../render/ribbon-geometry';
import { PISTE_COLORS } from '../core/piste-colors';
import { pisteCondition } from '../core/piste-condition';
import type { Piste } from '../core/state';
import { pisteLook } from './piste-look';
import type { Terrain } from '../core/terrain';

/** Höhe über dem Gelände gegen Flackern (zusätzlich zum polygonOffset), in Metern. */
const LIFT_ABOVE_GROUND = 0.8;
/** Breite der farbigen Randstreifen (m). */
const EDGE_WIDTH = 3;
/** Unterteilung des Mittelstreifens quer zur Fahrtrichtung, damit er dem Hang folgt. */
const MIDDLE_DIVISIONS = 4;
/** Wie stark der Schneestreifen zur Schwierigkeitsfarbe hin getönt wird. */
const SNOW_TINT = 0.12;

/** Fester Pseudo-Rauschwert 0 bis 1 aus einer Ganzzahl (die Darstellung nutzt nie Math.random); nicht `hashUnit` aus core/hash. */
function pisteNoise(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export function createPisteMaterial(): THREE.MeshLambertMaterial {
  return createSurfaceMaterial({ vertexColors: true, side: THREE.DoubleSide, ...decalOffset(2) });
}

export interface PisteVisual {
  readonly mesh: THREE.Mesh;
  dispose(): void;
}

interface Column {
  /** Querversatz von der Mittellinie in Metern (positiv = Richtung (tz, −tx) der Zeichenrichtung, also links im Sinne von `rightOf`). */
  offset: number;
  color: THREE.Color;
  /** Nur Mittelstreifen: verformbar (Rinnen, Buckel, Rauschen je nach Zustand). */
  middle: boolean;
}

/** Pisten über- oder nebeneinander bekommen leicht verschiedene Höhen, damit sich Kreuzungen nicht gegenseitig flackern lassen. */
const STACK_STEP = 0.12;
const STACK_LEVELS = 6;

export function createPisteVisual(
  piste: Piste,
  terrain: Terrain,
  material: THREE.MeshLambertMaterial,
  stackLevel = 0,
): PisteVisual {
  const lift = LIFT_ABOVE_GROUND + (stackLevel % STACK_LEVELS) * STACK_STEP;
  const half = piste.width / 2;
  const edge = new THREE.Color(PISTE_COLORS[piste.difficulty]);
  const look = pisteLook(pisteCondition(piste));
  const snow = new THREE.Color(look.snow).lerp(edge, SNOW_TINT);
  const darkSnow = snow.clone().multiplyScalar(1 - look.groove);

  // Spalten quer zur Piste; Randstreifen und Mittelstreifen haben scharfe Grenzen (doppelte Spalten).
  const columns: Column[] = [];
  /** Paare benachbarter Spalten, zwischen denen Flächen entstehen. */
  const quads: Array<[number, number]> = [];
  const addStrip = (from: number, to: number, color: THREE.Color, divisions: number, middle = false): void => {
    const first = columns.length;
    for (let d = 0; d <= divisions; d++) {
      columns.push({ offset: from + ((to - from) * d) / divisions, color: middle && d % 2 === 1 ? darkSnow : color, middle });
    }
    for (let d = 0; d < divisions; d++) quads.push([first + d, first + d + 1]);
  };
  addStrip(-half, -half + EDGE_WIDTH, edge, 1);
  addStrip(-half + EDGE_WIDTH, half - EDGE_WIDTH, snow, MIDDLE_DIVISIONS, true);
  addStrip(half - EDGE_WIDTH, half, edge, 1);

  const geometry = ribbonGeometry({
    points: piste.points,
    terrain,
    lift,
    spacing: RIBBON_ROW_SPACING,
    offsets: columns.map((column) => column.offset),
    quads,
    colors: columns.map((column) => column.color),
    vary: (row, c) => {
      // Zerfahrene Piste: feste (von Zeile und Spalte abhängige) Buckel und Helligkeitsschwankungen, kein Zufall.
      if (!columns[c]?.middle) return { dy: 0, shade: 1 };
      const wobble = look.bump > 0 || look.noise > 0 ? pisteNoise(row * 31 + c * 7 + (piste.id.length % 5)) : 0.5;
      return { dy: (wobble - 0.5) * 2 * look.bump, shade: 1 + (wobble - 0.5) * 2 * look.noise };
    },
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = piste.id;
  return {
    mesh,
    dispose: () => {
      mesh.removeFromParent();
      geometry.dispose();
    },
  };
}
