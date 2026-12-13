// Markierung der Dorfzone: dezente helle Bodenfläche mit gestricheltem Umriss auf dem Gelände, 600 × 300 m neben
// dem Parkplatz. Nur dort lassen sich Hotels bauen. Mit dem Hotel-Werkzeug wird die Fläche kräftiger. Folgt dem Gelände
// (Terraforming: neu aufgebaut, wenn sich die Revision ändert). Liest nur.
import * as THREE from 'three';
import type { VillageZone } from '../core/hotel';
import type { Terrain } from '../core/terrain';
import { terrainGridGeometry } from '../render/ribbon-geometry';

/** Rasterweite der Bodenfläche (m). */
const CELL = 20;
/** Höhe über dem Gelände (m), damit Fläche und Umriss nicht im Boden versinken. */
const LIFT = 0.35;
const LINE_LIFT = 0.8;
const GROUND_COLOR = 0xf1e3b4;
const LINE_COLOR = 0xfff1c4;
const OPACITY = 0.14;
const OPACITY_ACTIVE = 0.32;

export class VillageView {
  private readonly material = new THREE.MeshBasicMaterial({
    color: GROUND_COLOR,
    transparent: true,
    opacity: OPACITY,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  private readonly lineMaterial = new THREE.LineDashedMaterial({ color: LINE_COLOR, dashSize: 10, gapSize: 7, transparent: true, opacity: 0.8 });
  private ground: THREE.Mesh | null = null;
  private outline: THREE.Line | null = null;
  private builtFor = '';

  constructor(
    private readonly parent: THREE.Object3D,
    private readonly terrain: Terrain,
  ) {}

  /** Pro Bild: Zone (null = ohne Parkplatz keine Zone) und ob das Hotel-Werkzeug aktiv ist. */
  update(zone: VillageZone | null, active: boolean): void {
    const key = zone ? `${zone.x0},${zone.z0},${zone.x1},${zone.z1}#${this.terrain.revision}` : '';
    if (key !== this.builtFor) {
      this.builtFor = key;
      this.clear();
      if (zone) this.build(zone);
    }
    this.material.opacity = active ? OPACITY_ACTIVE : OPACITY;
    this.lineMaterial.opacity = active ? 1 : 0.8;
  }

  dispose(): void {
    this.clear();
    this.material.dispose();
    this.lineMaterial.dispose();
  }

  private clear(): void {
    for (const object of [this.ground, this.outline]) {
      if (!object) continue;
      object.removeFromParent();
      object.geometry.dispose();
    }
    this.ground = null;
    this.outline = null;
  }

  private build(zone: VillageZone): void {
    const nx = Math.max(1, Math.round((zone.x1 - zone.x0) / CELL));
    const nz = Math.max(1, Math.round((zone.z1 - zone.z0) / CELL));
    // Nach oben zeigende Dreiecke (Blick von +y), ohne Normalen (unbeleuchtetes Material).
    const geometry = terrainGridGeometry([zone], CELL, this.terrain, LIFT, { shaded: false });
    this.ground = new THREE.Mesh(geometry, this.material);
    this.ground.name = 'village-ground';
    this.ground.renderOrder = 2;
    this.ground.frustumCulled = false;
    this.parent.add(this.ground);

    // Umriss: rund um das Rechteck, alle CELL Meter dem Gelände folgend.
    const edge: THREE.Vector3[] = [];
    const point = (x: number, z: number): void => {
      edge.push(new THREE.Vector3(x, this.terrain.heightAt(x, z) + LINE_LIFT, z));
    };
    for (let i = 0; i <= nx; i++) point(zone.x0 + ((zone.x1 - zone.x0) * i) / nx, zone.z0);
    for (let j = 1; j <= nz; j++) point(zone.x1, zone.z0 + ((zone.z1 - zone.z0) * j) / nz);
    for (let i = nx - 1; i >= 0; i--) point(zone.x0 + ((zone.x1 - zone.x0) * i) / nx, zone.z1);
    for (let j = nz - 1; j >= 0; j--) point(zone.x0, zone.z0 + ((zone.z1 - zone.z0) * j) / nz);
    const lineGeometry = new THREE.BufferGeometry().setFromPoints(edge);
    this.outline = new THREE.Line(lineGeometry, this.lineMaterial);
    this.outline.name = 'village-outline';
    this.outline.computeLineDistances();
    this.outline.renderOrder = 3;
    this.outline.frustumCulled = false;
    this.parent.add(this.outline);
  }
}
