// Fernstufe der Gebäude: ein Kasten mit Dach statt des vollen Modells. Gleicher Grundriss, gleiche Höhen und gleiche
// Farben wie die Nahstufe (kein Springen der Größe), Fenster und Kleinteile weggelassen. Das Mesh nutzt das Material der
// Nahstufe mit, es entsteht kein neues Material; die Nahstufe verdeckt es, sobald sie sichtbar ist (höchstens so viele
// Zeichenaufrufe wie vorher). Die Fernstufe wirft keinen Schatten (`userData.noShadow`).
import * as THREE from 'three';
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

/** Schaltet ein Gebäude (Gruppe) zwischen Nahstufe (alle Kinder) und Fernstufe (ein Kasten) um. */
export interface BuildingLod {
  /** Kamerastandort; wählt die Stufe nach `buildingNearRange` des Grafikprofils. Ohne Aufruf bleibt die Nahstufe. */
  setViewpoint(x: number, y: number, z: number): void;
  /** Tauscht die Geometrie des Fernkastens (Hotel: Stockwerke). */
  setFarGeometry(geometry: THREE.BufferGeometry): void;
  detail(): BuildingDetail;
}

/**
 * Bereitet den Fernkasten für `group` vor und liefert die Umschaltung. Alle übrigen Kinder der Gruppe gelten als Nahstufe (auch später
 * ergänzte, wie die Raupen der Garage). Mittelpunkt der Hüllkugel: Gruppenposition plus `centerY`, Radius `radius` (m).
 */
export function createBuildingLod(group: THREE.Group, material: THREE.Material, radius: number, centerY: number, farGeometry?: THREE.BufferGeometry): BuildingLod {
  const far = new THREE.Mesh(farGeometry, material);
  far.name = 'building-far';
  far.userData.noShadow = true;
  far.visible = false;
  // Der Kasten hängt erst an der Gruppe, wenn er zum ersten Mal gebraucht wird: nahe Gebäude behalten genau ihre bisherigen Kinder.
  const center = new THREE.Vector3();
  const point = new THREE.Vector3();
  let level: BuildingDetail = 'near';
  const apply = (): void => {
    if (level === 'far' && !far.parent) group.add(far);
    far.visible = level === 'far';
    for (const child of group.children) if (child !== far) child.visible = level === 'near';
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
      far.geometry = geometry;
    },
    detail: () => level,
  };
}
