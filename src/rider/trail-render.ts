// Skispuren des Fahrmodus (Zeichendatei): Ringpuffer der letzten Spurpunkte (Rechnung in `trail-math.ts`), ein
// Netz mit festem Puffer für alle Stufen (`TRAIL_MAX_SAMPLES` Plätze), je Platz vier Streifen (acht Eckpunkte). Pro neuem Spurpunkt
// werden nur dessen Eckpunkte und die zwei betroffenen Indexblöcke geschrieben, das Verblassen mit Weg und Zeit gedrosselt (4 ×
// je Sekunde Anzeigezeit) in die Vertexfarben. Beim Carven zwei scharfe, schmale Linien je Ski, beim Rutschen (Bremsen, Pflug,
// Überdrehen; `ski-state.ts`) ein breites, weiches, flaches Band; im Tiefschnee tiefer, breiter, dunkler. Keine Spur auf Fels und
// auf Straße/Parkplatz (`snow-cover.ts`). Material aus `render/surface-material.ts` (Atmosphäre-Baustein). Reine Darstellung.
// Nichts wird je Bild zugeteilt: Querschnitt und Probe benutzen feste Puffer.
// Dasselbe Netz trägt vorn einen kleinen Ring Stockabdrücke (`pole-marks.ts`), ohne zusätzlichen Zeichenaufruf.
import * as THREE from 'three';
import { qualityProfile, type Quality } from '../app/settings';
import { createSurfaceMaterial, decalOffset } from '../render/surface-material';
import { riderSpeed, type RiderState } from './physics';
import { isPowder } from './snow';
import { onSnow, type RoadMask } from './snow-cover';
import { skidTarget, smoothSkid } from './ski-state';
import { createPoleMark, PoleMarkTracker, POLE_MARK_ALPHA, POLE_MARK_MAX, POLE_MARK_SLOTS, POLE_MARK_WIDTH, type PoleMark } from './pole-marks';
import type { HeightSampler } from './surface';
import {
  isRecording,
  lifeFade,
  trailConfig,
  trailFade,
  trailProfile,
  trailTint,
  TrailRing,
  TRAIL_MAX_SAMPLES,
  TRAIL_PROFILE_VERTS,
  TRAIL_STRIPS,
  type TrailConfig,
  type TrailSample,
} from './trail-math';

/** Höhe der Spur über der gezeichneten Fläche (m), zusätzlich zum Polygon-Versatz gegen Z-Kampf. */
export const TRAIL_LIFT = 0.04;
/** Indizes je Ringplatz: vier Streifen × zwei Dreiecke. */
const INDICES_PER_SLOT = TRAIL_STRIPS * 6;
/** Abstand (s Anzeigezeit) der Farb-Auffrischung für das Verblassen. */
const COLOR_REFRESH = 0.25;
/**
 * Stockabdrücke liegen als Viereck-Ring HINTER den Spurplätzen der Stufe im selben Netz (kein zusätzlicher Zeichenaufruf): die
 * Eckpunkte ab `capacity × 8`, die Indizes ab `capacity × 24` (Plätze der Spur bleiben unverändert).
 */
const MARK_VERTS = POLE_MARK_MAX * 4;
const MARK_INDICES = POLE_MARK_MAX * 6;

export interface Trail {
  /** Zeichnet bei Bedarf einen neuen Spurpunkt und frischt das Verblassen auf (ein Aufruf je Bild). */
  update(state: RiderState, frameSeconds: number): void;
  /** Leert die Spur (z. B. nach Rücksetzen oder Lift). */
  reset(): void;
  setVisible(on: boolean): void;
  dispose(): void;
  /** Für Tests und Anzeigen: Zahl der Spurpunkte im Ring und das Netz. */
  readonly sampleCount: () => number;
  readonly mesh: THREE.Mesh;
}

