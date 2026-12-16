// Instanzpool der Gäste-Figuren: Low-Poly-Figuren als InstancedMesh (Jacke, Kopf, Ski), sitzende Figuren
// (Fahrende im Sessel) in eigenen Meshes, weit entfernte Gäste als Punkte (THREE.Points, Farbe nach Können, Nebel wirkt).
// Zwei Figurenstufen (W1L-e): volle Figur (~150 Dreiecke) nur nah (`guestFullRange`), dahinter bis zur Figurenreichweite eine
// einfache Figur (~40 Dreiecke, `buildSimple…`), je Stufe stehend und sitzend eigene Meshes (vier Mesh-Gruppen, drei Teile je
// Gruppe). Die Figuren werfen keinen Schatten (`castShadow` bleibt aus).
// Der Pool wächst mit `begin(needed, seatedNeeded)` (Verdoppeln ab `START_CAPACITY`); `put` schreibt nie über die Kapazität
// hinaus: Überzählige Figuren werden verworfen und in `stats.dropped` gezählt; die Kapazität gilt je Mesh-Gruppe.
// Stufenwahl nach Kameraabstand: lod.ts.
// Die Figuren haben echte Größe (1,8 m, `FIGURE_SCALE`); damit sie in der Strategieansicht lesbar bleiben, wachsen sie ab
// dem Referenzabstand mit dem Kameraabstand (`scaleByDistance`, mindestens ~12 Bildpunkte hoch): stehende um die Füße, sitzende
// um das Gesäß auf dem Polster. Punkte haben eine Mindestgröße in Bildpunkten (Shader-Klemme).
import * as THREE from 'three';
import { installAtmosphere } from '../render/atmosphere';
import { FIGURE_SCALE, SEAT_CUSHION_HEIGHT } from '../core/station-layout';
import {
  GUEST_HEIGHT_M,
  GUEST_K_MAX,
  GUEST_MIN_PX,
  referenceDistanceFromProjection,
  scaleByDistance,
  VEHICLE_K_MAX,
} from '../render/scale-by-distance';
import type { SkillLevel } from '../core/state';
import {
  buildFigureGeometry,
  buildSeatedFigureGeometry,
  buildSimpleFigureGeometry,
  buildSimpleSeatedFigureGeometry,
  type FigureGeometry,
} from './figure';
import { guestDetail, guestFullRange } from './lod';
import type { PutFigure } from './emit-context';

export const START_CAPACITY = 256;
/** Kantenlänge (m) des Punkts eines fernen Gastes (Schulterbreite plus Ski ≈ 1 m); die Mindestgröße gilt in Bildpunkten. */
const DOT_SIZE = 1;
/** Mindestgröße eines Punkts auf dem Bildschirm (CSS-Pixel): echte 1 m wären schon ab ~600 m kleiner als ein Bildpunkt. */
export const MIN_DOT_PX = 4;
/**
 * In der Ich-Sicht (`FigureViewport.realScale`): Gäste und Punkte in echter Größe, Punkte höchstens so klein (CSS-Pixel). Die
 * 4-px-Punkte der Strategieansicht wirkten im weiten Sichtfeld als grobe bunte Klötze („in der Ferne verpixelt“).
 */
export const EYE_MIN_DOT_PX = 1.5;
/** Höhe des Punkts über den Füßen (m): Mitte der echten Figur; wächst mit der Vergrößerung `k` wie die Figur. */
const DOT_HEIGHT = GUEST_HEIGHT_M / 2;
/** Bildfläche ohne Angabe (Tests): Höhe in CSS-Pixeln und Pixelverhältnis. */
const DEFAULT_VIEWPORT_HEIGHT_PX = 900;
/** Jackenfarbe nach Können. */
const SKILL_COLOR: Record<SkillLevel, number> = {
  beginner: 0x2fb344,
  intermediate: 0x2f6fe0,
  expert: 0xe0342f,
};

/** Reichweiten der Stufen (m): bis `figure` Figur (davon nah die volle, `guestFullRange`), bis `dot` Punkt, darüber nichts. */
export interface FigureRanges {
  readonly figure: number;
  readonly dot: number;
}

/**
 * Zähler des letzten Bildes (`dropped`: wegen voller Kapazität verworfene Figuren und Punkte). `figures` und `seated` zählen
 * die vollen Figuren, `simple` und `seatedSimple` die einfachen (W1L-e); `capacity` und `seatedCapacity` gelten je Gruppe.
 */
