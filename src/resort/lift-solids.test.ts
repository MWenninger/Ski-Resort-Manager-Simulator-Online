// Wächter W2b (Mängel B1–B4): Die Hindernisse des Fahrmodus (Stützenfundamente, Technikraum; Treppe, Podeste und Rampen entfielen) stehen dort, wo die Zeichnung ihre Betonteile hat. Geprüft an den fertig gebauten Meshes des Lifts (`createLiftVisual`,
// ohne WebGL): Jede Ecke eines Hindernis-Rechtecks muss auf einer Ecke eines gezeichneten Teils liegen. Gerade und gedrehte Lifte,
// alle Typen, mit Mittelstation. Dazu: die Stützenliste ist EINE für Zeichnung und Kollision (Anzahl der gezeichneten Fundamente).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { liftRidePath } from '../core/geometry';
import { PYLON_THICKNESS, pylonFoundationWidth } from '../core/pylon-dims';
import { liftPylonSpots, pylonSpotsFor } from '../core/pylon-spots';
import { createLiftUsage, type Lift, type LiftType } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { structureObstacles, type Obstacle, type RectObstacle } from '../rider/obstacles';
import { createLiftResources, createLiftVisual } from './lift-render';

const terrain = createFixtureTerrain();
const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];

function lift(type: LiftType, rotated: boolean, withMiddle: boolean): Lift {
  const bottom = { x: rotated ? -150 : 0, z: 260 };
  const top = rotated ? { x: 200, z: -120 } : { x: 0, z: -140 };
  return {
    id: `lift-${type}`,
    type,
    bottom,
    top,
    middle: withMiddle ? { x: (bottom.x + top.x) / 2, z: (bottom.z + top.z) / 2 } : undefined,
    capacityPerMinute: 60,
    speed: 5,
    builtAt: 0,
    feeder: false,
    usage: createLiftUsage(0),
  };
}

/** Alle Eckpunkte (x, z) der Dreiecke eines Meshes, flach als [x0, z0, x1, z1, …]. */
function vertices(mesh: THREE.Mesh): number[] {
  const position = mesh.geometry.getAttribute('position');
  const out: number[] = [];
  for (let i = 0; i < position.count; i++) out.push(position.getX(i), position.getZ(i));
  return out;
}

function hasVertexNear(verts: readonly number[], x: number, z: number, tolerance: number): boolean {
  for (let i = 0; i < verts.length; i += 2) if (Math.abs(verts[i]! - x) <= tolerance && Math.abs(verts[i + 1]! - z) <= tolerance) return true;
  return false;
}

function corners(rect: RectObstacle): [number, number][] {
  const vx = -rect.uz;
  const vz = rect.ux;
  const out: [number, number][] = [];
  for (const su of [-1, 1]) for (const sv of [-1, 1]) out.push([rect.x + su * rect.hu * rect.ux + sv * rect.hv * vx, rect.z + su * rect.hu * rect.uz + sv * rect.hv * vz]);
  return out;
}

function rects(obstacles: readonly Obstacle[], suffix: string): RectObstacle[] {
  return obstacles.filter((o): o is RectObstacle => o.kind === 'rect' && o.tag.endsWith(suffix));
}

