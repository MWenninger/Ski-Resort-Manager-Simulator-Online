// Instanzpool der Gäste-Figuren: Low-Poly-Figuren als InstancedMesh (Jacke, Kopf, Ski), sitzende Figuren
// (Fahrende im Sessel) in eigenen Meshes, weit entfernte Gäste als Punkte (THREE.Points, Farbe nach Können, Nebel wirkt).
// Der Pool wächst mit `begin(needed, seatedNeeded)` (Verdoppeln ab `START_CAPACITY`); `put` schreibt nie über die Kapazität
// hinaus: Überzählige Figuren werden verworfen und in `stats.dropped` gezählt. Stufenwahl nach Kameraabstand: lod.ts.
import * as THREE from 'three';
import { installAtmosphere } from '../render/atmosphere';
import { FIGURE_SCALE } from '../core/station-layout';
import type { SkillLevel } from '../core/state';
import { buildFigureGeometry, buildSeatedFigureGeometry } from './figure';
import { guestDetail } from './lod';
import type { PutFigure } from './emit-context';

export const START_CAPACITY = 256;
/** Kantenlänge (m) des Punkts eines fernen Gastes (wächst mit der Nähe wie die Figur, ~2,3 m breit, ~5 m hoch). */
const DOT_SIZE = 3;
/** Höhe des Punkts über den Füßen (m): Mitte der vergrößerten Figur. */
const DOT_HEIGHT = 2.5;
/** Jackenfarbe nach Können. */
const SKILL_COLOR: Record<SkillLevel, number> = {
  beginner: 0x2fb344,
  intermediate: 0x2f6fe0,
  expert: 0xe0342f,
};

/** Reichweiten der Stufen (m): bis `figure` Figur, bis `dot` Punkt, darüber nichts. */
export interface FigureRanges {
  readonly figure: number;
  readonly dot: number;
}

/** Zähler des letzten Bildes (`dropped`: wegen voller Kapazität verworfene Figuren und Punkte). */
export interface FigureStats {
  capacity: number;
  seatedCapacity: number;
  figures: number;
  seated: number;
  dots: number;
  dropped: number;
}

export interface FigurePool {
  /** Beginnt ein Bild: sorgt für Platz (`needed` Instanzen und Punkte, `seatedNeeded` sitzende) und setzt die Zähler zurück. */
  begin(needed: number, seatedNeeded: number): void;
  readonly put: PutFigure;
  /** Beendet das Bild: setzt die Anzahl der Instanzen und meldet die Puffer als geändert. */
  end(): void;
  readonly stats: Readonly<FigureStats>;
  dispose(): void;
}

/** Kapazität für `needed` Instanzen: mindestens `START_CAPACITY`, sonst die kleinste Verdopplung ab `current`, die reicht. */
export function nextCapacity(current: number, needed: number): number {
  let next = Math.max(START_CAPACITY, current);
  while (next < needed) next *= 2;
  return next;
}