export interface FigureStats {
  capacity: number;
  seatedCapacity: number;
  figures: number;
  seated: number;
  simple: number;
  seatedSimple: number;
  dots: number;
  dropped: number;
}

/** Bildfläche des Bildes: Höhe in CSS-Pixeln (für den Referenzabstand der Vergrößerung) und Pixelverhältnis (für die Punktgröße). */
export interface FigureViewport {
  readonly heightPx: number;
  readonly pixelRatio: number;
  /** Ich-Sicht: echte Größe (keine Vergrößerung mit dem Abstand) und kleinere Punkte (`EYE_MIN_DOT_PX`). */
  readonly realScale?: boolean;
}

export interface FigurePool {
  /**
   * Beginnt ein Bild: sorgt für Platz (`needed` Instanzen und Punkte, `seatedNeeded` sitzende), setzt die Zähler zurück und
   * legt den Referenzabstand `d0` der Vergrößerung aus Bildhöhe und Kamera-Projektion fest.
   */
  begin(needed: number, seatedNeeded: number, viewport?: FigureViewport): void;
  readonly put: PutFigure;
  /** Waagerechter Vortest: falsch, wenn (x, z) sicher jenseits der Punkt-Reichweite liegt (W1L-f). */
  readonly near: (x: number, z: number) => boolean;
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

/**
 * Schaltet in `PointsMaterial` eine Mindestgröße in Bildpunkten ein (nach Größendämpfung und vor Nebel): `uMinPointPx` in
 * Geräte-Pixeln. Gibt `false` zurück, wenn der Anker im Shader fehlt (dann bleibt die Größe unverändert).
 */
export function injectMinPointSize(
  shader: { vertexShader: string; uniforms: Record<string, THREE.IUniform> },
  minPixels: THREE.IUniform<number>,
): boolean {
  const anchor = '#include <logdepthbuf_vertex>';
  if (!shader.vertexShader.includes(anchor)) return false;
  shader.uniforms.uMinPointPx = minPixels;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nuniform float uMinPointPx;')
    .replace(anchor, `gl_PointSize = max( gl_PointSize, uMinPointPx );\n${anchor}`);
  return true;
}

export function createFigurePool(scene: THREE.Scene, camera: THREE.Camera, ranges: () => FigureRanges): FigurePool {
  const standingGeometry = buildFigureGeometry();
  // Sitzende Figuren (Fahrende im Sessel) in eigenen InstancedMeshes, gleiche Materialien; einfache Figuren ebenso.
  const seatedGeometry = buildSeatedFigureGeometry();
  const simpleGeometry = buildSimpleFigureGeometry();
  const simpleSeatedGeometry = buildSimpleSeatedFigureGeometry();
  const geometries: readonly FigureGeometry[] = [standingGeometry, seatedGeometry, simpleGeometry, simpleSeatedGeometry];
  const bodyMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  const headMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  const skiMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  const dotMaterial = new THREE.PointsMaterial({ size: DOT_SIZE, sizeAttenuation: true, vertexColors: true });
  // Mindestgröße der Punkte in Geräte-Pixeln, je Bild gesetzt (`begin`). Muss vor `installAtmosphere` gesetzt werden.
  const minPointPx: THREE.IUniform<number> = { value: MIN_DOT_PX };
  dotMaterial.onBeforeCompile = (shader) => {
    if (!injectMinPointSize(shader, minPointPx)) console.warn('figures-render: Anker für die Mindest-Punktgröße fehlt');
  };
  dotMaterial.customProgramCacheKey = () => 'guest-dots-min-size';
  installAtmosphere(bodyMaterial, 'surface');
  installAtmosphere(headMaterial, 'surface');
  installAtmosphere(skiMaterial, 'surface');
  installAtmosphere(dotMaterial, 'surface');

  const stats: FigureStats = { capacity: 0, seatedCapacity: 0, figures: 0, seated: 0, simple: 0, seatedSimple: 0, dots: 0, dropped: 0 };
  let meshes: THREE.InstancedMesh[] = [];
  let seatedMeshes: THREE.InstancedMesh[] = [];
  let simpleMeshes: THREE.InstancedMesh[] = [];
  let seatedSimpleMeshes: THREE.InstancedMesh[] = [];
  let dots: THREE.Points | null = null;
  let dotPositionAttribute: THREE.BufferAttribute | null = null;
  let dotColorAttribute: THREE.BufferAttribute | null = null;
  let dotPositions = new Float32Array(0);
  let dotColors = new Float32Array(0);
  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3(FIGURE_SCALE, FIGURE_SCALE, FIGURE_SCALE);
  /** Referenzabstand der Vergrößerung (m), je Bild aus `begin`. */
  let referenceDistance = Infinity;
  const up = new THREE.Vector3(0, 1, 0);
  const forward = new THREE.Vector3(0, 0, 1);
  const roll = new THREE.Quaternion();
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
  const makeMeshes = (figure: FigureGeometry, capacity: number, prefix: string): THREE.InstancedMesh[] => {
    const materials = [bodyMaterial, headMaterial, skiMaterial] as const;
    return [figure.body, figure.head, figure.ski].map((geometry, i) => {
      const mesh = new THREE.InstancedMesh(geometry, materials[i] ?? bodyMaterial, capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // Die Instanzen bewegen sich ständig; die Begrenzung würde veralten.
      mesh.frustumCulled = false;
      mesh.count = 0;
      // Name nur für die Render-Statistik (`app/render-stats.ts`, Gruppe „gaeste“).
      mesh.name = `guests-${prefix}-${['body', 'head', 'ski'][i] ?? i}`;
      scene.add(mesh);
      return mesh;
    });
  };

  const allocate = (needed: number): void => {
    const next = nextCapacity(stats.capacity, needed);
    if (next === stats.capacity) return;
    disposeMeshes(meshes);
    disposeMeshes(simpleMeshes);
    disposeDots();
    stats.capacity = next;
    meshes = makeMeshes(standingGeometry, next, 'standing');
    simpleMeshes = makeMeshes(simpleGeometry, next, 'standing-simple');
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
    dots.name = 'guests-dots';
    scene.add(dots);
  };

  const allocateSeated = (needed: number): void => {
    const next = nextCapacity(stats.seatedCapacity, needed);
    if (next === stats.seatedCapacity) return;
    disposeMeshes(seatedMeshes);
    disposeMeshes(seatedSimpleMeshes);
    stats.seatedCapacity = next;
    seatedMeshes = makeMeshes(seatedGeometry, next, 'seated');
    seatedSimpleMeshes = makeMeshes(simpleSeatedGeometry, next, 'seated-simple');
  };

  allocate(START_CAPACITY);
  allocateSeated(START_CAPACITY);

  const put: PutFigure = (x, y, z, heading, skill, seated = false, anchor, lean = 0) => {
    const cam = camera.position;
    const dx = x - cam.x;
    const dy = y - cam.y;
    const dz = z - cam.z;
    const range = ranges();
    const distanceSquared = dx * dx + dy * dy + dz * dz;
    const detail = guestDetail(distanceSquared, guestFullRange(range.figure), range.figure, range.dot);
    if (detail === 'off') return;
    // Sitzende mit Seilanker: Faktor aus dem Abstand des Ankers und mit der Obergrenze des Fahrzeugs, damit Sessel und Gäste
    // um denselben Punkt mit demselben `k` wachsen (B2a baut das Fahrzeug mit `VEHICLE_K_MAX`).
    const seatAnchor = seated ? anchor : undefined;
    let k: number;
    if (seatAnchor) {
      const ax = seatAnchor.x - cam.x;
      const ay = seatAnchor.y - cam.y;
      const az = seatAnchor.z - cam.z;
      k = scaleByDistance(Math.sqrt(ax * ax + ay * ay + az * az), referenceDistance, Math.min(GUEST_K_MAX, VEHICLE_K_MAX));
    } else {
      k = scaleByDistance(Math.sqrt(distanceSquared), referenceDistance, GUEST_K_MAX);
    }
    if (detail === 'dot') {
      if (stats.dots >= stats.capacity) {
        stats.dropped++;
        return;
      }
      // Gleiche Jackenfarbe wie die Figur (Instanzfarbe wird von three.js ebenso in den Arbeitsfarbraum gewandelt).
      color.setHex(SKILL_COLOR[skill]);
      const o = stats.dots * 3;
      dotPositions[o] = x;
      dotPositions[o + 1] = y + DOT_HEIGHT * k;
      dotPositions[o + 2] = z;
      dotColors[o] = color.r;
      dotColors[o + 1] = color.g;
      dotColors[o + 2] = color.b;
      stats.dots++;
      return;
    }
    const simple = detail === 'simple';
    const used = seated ? (simple ? stats.seatedSimple : stats.seated) : simple ? stats.simple : stats.figures;
    if (used >= (seated ? stats.seatedCapacity : stats.capacity)) {
      stats.dropped++;
      return;
    }
    const group = seated ? (simple ? seatedSimpleMeshes : seatedMeshes) : simple ? simpleMeshes : meshes;
    const [body, head, ski] = group;
    if (!body || !head || !ski) return;
    // Stehend: Vergrößerung um die Füße (Ursprung). Sitzend mit Seilanker: um den Anker (wie das Fahrzeug); ohne
    // Anker um das Gesäß auf dem Polster (`SEAT_CUSHION_HEIGHT` über dem Sitzpunkt).
    scale.setScalar(FIGURE_SCALE * k);
    if (seatAnchor) {
      // Skalierung um den Seilanker: Ursprung (Sitzpunkt) wandert mit dem Fahrzeug nach unten und seitlich weg.
      position.set(seatAnchor.x + (x - seatAnchor.x) * k, seatAnchor.y + (y - seatAnchor.y) * k, seatAnchor.z + (z - seatAnchor.z) * k);
    } else {
      position.set(x, seated ? y + SEAT_CUSHION_HEIGHT * (1 - k) : y, z);
    }
    rotation.setFromAxisAngle(up, heading);
    // Kurvenlage: Drehung um die Längsachse (lokal +z) nach der Blickrichtung; positiv neigt die Figur nach rechts.
    if (lean !== 0) rotation.multiply(roll.setFromAxisAngle(forward, lean));
    matrix.compose(position, rotation, scale);
    body.setMatrixAt(used, matrix);
    head.setMatrixAt(used, matrix);
    ski.setMatrixAt(used, matrix);
    body.setColorAt(used, color.setHex(SKILL_COLOR[skill]));
    if (seated) {
      if (simple) stats.seatedSimple++;
      else stats.seated++;
    } else if (simple) stats.simple++;
    else stats.figures++;
  };

  /** Setzt Anzahl und Änderungsmarke einer Mesh-Gruppe (Körper, Kopf, Ski). */
  const finishGroup = (group: readonly THREE.InstancedMesh[], count: number): void => {
    for (const mesh of group) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    }
    const body = group[0];
    if (body?.instanceColor) body.instanceColor.needsUpdate = true;
  };

  return {
    begin(needed, seatedNeeded, viewport) {
      const heightPx = viewport?.heightPx ?? DEFAULT_VIEWPORT_HEIGHT_PX;
      // `projectionMatrix.elements[5]` = 1 / tan(fov / 2); wird gelesen, nie verändert (die Kamera pflegt die Sitzung).
      const projectionScaleY = camera.projectionMatrix.elements[5] ?? 0;
      const realScale = viewport?.realScale === true;
      referenceDistance = realScale ? Infinity : referenceDistanceFromProjection(GUEST_HEIGHT_M, heightPx, projectionScaleY, GUEST_MIN_PX);
      minPointPx.value = (realScale ? EYE_MIN_DOT_PX : MIN_DOT_PX) * (viewport?.pixelRatio ?? 1);
      allocate(needed);
      allocateSeated(seatedNeeded);
      stats.figures = 0;
      stats.seated = 0;
      stats.simple = 0;
      stats.seatedSimple = 0;
      stats.dots = 0;
      stats.dropped = 0;
    },
    put,
    near(x, z) {
      const dx = x - camera.position.x;
      const dz = z - camera.position.z;
      const dot = ranges().dot;
      return dx * dx + dz * dz <= dot * dot;
    },
    end() {
      finishGroup(meshes, stats.figures);
      finishGroup(simpleMeshes, stats.simple);
      finishGroup(seatedMeshes, stats.seated);
      finishGroup(seatedSimpleMeshes, stats.seatedSimple);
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
      disposeMeshes(simpleMeshes);
      simpleMeshes = [];
      disposeMeshes(seatedSimpleMeshes);
      seatedSimpleMeshes = [];
      disposeDots();
      for (const figure of geometries) {
        figure.body.dispose();
        figure.head.dispose();
        figure.ski.dispose();
      }
      bodyMaterial.dispose();
      headMaterial.dispose();
      skiMaterial.dispose();
      dotMaterial.dispose();
    },
  };
}
