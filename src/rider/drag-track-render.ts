// Schlepplift-Spur im Fahrmodus (Zeichendatei): ein Netz (`drag-track`, ein Zeichenaufruf) mit den Rillen aller Schlepplifte,
// nur sichtbar, solange gefahren wird, und auf „niedrig“ aus. Geometrie und Maße: `resort/drag-track.ts` (rein). Neu gebaut, wenn sich
// Schlepplifte oder das Gelände ändern; die Höhen folgen der gezeichneten Fläche (`ground`) und werden beim Wechsel der feinen Kacheln
// (`DriveMode.onGroundChange`) neu gelesen. Das Material hat den Atmosphäre-Baustein (über `createSurfaceMaterial`).
import * as THREE from 'three';
import type { Quality } from '../app/settings';
import type { Lift } from '../core/state';
import { createSurfaceMaterial, decalOffset } from '../render/surface-material';
import {
  DRAG_TRACK_ALPHA,
  DRAG_TRACK_COLUMNS,
  DRAG_TRACK_TINT,
  dragTrackIndexCount,
  dragTrackKey,
  dragTrackPoint,
  dragTrackSections,
  dragTrackVertexCount,
  writeDragTrackIndices,
  type DragSection,
} from '../resort/drag-track';

/** Höhe der Rille über der gezeichneten Fläche (m), zusätzlich zum Polygon-Versatz. */
export const DRAG_TRACK_LIFT = 0.03;

export interface DragTrackSource {
  lifts(): readonly Lift[];
  terrainRevision(): number;
  ground(x: number, z: number): number;
  /** Meldet jede Änderung der gezeichneten Bodenfläche; Rückgabe meldet ab. */
  onGroundChange(listener: () => void): () => void;
  quality(): Quality;
}

export interface DragTrack {
  /** Ein Aufruf je Bild: baut bei Bedarf neu und blendet je nach Fahrmodus ein oder aus. */
  update(driving: boolean): void;
  readonly mesh: THREE.Mesh;
  dispose(): void;
}

export function createDragTrack(scene: THREE.Scene, source: DragTrackSource): DragTrack {
  const material = createSurfaceMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false, ...decalOffset(9) });
  const geometry = new THREE.BufferGeometry();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.visible = false;
  mesh.name = 'drag-track';
  scene.add(mesh);

  let key = '';
  let sections: DragSection[][] = [];
  let positions = new Float32Array(0);
  let positionAttribute: THREE.BufferAttribute | null = null;
  let heightsDirty = false;
  const point = { x: 0, z: 0 };

  const rebuild = (): void => {
    geometry.dispose();
    sections = source.lifts().map(dragTrackSections).filter((s) => s.length > 1);
    let verts = 0;
    let indexCount = 0;
    for (const s of sections) {
      verts += dragTrackVertexCount(s.length);
      indexCount += dragTrackIndexCount(s.length);
    }
    positions = new Float32Array(verts * 3);
    const colors = new Float32Array(verts * 4);
    const normals = new Float32Array(verts * 3);
    const indices = new Uint32Array(indexCount);
    let v = 0;
    let k = 0;
    for (const s of sections) {
      k = writeDragTrackIndices(indices, k, v, s.length);
      for (let i = 0; i < s.length; i++) {
        for (let c = 0; c < DRAG_TRACK_COLUMNS; c++, v++) {
          colors[v * 4] = DRAG_TRACK_TINT[0];
          colors[v * 4 + 1] = DRAG_TRACK_TINT[1];
          colors[v * 4 + 2] = DRAG_TRACK_TINT[2];
          colors[v * 4 + 3] = DRAG_TRACK_ALPHA[c] ?? 0;
          normals[v * 3 + 1] = 1;
        }
      }
    }
    positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', positionAttribute);
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.setDrawRange(0, indexCount);
    heightsDirty = true;
  };

  const resample = (): void => {
    let v = 0;
    for (const s of sections) {
      for (const section of s) {
        for (let c = 0; c < DRAG_TRACK_COLUMNS; c++, v++) {
          dragTrackPoint(section, c, point);
          positions[v * 3] = point.x;
          positions[v * 3 + 1] = source.ground(point.x, point.z) + DRAG_TRACK_LIFT;
          positions[v * 3 + 2] = point.z;
        }
      }
    }
    if (positionAttribute) positionAttribute.needsUpdate = true;
    heightsDirty = false;
  };

  const offGround = source.onGroundChange(() => {
    heightsDirty = true;
  });

  return {
    mesh,
    update(driving) {
      const show = driving && source.quality() !== 'low';
      if (!show) {
        mesh.visible = false;
        return;
      }
      const lifts = source.lifts();
      const next = dragTrackKey(lifts, source.terrainRevision());
      if (next !== key) {
        key = next;
        rebuild();
      }
      if (heightsDirty) resample();
      mesh.visible = sections.length > 0;
    },
    dispose() {
      offGround();
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}