describe('Hindernisse und Zeichnung der Lifte: gleiche Maße', () => {
  const resources = createLiftResources();
  const cases: { type: LiftType; rotated: boolean; middle: boolean }[] = [];
  for (const type of TYPES) {
    cases.push({ type, rotated: false, middle: false }, { type, rotated: true, middle: false });
  }
  cases.push({ type: 'gondola', rotated: true, middle: true }, { type: 'chair6', rotated: false, middle: true });

  for (const c of cases) {
    const label = `${c.type}${c.rotated ? ' gedreht' : ''}${c.middle ? ' mit Mittelstation' : ''}`;
    it(`${label}: Fundamente und Technikraum liegen auf den gezeichneten Ecken`, () => {
      const l = lift(c.type, c.rotated, c.middle);
      const visual = createLiftVisual(l, terrain, resources);
      const children = visual.group.children as THREE.Mesh[];
      const staticVerts = vertices(children[0] as THREE.Mesh);
      const pylonVerts = children.filter((m) => m.name === 'pylons-near').flatMap((m) => vertices(m));
      const obstacles = structureObstacles({ lifts: [l], huts: [], garages: [], hotels: [] }, terrain);

      const pylons = rects(obstacles, ':pylon');
      for (const rect of pylons) {
        for (const [x, z] of corners(rect)) expect(hasVertexNear(pylonVerts, x, z, 0.12), `Fundament-Ecke (${x.toFixed(2)}, ${z.toFixed(2)})`).toBe(true);
      }
      for (const suffix of [':stair', ':ramp', ':room']) {
        for (const rect of rects(obstacles, suffix)) {
          for (const [x, z] of corners(rect)) expect(hasVertexNear(staticVerts, x, z, 0.06), `${rect.tag} Ecke (${x.toFixed(2)}, ${z.toFixed(2)})`).toBe(true);
        }
      }
      // Alle Teile je Station sind da: Technikraum außer beim Schlepplift. Rampen und Podeste sind inzwischen niedrige Schneeflächen
      // und keine Hindernisse mehr (keine Treppen-Rechtecke an Tal-/Mittelstation, keine Rampen-Rechtecke an der Bergstation).
      const stations = c.middle ? 2 : 1;
      expect(rects(obstacles, ':stair')).toHaveLength(0);
      expect(rects(obstacles, ':ramp')).toHaveLength(0);
      expect(rects(obstacles, ':room')).toHaveLength(c.type === 'drag' ? 0 : 2 + stations - 1);
      visual.dispose();
    });
  }

  it('Stützenliste: Zeichnung und Kollision lesen dieselbe Liste (je Stütze ein Fundament, Kante aus pylon-dims)', () => {
    for (const type of TYPES) {
      const l = lift(type, true, false);
      const spots = pylonSpotsFor(terrain, l);
      expect(spots.length, `${type} hat Stützen`).toBeGreaterThan(0);
      expect(liftPylonSpots(liftRidePath(terrain, l), type)).toEqual(spots);
      const visual = createLiftVisual(l, terrain, resources);
      const nearMeshes = (visual.group.children as THREE.Mesh[]).filter((m) => m.name === 'pylons-near');
      // Je Stütze ein Fundament: die nahe Stufe enthält so viele Leitern/Fundamente wie Standorte; Eckpunkt jedes Standorts muss vorkommen.
      const verts = nearMeshes.flatMap((m) => vertices(m));
      const half = pylonFoundationWidth(type) / 2;
      for (const spot of spots) {
        const corner = [spot.x + half * (spot.dir.x - spot.dir.z), spot.z + half * (spot.dir.z + spot.dir.x)] as const;
        expect(hasVertexNear(verts, corner[0], corner[1], 0.12), `${type} Fundament bei (${spot.x.toFixed(1)}, ${spot.z.toFixed(1)})`).toBe(true);
      }
      const obstacles = structureObstacles({ lifts: [l], huts: [], garages: [], hotels: [] }, terrain);
      expect(rects(obstacles, ':pylon')).toHaveLength(spots.length);
      for (const rect of rects(obstacles, ':pylon')) expect(rect.hu).toBeCloseTo(half, 9);
      visual.dispose();
    }
  });

  it('Mastmaße: Mast steht im Fundament, Radius je Typ 0,225 bis 0,475 m', () => {
    for (const type of TYPES) {
      const radius = PYLON_THICKNESS[type] / 2;
      expect(radius).toBeGreaterThanOrEqual(0.225);
      expect(radius).toBeLessThanOrEqual(0.475);
      expect(radius).toBeLessThan(pylonFoundationWidth(type) / 2);
    }
    expect(pylonFoundationWidth('drag')).toBeCloseTo(1.4, 9);
    expect(pylonFoundationWidth('gondola')).toBeCloseTo(2.28, 9);
  });
});
