// Spuren und Staub der Gäste nahe dem Fahrer (Zeichendatei): die nächsten Gäste (höchstens `GUEST_LIFE_LIMITS[…].guests`) zeichnen
// ein Stück Skispur hinter sich und wirbeln in Kurven Schneestaub auf. Zwei Zeichenaufrufe (Spur `guest-trails`, Staub `guest-spray`),
// beide nur sichtbar, wenn etwas zu zeichnen ist; auf „niedrig“ gibt es beides nicht.
//
// Die Spur braucht keinen Speicher: die Bewegung der Gäste ist eine reine Funktion der Strecke, die Spur ist also ihre eigene Linie
// bei `along − s` (Rechnung: `guest-swing.ts`, Querschnitt und Verblassen wie beim Fahrer in `rider/trail-math.ts`). Jeder Gast hat
// einen festen Block Spurpunkte im Puffer; je Bild werden nur die Blöcke der nahen Gäste neu geschrieben. Staub: `SprayPool` des
// Fahrers (reine Rechnung, Auslöser „carve“) mit einem Erzeuger je Gast, Zufall aus `hashUnitNumber` (nie `Math.random`).
import * as THREE from 'three';
import type { Quality } from '../app/settings';
import { hashUnitNumber } from '../core/hash';
import { clamp, clamp01 } from '../core/math';
import { installAtmosphere } from '../render/atmosphere';
import { createSurfaceMaterial, decalOffset } from '../render/surface-material';
import type { RiderState } from '../rider/physics';
import { softDiscPixels, SprayPool } from '../rider/spray-math';
import { trailFade, trailProfile, trailTint, TRAIL_PROFILE_VERTS, TRAIL_STRIPS } from '../rider/trail-math';
import { guestOffset, guestPointAt, GUEST_LIFE_LIMITS, MAX_NEAR_SLOTS, type GuestPoint, type NearGuests } from './guest-swing';

/** Höhe der Spur über der gezeichneten Fläche (m), zusätzlich zum Polygon-Versatz (wie beim Fahrer). */
const TRAIL_LIFT = 0.04;
/** Spurpunkte je Gast im Puffer (größter Wert über alle Stufen) und Indizes je Block. */
const SAMPLES_PER_GUEST = 18;
const INDICES_PER_BLOCK = (SAMPLES_PER_GUEST - 1) * TRAIL_STRIPS * 6;
const VERTS_PER_BLOCK = SAMPLES_PER_GUEST * TRAIL_PROFILE_VERTS;
/** Größte Zahl Staub-Partikel (Stufe „hoch“) und Punktgröße (m) je Stufe. */
const DUST_MAX = 140;
const DUST_POINT_SIZE: Readonly<Record<Quality, number>> = { low: 0.45, medium: 0.5, high: 0.4 };
const DISC_SIZE = 32;
/** Kurvenlage (rad) ab der Staub fliegt, bei der die Rate voll ist, und Mindesttempo (m/s). */
const DUST_LEAN_FROM = 0.2;
const DUST_LEAN_FULL = 0.55;
const DUST_MIN_SPEED = 3;
/** Partikel je Sekunde bei voller Kurvenlage: Grundwert plus je m/s Tempo. */
const DUST_RATE_BASE = 8;
const DUST_RATE_PER_SPEED = 2.5;
/** Höchstens so viele Partikel je Bild (Deckel gegen Sprünge der Bildzeit). */
const DUST_MAX_SPAWN_PER_FRAME = 12;
/** Deckkraft der Staubpunkte. */
const DUST_ALPHA = 0.7;

export interface GuestTracks {
  /** Ein Aufruf je Bild: schreibt Spur und Staub der nahen Gäste; `seconds` ist die wirkliche Bildzeit. */
  update(near: NearGuests, ground: (x: number, z: number) => number, seconds: number): void;
  readonly trails: THREE.Mesh;
  readonly dust: THREE.Points;
  dispose(): void;
}

