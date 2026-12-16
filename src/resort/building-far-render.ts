// Fernstufe der Gebäude: ein Kasten mit Dach statt des vollen Modells. Gleicher Grundriss, gleiche Höhen und gleiche
// Farben wie die Nahstufe (kein Springen der Größe), Fenster und Kleinteile weggelassen. Alle fernen Gebäude einer Art
// zeichnet ein Sammelmesh (`FarBatch`), das Material der Nahstufe wird mitgenutzt (es entsteht kein neues Material). Die
// Fernstufe wirft keinen Schatten (`userData.noShadow`).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getSettings, qualityProfile } from '../app/settings';
import { PartBuilder } from '../render/parts-render';
import { addGables, BUILDING_COLORS, vec as v } from '../render/building-kit';
import { buildingDetailFor, distanceToSphere, type BuildingDetail } from './building-lod';

export interface FarShellSpec {
  /** Grundriss (m): Breite entlang x, Tiefe entlang z. */
  readonly width: number;
  readonly depth: number;
  /** Sockel unter dem Gelände (m) und seine Farbe, damit am Hang keine Lücke klafft. */
  readonly foundation: number;
  readonly foundationColor: number;
  /** Wandbänder von unten nach oben (Höhe in m, Farbe); alle haben den Grundriss `width` × `depth`. */
  readonly bands: readonly { readonly height: number; readonly color: number }[];
  readonly roof:
    | { readonly kind: 'gabled'; readonly overhang: number; readonly rise: number; readonly gableColor: number }
    | { readonly kind: 'flat'; readonly overhang: number; readonly thickness: number; readonly color: number }
    /** Kein eigenes Dach: `extra` zeichnet es (Gipfelrestaurant mit auskragendem Vordach). */
    | { readonly kind: 'none' };
}

/** Kasten mit Dach als eine Geometrie mit Scheitelpunktfarben; `extra` darf weitere Teile (Veranda, Terrasse) ergänzen. */
export function buildFarShell(spec: FarShellSpec, extra?: (solid: PartBuilder, wallTop: number) => void): THREE.BufferGeometry {
  const solid = new PartBuilder();
  const { width, depth, foundation } = spec;
  solid.box(v(0, -foundation / 2 - 0.3, 0), v(width + 0.2, foundation, depth + 0.2), 0, spec.foundationColor);
  let y = 0;
  for (const band of spec.bands) {
    solid.box(v(0, y + band.height / 2, 0), v(width, band.height, depth), 0, band.color);
    y += band.height;
  }
  const wallTop = y;
  const roof = spec.roof;
  if (roof.kind === 'gabled') {
    addGables(solid, { width, span: depth, rise: roof.rise, wallTop }, roof.gableColor);
    const halfSpan = depth / 2 + roof.overhang;
    const pitch = Math.atan2(roof.rise + 0.1, halfSpan);
    const slopeLength = Math.hypot(halfSpan, roof.rise + 0.1);
    const roofWidth = width + 2 * roof.overhang + 0.4;
    const cy = wallTop + (roof.rise + 0.1) / 2 + 0.05;
    for (const sz of [-1, 1]) {
      const cz = (sz * halfSpan) / 2;
      solid.box(v(0, cy, cz), v(roofWidth, 0.3, slopeLength), 0, BUILDING_COLORS.roof, sz * pitch);
      solid.box(v(0, cy + 0.2, cz * 0.93), v(roofWidth - 1.8, 0.22, slopeLength - 1.3), 0, BUILDING_COLORS.snow, sz * pitch);
    }
  } else if (roof.kind === 'flat') {
    solid.box(v(0, wallTop + 0.15, 0), v(width + 2 * roof.overhang, roof.thickness, depth + 2 * roof.overhang), 0, roof.color);
    solid.box(v(0, wallTop + roof.thickness + 0.1, 0), v(width - 0.9, 0.2, depth - 0.9), 0, BUILDING_COLORS.snow);
  }
  extra?.(solid, wallTop);
  return solid.build();
}

