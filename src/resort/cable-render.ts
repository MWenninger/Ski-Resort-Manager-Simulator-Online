// Seile der Lifte (Darstellung): echte Dicke (Zentimeter), aber mit einer Mindestbreite auf dem Bildschirm. Ein Seil von
// 5 cm wäre aus der Vogelperspektive unsichtbar; der Scheitelpunkt-Shader verbreitert den Querschnitt je Bild so weit, dass er
// mindestens `CABLE_MIN_PX` Bildpunkte breit ist (nah bleibt es bei der echten Dicke). Die Geometrie trägt je Eckpunkt die
// Mittellinie (`position`) und den Versatz zur Kante (`cableOffset`); der Dunst kommt über die Materialfabrik (`createSurfaceMaterial`).
import * as THREE from 'three';
import { createSurfaceMaterial } from '../render/surface-material';

/** Mindestbreite eines Seils auf dem Bildschirm (CSS-Pixel). */
export const CABLE_MIN_PX = 1.5;

/** Verbreiterungsfaktor des Querschnitts im Abstand `distance` (Referenz des Shaders in TypeScript, Test `cable-render.test.ts`). */
export function cableWidenFactor(thickness: number, distance: number, viewportHeightPx: number, projectionScaleY: number, minPx = CABLE_MIN_PX): number {
  const worldPerPixel = (Math.abs(distance) * 2) / (projectionScaleY * viewportHeightPx);
  return Math.max(1, (minPx * worldPerPixel) / thickness);
}

/** Gemeinsame Uniformen aller Seile (Bildhöhe wird je Bild vom Zeichenaufruf gesetzt). */
export interface CableUniforms {
  uCablePx: { value: number };
  uCableViewportHeight: { value: number };
}

export function createCableUniforms(): CableUniforms {
  return { uCablePx: { value: CABLE_MIN_PX }, uCableViewportHeight: { value: 800 } };
}

/** Seil-Material: Scheitelpunktfarben, Lambert, Dunst (Fabrik), Mindestbreite im Shader. */
export function createCableMaterial(uniforms: CableUniforms): THREE.MeshLambertMaterial {
  // Die Fabrik hängt den Dunst zuerst ein; der Seil-Shader läuft danach auf dem Ergebnis (er ersetzt nur `begin_vertex` und
  // ergänzt hinter `common`), der Programm-Schlüssel bekommt eine eigene Endung.
  const material = createSurfaceMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const atmosphere = material.onBeforeCompile;
  const atmosphereKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    atmosphere.call(material, shader, renderer);
    shader.uniforms.uCablePx = uniforms.uCablePx;
    shader.uniforms.uCableViewportHeight = uniforms.uCableViewportHeight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 cableOffset;\nuniform float uCablePx;\nuniform float uCableViewportHeight;')
      .replace(
        '#include <begin_vertex>',
        `vec4 cableCenterView = modelViewMatrix * vec4( position, 1.0 );
float cableWorldPerPixel = abs( cableCenterView.z ) * 2.0 / ( projectionMatrix[ 1 ][ 1 ] * uCableViewportHeight );
float cableRadius = max( length( cableOffset ), 1e-4 );
vec3 transformed = position + cableOffset * max( 1.0, uCablePx * cableWorldPerPixel / ( 2.0 * cableRadius ) );`,
      );
  };
  material.customProgramCacheKey = () => `${atmosphereKey}|lift-cable-min-px`;
  return material;
}

/** Ein Seil als Folge von Punkten: vierseitiger Schlauch (8 Dreiecke je Abschnitt) mit dem halben Durchmesser `thickness / 2`. */
export function appendCable(points: readonly THREE.Vector3[], thickness: number, color: number, out: CableGeometryData): void {
  const radius = thickness / 2;
  const tint = new THREE.Color(color);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const dir = b.clone().sub(a);
    if (dir.lengthSq() < 1e-9) continue;
    dir.normalize();
    const side = new THREE.Vector3().crossVectors(dir, Math.abs(dir.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(side, dir).normalize();
    const base = out.positions.length / 3;
    for (const end of [a, b]) {
      for (let k = 0; k < 4; k++) {
        const angle = (k * Math.PI) / 2;
        const normal = side.clone().multiplyScalar(Math.cos(angle)).add(up.clone().multiplyScalar(Math.sin(angle)));
        out.positions.push(end.x, end.y, end.z);
        out.offsets.push(normal.x * radius, normal.y * radius, normal.z * radius);
        out.normals.push(normal.x, normal.y, normal.z);
        out.colors.push(tint.r, tint.g, tint.b);
      }
    }
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      out.indices.push(base + k, base + n, base + 4 + k, base + n, base + 4 + n, base + 4 + k);
    }
  }
}

/** Sammelbehälter der Seil-Geometrie (siehe `appendCable`). */
export interface CableGeometryData {
  positions: number[];
  offsets: number[];
  normals: number[];
  colors: number[];
  indices: number[];
}

export function createCableData(): CableGeometryData {
  return { positions: [], offsets: [], normals: [], colors: [], indices: [] };
}

export function buildCableGeometry(data: CableGeometryData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
  geometry.setAttribute('cableOffset', new THREE.Float32BufferAttribute(data.offsets, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(data.colors, 3));
  geometry.setIndex(data.indices);
  return geometry;
}

/** Seil-Mesh: setzt vor jedem Zeichnen die Bildhöhe für die Mindestbreite; wirft keinen Schatten (die Mittellinie hat keine Breite). */
export function createCableMesh(geometry: THREE.BufferGeometry, material: THREE.Material, uniforms: CableUniforms): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'cables';
  const size = new THREE.Vector2();
  mesh.onBeforeRender = (renderer) => {
    renderer.getSize(size);
    uniforms.uCableViewportHeight.value = Math.max(1, size.y);
  };
  return mesh;
}