export function createTrail(scene: THREE.Scene, heightAt: HeightSampler, getQuality: () => Quality, road: RoadMask | null = null): Trail {
  const ring = new TrailRing(TRAIL_MAX_SAMPLES, 0);
  const verts = TRAIL_MAX_SAMPLES * TRAIL_PROFILE_VERTS + MARK_VERTS;
  const positions = new Float32Array(verts * 3);
  const colors = new Float32Array(verts * 4);
  const baseAlpha = new Float32Array(verts);
  const normals = new Float32Array(verts * 3);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  const indices = new Uint16Array(TRAIL_MAX_SAMPLES * INDICES_PER_SLOT + MARK_INDICES);
  const positionAttribute = new THREE.BufferAttribute(positions, 3);
  const colorAttribute = new THREE.BufferAttribute(colors, 4);
  const indexAttribute = new THREE.BufferAttribute(indices, 1);
  for (const attribute of [positionAttribute, colorAttribute, indexAttribute]) attribute.setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positionAttribute);
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', colorAttribute);
  geometry.setIndex(indexAttribute);
  geometry.setDrawRange(0, 0);
  // Die Hüllkugel würde nie nachgeführt: die Spur wird immer gezeichnet. Versatz 10 liegt über allen Pistenebenen (W2a:
  // `PISTE_OFFSET_BASE` 2 + `PISTE_LAYERS` 8 in `resort/piste-render.ts`; Zeichendateien fremder Module lesen einander nicht).
  const material = createSurfaceMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false, ...decalOffset(10) });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = 'rider-trail';
  scene.add(mesh);

  let config: TrailConfig = trailConfig('low', 0);
  let lastQuality: Quality | null = null;
  let broken = true;
  let visible = true;
  /** Anzeigezeit seit dem letzten Leeren (s) und seit der letzten Farb-Auffrischung. */
  let clock = 0;
  let sinceRefresh = 0;
  /** Geglätteter Rutschwert 0 … 1. */
  let skid = 0;
  /** Geglättetes Bremsen (Ski quer) 0 … 1: breites Rutschband. */
  let brake = 0;
  /** Wiederverwendete Puffer: Probe des Spurpunkts, Querschnitt, Grundfarbe. */
  const sample: TrailSample = { x: 0, z: 0, heading: 0, powder: 0, skid: 0, brake: 0, time: 0 };
  const poleMarks = new PoleMarkTracker();
  const poleMark: PoleMark = createPoleMark();
  /** Ring der Stockabdrücke: nächster Platz, Zahl belegter Plätze, Geburtszeit je Platz (Anzeigezeit). */
  let markHead = 0;
  let markCount = 0;
  /** Erster Eckpunkt und erster Index der Abdrücke (hinter dem Spurring der Stufe). */
  let markVertBase = 0;
  let markIndexBase = 0;
  const markBorn = new Float64Array(POLE_MARK_MAX);
  const lateral = new Float32Array(TRAIL_PROFILE_VERTS);
  const profileAlpha = new Float32Array(TRAIL_PROFILE_VERTS);
  const tint = new Float32Array(3);

  /** Schreibt die Dreiecke des Bandes zwischen `slot` und seinem Vorgänger (oder Nullen, wenn dort kein Band besteht). */
  function writeIndices(slot: number): void {
    const o = slot * INDICES_PER_SLOT;
    if (!ring.segmentActive(slot)) {
      indices.fill(0, o, o + INDICES_PER_SLOT);
      return;
    }
    const prev = ring.previousSlot(slot) * TRAIL_PROFILE_VERTS;
    const cur = slot * TRAIL_PROFILE_VERTS;
    let k = o;
    // Je Streifen (zwei Eckpunkte a, b) ein Viereck zum Vorgänger, als zwei Dreiecke.
    for (let strip = 0; strip < TRAIL_STRIPS; strip++) {
      const a = strip * 2;
      const b = a + 1;
      indices[k++] = prev + a;
      indices[k++] = prev + b;
      indices[k++] = cur + a;
      indices[k++] = prev + b;
      indices[k++] = cur + b;
      indices[k++] = cur + a;
    }
  }

  /** Sichtbarkeit des Platzes nach Weg zurück und Alter. */
  function slotFade(slot: number): number {
    return trailFade(ring.age(slot), config.length) * lifeFade(clock - ring.born[slot]!);
  }

  /** Alpha der acht Eckpunkte eines Platzes aus Grunddeckkraft × Sichtbarkeit (die Farbe selbst ändert sich nicht). */
  function writeAlpha(slot: number, fade: number): void {
    for (let v = 0; v < TRAIL_PROFILE_VERTS; v++) {
      const i = slot * TRAIL_PROFILE_VERTS + v;
      colors[i * 4 + 3] = baseAlpha[i]! * fade;
    }
  }

  /** Verblassen aller belegten Plätze neu in die Vertexfarben schreiben. */
  function refreshFade(): void {
    for (let slot = 0; slot < ring.capacity; slot++) if (ring.isFilled(slot)) writeAlpha(slot, slotFade(slot));
    for (let m = 0; m < markCount; m++) {
      const fade = lifeFade(clock - markBorn[m]!);
      for (let v = 0; v < 4; v++) colors[(markVertBase + m * 4 + v) * 4 + 3] = POLE_MARK_ALPHA * fade;
    }
    colorAttribute.needsUpdate = true;
  }

  /** Eckpunkte, Grunddeckkraft und Farbe eines neuen Spurpunkts. */
  function writeSlot(slot: number): void {
    const cx = ring.x[slot]!;
    const cz = ring.z[slot]!;
    const heading = ring.heading[slot]!;
    // „Rechts“ ist die Seite, zu der man bei wachsendem Winkel dreht: (−sin h, cos h).
    const rx = -Math.sin(heading);
    const rz = Math.cos(heading);
    trailProfile(ring.powder[slot]!, ring.skid[slot]!, lateral, profileAlpha, ring.brake[slot]!);
    trailTint(ring.powder[slot]!, tint);
    for (let v = 0; v < TRAIL_PROFILE_VERTS; v++) {
      const i = slot * TRAIL_PROFILE_VERTS + v;
      const x = cx + rx * lateral[v]!;
      const z = cz + rz * lateral[v]!;
      positions[i * 3] = x;
      positions[i * 3 + 1] = heightAt(x, z) + TRAIL_LIFT;
      positions[i * 3 + 2] = z;
      baseAlpha[i] = profileAlpha[v]!;
      colors[i * 4] = tint[0]!;
      colors[i * 4 + 1] = tint[1]!;
      colors[i * 4 + 2] = tint[2]!;
    }
    writeAlpha(slot, 1);
  }

  /** Schreibt einen Stockabdruck in den Ring: Viereck von der Spitze nach hinten (Schleifstreifen), Breite `POLE_MARK_WIDTH`. */
  function writeMark(mark: PoleMark, capacity: number): void {
    const m = markHead;
    markHead = (markHead + 1) % capacity;
    markCount = Math.min(capacity, markCount + 1);
    markBorn[m] = clock;
    const fx = Math.cos(mark.heading);
    const fz = Math.sin(mark.heading);
    const rx = -fz;
    const rz = fx;
    const half = POLE_MARK_WIDTH / 2;
    for (let v = 0; v < 4; v++) {
      // Ecken: 0/1 an der Spitze (links/rechts), 2/3 hinten.
      const back = v < 2 ? 0 : mark.length;
      const sideOffset = v % 2 === 0 ? -half : half;
      const x = mark.x - fx * back + rx * sideOffset;
      const z = mark.z - fz * back + rz * sideOffset;
      const i = markVertBase + m * 4 + v;
      positions[i * 3] = x;
      positions[i * 3 + 1] = heightAt(x, z) + TRAIL_LIFT;
      positions[i * 3 + 2] = z;
      colors[i * 4] = tint[0]!;
      colors[i * 4 + 1] = tint[1]!;
      colors[i * 4 + 2] = tint[2]!;
      colors[i * 4 + 3] = POLE_MARK_ALPHA;
    }
    const o = markIndexBase + m * 6;
    const base = markVertBase + m * 4;
    indices[o] = base;
    indices[o + 1] = base + 1;
    indices[o + 2] = base + 2;
    indices[o + 3] = base + 1;
    indices[o + 4] = base + 3;
    indices[o + 5] = base + 2;
    markChanged();
  }

  function markChanged(): void {
    positionAttribute.needsUpdate = true;
    colorAttribute.needsUpdate = true;
    indexAttribute.needsUpdate = true;
  }

  function applyConfig(quality: Quality): void {
    lastQuality = quality;
    config = trailConfig(quality, qualityProfile(quality).trailMax);
    ring.reset(config.capacity);
    indices.fill(0);
    markVertBase = config.capacity * TRAIL_PROFILE_VERTS;
    markIndexBase = config.capacity * INDICES_PER_SLOT;
    geometry.setDrawRange(0, markIndexBase + MARK_INDICES);
    markHead = 0;
    markCount = 0;
    poleMarks.reset();
    broken = true;
    sinceRefresh = 0;
    markChanged();
  }

  return {
    mesh,
    sampleCount: () => ring.count,
    update(state, frameSeconds) {
      if (!visible) return;
      const dt = Number.isFinite(frameSeconds) && frameSeconds > 0 ? frameSeconds : 0;
      const quality = getQuality();
      if (quality !== lastQuality) applyConfig(quality);
      clock += dt;
      sinceRefresh += dt;
      skid = smoothSkid(skid, skidTarget(state), dt);
      brake = smoothSkid(brake, state.braking ? 1 : 0, dt);
      // Stockeinsatz: Abdruck in den Schnee, wo die Spitze berührt (Stufe „niedrig“: keine Abdrücke).
      const markCapacity = Math.min(POLE_MARK_MAX, POLE_MARK_SLOTS[quality]);
      if (markCapacity > 0) {
        const touch = poleMarks.step(state, dt, poleMark);
        if (touch && onSnow(state, road)) writeMark(touch, markCapacity);
      }
      if (sinceRefresh >= COLOR_REFRESH && ring.count > 0) {
        sinceRefresh = 0;
        refreshFade();
      }
      if (!isRecording(state.grounded, riderSpeed(state), config) || state.rock) {
        broken = true;
        return;
      }
      if (!ring.isFarEnough(state.x, state.z, config.spacing)) {
        // Kurz stehen geblieben und weitergefahren: dieselbe Spur geht weiter.
        if (broken && !ring.isJump(state.x, state.z)) broken = false;
        return;
      }
      // Straße und Parkplatz: keine Spur, die Linie reißt ab.
      if (!onSnow(state, road)) {
        broken = true;
        return;
      }
      sample.x = state.x;
      sample.z = state.z;
      sample.heading = state.heading;
      sample.powder = isPowder(state) ? 1 : 0;
      sample.skid = skid;
      sample.brake = brake;
      sample.time = clock;
      const slot = ring.push(sample, !broken);
      broken = false;
      if (slot < 0) return;
      writeSlot(slot);
      writeIndices(slot);
      // Bei vollem Ring ist der nächste Platz nun der älteste: sein Band zum (neuesten) Vorgänger entfällt.
      writeIndices((slot + 1) % ring.capacity);
      markChanged();
    },
    reset() {
      ring.reset();
      indices.fill(0);
      markHead = 0;
      markCount = 0;
      poleMarks.reset();
      broken = true;
      clock = 0;
      sinceRefresh = 0;
      skid = 0;
      brake = 0;
      markChanged();
    },
    setVisible(on) {
      visible = on;
      mesh.visible = on;
      if (!on) broken = true;
    },
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}