export function createFigurePool(scene: THREE.Scene, camera: THREE.Camera, ranges: () => FigureRanges): FigurePool {
  const { body: bodyGeometry, head: headGeometry, ski: skiGeometry } = buildFigureGeometry();
  // Sitzende Figuren (Fahrende im Sessel) in eigenen InstancedMeshes, gleiche Materialien.
  const seatedGeometry = buildSeatedFigureGeometry();
  const bodyMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  const headMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  const skiMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  const dotMaterial = new THREE.PointsMaterial({ size: DOT_SIZE, sizeAttenuation: true, vertexColors: true });
  installAtmosphere(bodyMaterial, 'surface');
  installAtmosphere(headMaterial, 'surface');
  installAtmosphere(skiMaterial, 'surface');
  installAtmosphere(dotMaterial, 'surface');

  const stats: FigureStats = { capacity: 0, seatedCapacity: 0, figures: 0, seated: 0, dots: 0, dropped: 0 };
  let meshes: THREE.InstancedMesh[] = [];
  let seatedMeshes: THREE.InstancedMesh[] = [];
  let dots: THREE.Points | null = null;
  let dotPositionAttribute: THREE.BufferAttribute | null = null;
  let dotColorAttribute: THREE.BufferAttribute | null = null;
  let dotPositions = new Float32Array(0);
  let dotColors = new Float32Array(0);
  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3(FIGURE_SCALE, FIGURE_SCALE, FIGURE_SCALE);
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  const disposeMeshes = (list: THREE.InstancedMesh[]): void => {
    for (const mesh of list) {
      scene.remove(mesh);
      mesh.dispose();
    }
  };
  const disposeDots = (): void => {
    if (!dots) return;
    scene.remove(dots);
    dots.geometry.dispose();
    dots = null;
    dotPositionAttribute = null;
    dotColorAttribute = null;
  };
  const makeMeshes = (geometries: readonly [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry], capacity: number): THREE.InstancedMesh[] => {
    const materials = [bodyMaterial, headMaterial, skiMaterial] as const;
    return geometries.map((geometry, i) => {
      const mesh = new THREE.InstancedMesh(geometry, materials[i] ?? bodyMaterial, capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // Die Instanzen bewegen sich ständig; die Begrenzung würde veralten.
      mesh.frustumCulled = false;
      mesh.count = 0;
      scene.add(mesh);
      return mesh;
    });
  };

  const allocate = (needed: number): void => {
    const next = nextCapacity(stats.capacity, needed);
    if (next === stats.capacity) return;
    disposeMeshes(meshes);
    disposeDots();
    stats.capacity = next;
    meshes = makeMeshes([bodyGeometry, headGeometry, skiGeometry], next);
    dotPositions = new Float32Array(next * 3);
    dotColors = new Float32Array(next * 3);
    const geometry = new THREE.BufferGeometry();
    dotPositionAttribute = new THREE.BufferAttribute(dotPositions, 3).setUsage(THREE.DynamicDrawUsage);
    dotColorAttribute = new THREE.BufferAttribute(dotColors, 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', dotPositionAttribute);
    geometry.setAttribute('color', dotColorAttribute);
    geometry.setDrawRange(0, 0);
    dots = new THREE.Points(geometry, dotMaterial);
    dots.frustumCulled = false;
    scene.add(dots);
  };

  const allocateSeated = (needed: number): void => {
    const next = nextCapacity(stats.seatedCapacity, needed);
    if (next === stats.seatedCapacity) return;
    disposeMeshes(seatedMeshes);
    stats.seatedCapacity = next;
    seatedMeshes = makeMeshes([seatedGeometry.body, seatedGeometry.head, seatedGeometry.ski], next);
  };

  allocate(START_CAPACITY);
  allocateSeated(START_CAPACITY);

  const put: PutFigure = (x, y, z, heading, skill, seated = false) => {
    const [body, head, ski] = meshes;
    const [seatedBody, seatedHead, seatedSki] = seatedMeshes;
    if (!body || !head || !ski || !seatedBody || !seatedHead || !seatedSki) return;
    const cam = camera.position;
    const dx = x - cam.x;
    const dy = y - cam.y;
    const dz = z - cam.z;
    const range = ranges();
    const detail = guestDetail(dx * dx + dy * dy + dz * dz, range.figure, range.dot);
    if (detail === 'off') return;
    if (detail === 'dot') {
      if (stats.dots >= stats.capacity) {
        stats.dropped++;
        return;
      }
      // Gleiche Jackenfarbe wie die Figur (Instanzfarbe wird von three.js ebenso in den Arbeitsfarbraum gewandelt).
      color.setHex(SKILL_COLOR[skill]);
      const o = stats.dots * 3;
      dotPositions[o] = x;
      dotPositions[o + 1] = y + DOT_HEIGHT;
      dotPositions[o + 2] = z;
      dotColors[o] = color.r;
      dotColors[o + 1] = color.g;
      dotColors[o + 2] = color.b;
      stats.dots++;
      return;
    }
    if (seated ? stats.seated >= stats.seatedCapacity : stats.figures >= stats.capacity) {
      stats.dropped++;
      return;
    }
    position.set(x, y, z);
    rotation.setFromAxisAngle(up, heading);
    matrix.compose(position, rotation, scale);
    if (seated) {
      const i = stats.seated;
      seatedBody.setMatrixAt(i, matrix);
      seatedHead.setMatrixAt(i, matrix);
      seatedSki.setMatrixAt(i, matrix);
      seatedBody.setColorAt(i, color.setHex(SKILL_COLOR[skill]));
      stats.seated++;
      return;
    }
    const i = stats.figures;
    body.setMatrixAt(i, matrix);
    head.setMatrixAt(i, matrix);
    ski.setMatrixAt(i, matrix);
    body.setColorAt(i, color.setHex(SKILL_COLOR[skill]));
    stats.figures++;
  };

  return {
    begin(needed, seatedNeeded) {
      allocate(needed);
      allocateSeated(seatedNeeded);
      stats.figures = 0;
      stats.seated = 0;
      stats.dots = 0;
      stats.dropped = 0;
    },
    put,
    end() {
      for (const mesh of meshes) {
        mesh.count = stats.figures;
        mesh.instanceMatrix.needsUpdate = true;
      }
      const body = meshes[0];
      if (body?.instanceColor) body.instanceColor.needsUpdate = true;
      for (const mesh of seatedMeshes) {
        mesh.count = stats.seated;
        mesh.instanceMatrix.needsUpdate = true;
      }
      const seatedBody = seatedMeshes[0];
      if (seatedBody?.instanceColor) seatedBody.instanceColor.needsUpdate = true;
      if (dots && dotPositionAttribute && dotColorAttribute) {
        dots.geometry.setDrawRange(0, stats.dots);
        dotPositionAttribute.needsUpdate = true;
        dotColorAttribute.needsUpdate = true;
      }
    },
    stats,
    dispose() {
      disposeMeshes(meshes);
      meshes = [];
      disposeMeshes(seatedMeshes);
      seatedMeshes = [];
      disposeDots();
      bodyGeometry.dispose();
      headGeometry.dispose();
      skiGeometry.dispose();
      seatedGeometry.body.dispose();
      seatedGeometry.head.dispose();
      seatedGeometry.ski.dispose();
      bodyMaterial.dispose();
      headMaterial.dispose();
      skiMaterial.dispose();
      dotMaterial.dispose();
    },
  };
}