/** Ein Gebäude in der Sammelstufe (`FarBatch`): Umschalten, Geometrie tauschen, abmelden. */
export interface FarMember {
  /** Fernstufe an oder aus: nur Gebäude mit `true` werden mitgezeichnet. */
  setActive(on: boolean): void;
  /** Tauscht die Geometrie des Fernkastens (Hotel: Stockwerke). */
  setGeometry(geometry: THREE.BufferGeometry | undefined): void;
  /** Meldet das Gebäude ab (Abriss, Neuzeichnen). */
  remove(): void;
}

interface FarEntry {
  readonly group: THREE.Object3D;
  geometry: THREE.BufferGeometry | undefined;
  active: boolean;
  /** Erster Eckpunkt und Zahl der Eckpunkte im Sammelmesh (nur nach `flush` gültig). */
  start: number;
  count: number;
}

/**
 * Sammelmesh der Fernstufen einer Gebäudeart (G0: höchstens ein Zeichenaufruf statt einem je Gebäude; in der Ich-Sicht liegen
 * 40 und mehr ferne Gebäude im Bild). Alle angemeldeten Fernkästen stehen einmal in Weltlage in einer Geometrie; eine Indexliste
 * bestimmt, welche davon gezeichnet werden (nur die Gebäude in der Fernstufe). Neu gebaut wird die Geometrie nur, wenn sich die
 * Anmeldungen oder Geometrien ändern, die Indexliste nur, wenn ein Gebäude die Stufe wechselt. Das Mesh nutzt das Material der
 * Nahstufe mit (kein neues Material), wirft keinen Schatten und gehört nicht in die Gebäudegruppen (kein `markShadows`).
 * `flush` einmal je Bild nach allen `setActive`-Aufrufen.
 */
export class FarBatch {
  readonly mesh: THREE.Mesh;
  private readonly entries = new Set<FarEntry>();
  private structureDirty = false;
  private indexDirty = false;
  private activeVertices = 0;