export function createGuestTracks(scene: THREE.Scene, getQuality: () => Quality): GuestTracks {
  // --- Spur ---
  const maxVerts = MAX_NEAR_SLOTS * VERTS_PER_BLOCK;
  const positions = new Float32Array(maxVerts * 3);
  const colors = new Float32Array(maxVerts * 4);
  const normals = new Float32Array(maxVerts * 3);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  const indices = new Uint16Array(MAX_NEAR_SLOTS * INDICES_PER_BLOCK);
  for (let g = 0; g < MAX_NEAR_SLOTS; g++) {
    let k = g * INDICES_PER_BLOCK;
    for (let s = 1; s < SAMPLES_PER_GUEST; s++) {
      const prev = g * VERTS_PER_BLOCK + (s - 1) * TRAIL_PROFILE_VERTS;
      const cur = prev + TRAIL_PROFILE_VERTS;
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
  }
  const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const colorAttribute = new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positionAttribute);
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', colorAttribute);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setDrawRange(0, 0);
  // Versatz 10 wie die Spur des Fahrers: über allen Pistenebenen (`resort/piste-render.ts`: 2 + 8), Zeichendateien fremder Module lesen einander nicht.
  const material = createSurfaceMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false, ...decalOffset(10) });
  const trails = new THREE.Mesh(geometry, material);
  trails.frustumCulled = false;
  trails.renderOrder = 1;
  trails.castShadow = false;
  trails.receiveShadow = false;
  trails.visible = false;
  trails.name = 'guest-trails';
  scene.add(trails);

  // --- Staub ---
  const pool = new SprayPool(DUST_MAX, 0);
  const dustPositions = new Float32Array(DUST_MAX * 3);
  const dustColors = new Float32Array(DUST_MAX * 4);
  const dustPositionAttribute = new THREE.BufferAttribute(dustPositions, 3).setUsage(THREE.DynamicDrawUsage);
  const dustColorAttribute = new THREE.BufferAttribute(dustColors, 4).setUsage(THREE.DynamicDrawUsage);
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', dustPositionAttribute);
  dustGeometry.setAttribute('color', dustColorAttribute);
  dustGeometry.setDrawRange(0, 0);
  const texture = new THREE.DataTexture(softDiscPixels(DISC_SIZE), DISC_SIZE, DISC_SIZE, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const dustMaterial = new THREE.PointsMaterial({ size: DUST_POINT_SIZE.medium, sizeAttenuation: true, map: texture, vertexColors: true, transparent: true, depthWrite: false });
  installAtmosphere(dustMaterial, 'surface');
  const dust = new THREE.Points(dustGeometry, dustMaterial);
  dust.frustumCulled = false;
  dust.renderOrder = 2;
  dust.castShadow = false;
  dust.receiveShadow = false;
  dust.visible = false;
  dust.name = 'guest-spray';
  scene.add(dust);

  let lastQuality: Quality | null = null;
  let frame = 0;
  /** Wiederverwendete Puffer: Spurpunkte eines Gastes (Mitte), Querschnitt, Farbe, Linienpunkt und Staub-Scheinzustand. */
  const sampleX = new Float32Array(SAMPLES_PER_GUEST);
  const sampleZ = new Float32Array(SAMPLES_PER_GUEST);
  const lateral = new Float32Array(TRAIL_PROFILE_VERTS);
  const profileAlpha = new Float32Array(TRAIL_PROFILE_VERTS);
  const tint = new Float32Array(3);
  const point: GuestPoint = { x: 0, z: 0, dirX: 0, dirZ: 1, weight: 0 };
  const fake: RiderState = {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, edge: 0, tuck: false, pushing: false, pushPhase: 0, braking: false,
    grounded: true, pisteId: null, pisteDistance: null, rock: false,
  };
  trailTint(0, tint);
  // Querschnitt der Carving-Linien auf der Piste (Tiefschnee und Rutschen kommen bei Gästen nicht vor): fest.
  trailProfile(0, 0, lateral, profileAlpha, 0);

  /** Schreibt den Spurblock `block` für den nahen Gast `index`. */
  function writeTrail(near: NearGuests, index: number, block: number, spacing: number, length: number, samples: number, ground: (x: number, z: number) => number): void {
    const guest = near.at(index);
    const table = guest.table;
    const seed = guest.seed;
    if (!table || !seed) return;
    // Mittelpunkte der Spurpunkte entlang der Linie des Gastes (zurück von seiner Strecke, vor dem Anfang der Piste endend).
    for (let j = 0; j < samples; j++) {
      const along = Math.max(0, guest.along - j * spacing);
      guestPointAt(table, seed, along, guest.width, near.cx, near.cz, point);
      const offset = guestOffset(seed, along, guest.width, point.weight);
      sampleX[j] = point.x - point.dirZ * offset;
      sampleZ[j] = point.z + point.dirX * offset;
    }
    // Block auffüllen: Plätze hinter den echten Punkten wiederholen den letzten (Vierecke ohne Fläche).
    for (let j = samples; j < SAMPLES_PER_GUEST; j++) {
      sampleX[j] = sampleX[samples - 1]!;
      sampleZ[j] = sampleZ[samples - 1]!;
    }
    // Spurrichtung des Fahrers: Winkel 0 = +x, rechts = (−sin h, cos h).
    const fadeOfGuest = clamp01(guest.weight * 1.5);
    for (let j = 0; j < SAMPLES_PER_GUEST; j++) {
      const a = sampleX[Math.max(0, j - 1)]!;
      const b = sampleX[Math.min(SAMPLES_PER_GUEST - 1, j + 1)]!;
      const c = sampleZ[Math.max(0, j - 1)]!;
      const d = sampleZ[Math.min(SAMPLES_PER_GUEST - 1, j + 1)]!;
      // Richtung der Fahrt: zum Gast hin (kleinere j sind neuer), also von j+1 nach j−1.
      const tx = a - b;
      const tz = c - d;
      const heading = Math.atan2(tz, tx);
      const rx = -Math.sin(heading);
      const rz = Math.cos(heading);
      const age = Math.min(j * spacing, length);
      const fade = trailFade(age, length) * fadeOfGuest;
      for (let v = 0; v < TRAIL_PROFILE_VERTS; v++) {
        const i = block * VERTS_PER_BLOCK + j * TRAIL_PROFILE_VERTS + v;
        const x = sampleX[j]! + rx * lateral[v]!;
        const z = sampleZ[j]! + rz * lateral[v]!;
        positions[i * 3] = x;
        positions[i * 3 + 1] = ground(x, z) + TRAIL_LIFT;
        positions[i * 3 + 2] = z;
        colors[i * 4] = tint[0]!;
        colors[i * 4 + 1] = tint[1]!;
        colors[i * 4 + 2] = tint[2]!;
        colors[i * 4 + 3] = profileAlpha[v]! * fade;
      }
    }
  }

  function emitDust(near: NearGuests, count: number, seconds: number): void {
    let spawned = 0;
    for (let g = 0; g < count && spawned < DUST_MAX_SPAWN_PER_FRAME; g++) {
      const guest = near.at(g);
      const lean = Math.abs(guest.lean);
      if (lean < DUST_LEAN_FROM || guest.speed < DUST_MIN_SPEED) continue;
      const strength = clamp01((lean - DUST_LEAN_FROM) / (DUST_LEAN_FULL - DUST_LEAN_FROM)) * guest.weight;
      const expected = strength * (DUST_RATE_BASE + DUST_RATE_PER_SPEED * guest.speed) * seconds;
      let n = Math.floor(expected);
      if (hashUnitNumber(frame, guest.key) < expected - n) n += 1;
      if (n <= 0) continue;
      // Scheinzustand des Gastes im Bewegungsmodell des Fahrers (Winkel 0 = +x).
      fake.x = guest.x;
      fake.y = guest.y;
      fake.z = guest.z;
      fake.heading = Math.atan2(Math.cos(guest.heading), Math.sin(guest.heading));
      fake.vx = Math.cos(fake.heading) * guest.speed;
      fake.vz = Math.sin(fake.heading) * guest.speed;
      fake.edge = guest.lean;
      for (let k = 0; k < n && spawned < DUST_MAX_SPAWN_PER_FRAME; k++, spawned++) pool.spawn('carve', fake);
    }
  }

  return {
    trails,
    dust,
    update(near, ground, seconds) {
      const quality = getQuality();
      if (quality !== lastQuality) {
        lastQuality = quality;
        pool.reset(Math.min(DUST_MAX, GUEST_LIFE_LIMITS[quality].dust));
        dustMaterial.size = DUST_POINT_SIZE[quality];
      }
      const limits = GUEST_LIFE_LIMITS[quality];
      const dt = Number.isFinite(seconds) ? clamp(seconds, 0, 0.1) : 0;
      frame += 1;
      const guests = near.active ? Math.min(near.count, limits.guests, MAX_NEAR_SLOTS) : 0;

      // Spur.
      if (guests > 0 && limits.trailLength > 0) {
        const samples = Math.min(SAMPLES_PER_GUEST, Math.floor(limits.trailLength / limits.trailSpacing) + 1);
        for (let g = 0; g < guests; g++) writeTrail(near, g, g, limits.trailSpacing, limits.trailLength, samples, ground);
        geometry.setDrawRange(0, guests * INDICES_PER_BLOCK);
        positionAttribute.needsUpdate = true;
        colorAttribute.needsUpdate = true;
        trails.visible = true;
      } else {
        trails.visible = false;
      }

      // Staub.
      if (pool.capacity > 0 && near.active) {
        pool.step(dt);
        if (dt > 0) emitDust(near, guests, dt);
        const alpha = DUST_ALPHA;
        for (let i = 0; i < pool.count; i++) {
          dustPositions[i * 3] = pool.px[i]!;
          dustPositions[i * 3 + 1] = pool.py[i]!;
          dustPositions[i * 3 + 2] = pool.pz[i]!;
          dustColors[i * 4] = 0.97;
          dustColors[i * 4 + 1] = 0.98;
          dustColors[i * 4 + 2] = 1;
          dustColors[i * 4 + 3] = pool.alpha(i) * alpha;
        }
        dustGeometry.setDrawRange(0, pool.count);
        dustPositionAttribute.needsUpdate = true;
        dustColorAttribute.needsUpdate = true;
        dust.visible = pool.count > 0;
      } else {
        if (pool.count > 0) pool.reset();
        dust.visible = false;
      }
    },
    dispose() {
      scene.remove(trails);
      scene.remove(dust);
      geometry.dispose();
      material.dispose();
      dustGeometry.dispose();
      dustMaterial.dispose();
      texture.dispose();
    },
  };
}