  constructor(name: string, material: THREE.Material) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.name = name;
    this.mesh.userData.noShadow = true;
    this.mesh.visible = false;
  }

  /** Meldet ein Gebäude an; `group` liefert die Weltlage (Position, Drehung, Maßstab) zum Zeitpunkt von `flush`. */
  add(group: THREE.Object3D, geometry?: THREE.BufferGeometry): FarMember {
    const entry: FarEntry = { group, geometry, active: false, start: 0, count: 0 };
    this.entries.add(entry);
    if (geometry) this.structureDirty = true;
    return {
      setActive: (on) => {
        if (entry.active === on) return;
        entry.active = on;
        this.indexDirty = true;
      },
      setGeometry: (next) => {
        if (entry.geometry === next) return;
        entry.geometry = next;
        this.structureDirty = true;
      },
      remove: () => {
        if (!this.entries.delete(entry)) return;
        if (entry.geometry) this.structureDirty = true;
      },
    };
  }

  /** Zahl der Gebäude, die gerade in der Fernstufe gezeichnet werden. */
  get activeCount(): number {
    let n = 0;
    for (const entry of this.entries) if (entry.active && entry.geometry) n++;
    return n;
  }

  /** Gleicht Geometrie und Indexliste mit den Anmeldungen ab (billig, wenn sich nichts geändert hat). */
  flush(): void {
    if (this.structureDirty) {
      this.rebuildGeometry();
      this.structureDirty = false;
      this.indexDirty = true;
    }
    if (this.indexDirty) {
      this.rebuildIndex();
      this.indexDirty = false;
    }
  }

  private rebuildGeometry(): void {
    const parts: THREE.BufferGeometry[] = [];
    let vertices = 0;
    for (const entry of this.entries) {
      entry.start = vertices;
      entry.count = 0;
      if (!entry.geometry) continue;
      entry.group.updateWorldMatrix(true, false);
      const world = entry.geometry.clone().applyMatrix4(entry.group.matrixWorld);
      entry.count = world.getAttribute('position').count;
      vertices += entry.count;
      parts.push(world);
    }
    const old = this.mesh.geometry;
    this.mesh.geometry = (parts.length > 0 ? mergeGeometries(parts, false) : null) ?? new THREE.BufferGeometry();
    old.dispose();
    for (const part of parts) part.dispose();
    // Feste Hüllkugel um alle Kästen (die Indexliste ändert sich, die Kugel nicht).
    this.mesh.geometry.computeBoundingSphere();
  }

  private rebuildIndex(): void {
    const geometry = this.mesh.geometry;
    let total = 0;
    for (const entry of this.entries) if (entry.active && entry.geometry) total += entry.count;
    this.activeVertices = total;
    if (total === 0 || !geometry.getAttribute('position')) {
      this.mesh.visible = false;
      geometry.setDrawRange(0, 0);
      return;
    }
    const capacity = geometry.getAttribute('position').count;
    let index = geometry.getIndex();
    if (!index || index.count !== capacity) {
      index = new THREE.BufferAttribute(new Uint32Array(capacity), 1);
      geometry.setIndex(index);
    }
    const data = index.array as Uint32Array;
    let at = 0;
    for (const entry of this.entries) {
      if (!entry.active || !entry.geometry) continue;
      for (let i = 0; i < entry.count; i++) data[at++] = entry.start + i;
    }
    index.needsUpdate = true;
    geometry.setDrawRange(0, total);
    this.mesh.visible = true;
  }

  /** Eckpunkte, die im letzten Bild gezeichnet werden (Tests und Messung). */
  get drawnVertices(): number {
    return this.activeVertices;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.entries.clear();
  }
}

/** Schaltet ein Gebäude (Gruppe) zwischen Nahstufe (alle Kinder) und Fernstufe (Kasten in der Sammelstufe) um. */
export interface BuildingLod {
  /** Kamerastandort; wählt die Stufe nach `buildingNearRange` des Grafikprofils. Ohne Aufruf bleibt die Nahstufe. */
  setViewpoint(x: number, y: number, z: number): void;
  /** Tauscht die Geometrie des Fernkastens (Hotel: Stockwerke). */
  setFarGeometry(geometry: THREE.BufferGeometry): void;
  detail(): BuildingDetail;
  /** Meldet den Fernkasten bei der Sammelstufe ab. */
  dispose(): void;
}

/**
 * Bereitet den Fernkasten für `group` vor und liefert die Umschaltung. Alle Kinder der Gruppe gelten als Nahstufe (auch später
 * ergänzte, wie die Raupen der Garage); der Fernkasten zählt in `batch` mit. Mittelpunkt der Hüllkugel: Gruppenposition plus
 * `centerY`, Radius `radius` (m).
 */
export function createBuildingLod(group: THREE.Group, batch: FarBatch, radius: number, centerY: number, farGeometry?: THREE.BufferGeometry): BuildingLod {
  const member = batch.add(group, farGeometry);
  const center = new THREE.Vector3();
  const point = new THREE.Vector3();
  let level: BuildingDetail = 'near';
  const apply = (): void => {
    member.setActive(level === 'far');
    for (const child of group.children) child.visible = level === 'near';
  };
  return {
    setViewpoint(x, y, z) {
      center.set(group.position.x, group.position.y + centerY, group.position.z);
      point.set(x, y, z);
      const next = buildingDetailFor(distanceToSphere(point, center, radius), qualityProfile(getSettings().quality).buildingNearRange, level);
      if (next === level) return;
      level = next;
      apply();
    },
    setFarGeometry(geometry) {
      member.setGeometry(geometry);
    },
    detail: () => level,
    dispose() {
      member.remove();
    },
  };
}
