import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { qualityProfile, type Quality } from '../app/settings';
import type { RiderState } from './physics';
import { createTrail, TRAIL_LIFT } from './trail-render';
import { TRAIL_PROFILE_VERTS, TRAIL_SPACING } from './trail-math';

function rider(over: Partial<RiderState> = {}): RiderState {
  return { x: 0, y: 0, z: 0, vx: 8, vy: 0, vz: 0, heading: 0, edge: 0, tuck: false, braking: false, grounded: true, pisteId: null, pisteDistance: null, rock: false, pushing: false, pushPhase: 0, ...over };
}

function setup(quality: Quality = 'medium', road: ((x: number, z: number) => boolean) | null = null) {
  const scene = new THREE.Scene();
  let q = quality;
  const trail = createTrail(scene, (x, z) => 2 + 0.01 * x + 0.02 * z, () => q, road);
  const attr = (name: string) => trail.mesh.geometry.getAttribute(name) as THREE.BufferAttribute;
  const activeTriangles = () => {
    const index = trail.mesh.geometry.getIndex()!;
    const count = trail.mesh.geometry.drawRange.count;
    let n = 0;
    for (let i = 0; i < count; i += 3) if (index.getX(i) !== 0 || index.getX(i + 1) !== 0 || index.getX(i + 2) !== 0) n += 1;
    return n;
  };
  return { scene, trail, attr, activeTriangles, setQuality: (next: Quality) => (q = next) };
}

/** Fährt `meters` Meter in +x in Schritten `step` (m), je Schritt 1/60 s Anzeigezeit. */
function drive(trail: ReturnType<typeof createTrail>, from: number, meters: number, over: Partial<RiderState> = {}, step = 0.25): void {
  for (let m = 0; m <= meters; m += step) trail.update(rider({ x: from + m, ...over }), 1 / 60);
}

describe('Skispur (Zeichnung ohne GPU)', () => {
  it('hängt ein Netz an die Szene; dispose nimmt es wieder heraus', () => {
    const { scene, trail } = setup();
    expect(scene.children).toContain(trail.mesh);
    trail.dispose();
    expect(scene.children).not.toContain(trail.mesh);
  });

  it('wirft und empfängt keinen Schatten', () => {
    const { trail } = setup();
    expect(trail.mesh.castShadow).toBe(false);
    expect(trail.mesh.receiveShadow).toBe(false);
  });

  it('Spurpunkte erst ab dem Abstand der Stufe; vier Streifen mit je zwei Dreiecken zwischen verbundenen Punkten', () => {
    const { trail, activeTriangles } = setup('medium');
    drive(trail, 0, 10);
    const spacing = TRAIL_SPACING.medium;
    const points = Math.floor(10 / spacing) + 1;
    expect(trail.sampleCount()).toBe(points);
    expect(activeTriangles()).toBe((points - 1) * 8);
  });

  it('liegt knapp über dem Gelände; Alpha verblasst zum alten Ende hin (nach Weg), das neueste ist voll', () => {
    const { trail, attr } = setup('high');
    drive(trail, 0, 300);
    const pos = attr('position');
    const color = attr('color');
    for (const v of [0, 5, 100 * TRAIL_PROFILE_VERTS + 3]) {
      expect(pos.getY(v)).toBeCloseTo(2 + 0.01 * pos.getX(v) + 0.02 * pos.getZ(v) + TRAIL_LIFT, 4);
    }
    const head = (trail.sampleCount() - 1) % 600;
    const alphaAt = (slot: number, v: number) => color.getW(slot * TRAIL_PROFILE_VERTS + v);
    // Die Auffrischung läuft gedrosselt: nach einer Pause von einer Sekunde Anzeigezeit sicher aktuell.
    for (let i = 0; i < 61; i++) trail.update(rider({ x: 300 }), 1 / 60);
    // Eckpunkt 1 (linke äußere Linie, innerer Rand) hat bei Carven volle Grunddeckkraft.
    expect(alphaAt(head, 1)).toBeGreaterThan(alphaAt(0, 1));
    expect(alphaAt(0, 1)).toBeGreaterThan(0);
    expect(alphaAt(10, 1)).toBeLessThan(alphaAt(head, 1) + 1e-6);
  });

  it('verblasst auch mit der Anzeigezeit: nach 200 s Stillstand ist die alte Spur ganz weg, ohne Spur im Pausenbild', () => {
    const { trail, attr } = setup('medium');
    drive(trail, 0, 20);
    const color = attr('color');
    expect(color.getW(1)).toBeGreaterThan(0);
    for (let i = 0; i < 200 * 4; i++) trail.update(rider({ x: 20, vx: 0.2 }), 0.25);
    expect(color.getW(1)).toBe(0);
  });

  it('Carven: schmale scharfe Linien; Bremsen: breites weiches Band mit Rand-Alpha 0', () => {
    const carve = setup('high');
    drive(carve.trail, 0, 6, { edge: 0.5 });
    const rutsch = setup('high');
    // Bremsen: erst ein paar Bilder einschwingen, dann fahren.
    for (let i = 0; i < 60; i++) rutsch.trail.update(rider({ x: 0, braking: true }), 1 / 60);
    drive(rutsch.trail, 0, 6, { braking: true });
    const widthOf = (s: ReturnType<typeof setup>, slot: number) => {
      const pos = s.attr('position');
      const base = slot * TRAIL_PROFILE_VERTS;
      return Math.abs(pos.getZ(base + 3) - pos.getZ(base));
    };
    const last = (s: ReturnType<typeof setup>) => s.trail.sampleCount() - 1;
    expect(widthOf(rutsch, last(rutsch))).toBeGreaterThan(widthOf(carve, last(carve)) * 3);
    // Weicher Rand: Alpha am Außenrand 0, in der Mitte flacher als die Linie.
    const rc = rutsch.attr('color');
    const cc = carve.attr('color');
    const sl = last(rutsch) * TRAIL_PROFILE_VERTS;
    expect(rc.getW(sl)).toBeLessThan(0.01);
    expect(cc.getW(last(carve) * TRAIL_PROFILE_VERTS)).toBeGreaterThan(0.3);
    expect(rc.getW(sl + 1)).toBeLessThan(cc.getW(last(carve) * TRAIL_PROFILE_VERTS + 1));
  });

  it('Tiefschnee: breitere, kräftigere Spur als auf der Piste', () => {
    const a = setup();
    drive(a.trail, 0, 20, { pisteId: 'p', pisteDistance: 1 });
    const b = setup();
    drive(b.trail, 0, 20);
    const width = (s: ReturnType<typeof setup>) => Math.abs(s.attr('position').getZ(1) - s.attr('position').getZ(0));
    expect(width(b)).toBeGreaterThan(width(a));
    expect(b.attr('color').getW(0)).toBeGreaterThan(a.attr('color').getW(0));
  });

  it('keine Spur in der Luft und unter 1 m/s; danach reißt das Band ab', () => {
    const { trail, activeTriangles } = setup();
    drive(trail, 0, 5);
    const before = trail.sampleCount();
    for (let m = 0; m < 20; m += 0.5) trail.update(rider({ x: 5 + m, grounded: false }), 1 / 60);
    for (let m = 0; m < 20; m += 0.5) trail.update(rider({ x: 5 + m, vx: 0.2 }), 1 / 60);
    expect(trail.sampleCount()).toBe(before);
    const triangles = activeTriangles();
    // Landung 20 m weiter: der erste Punkt hängt nicht am alten Ende.
    trail.update(rider({ x: 30 }), 1 / 60);
    expect(activeTriangles()).toBe(triangles);
    drive(trail, 30, 5);
    expect(activeTriangles()).toBeGreaterThan(triangles);
  });

  it('keine Spur auf Fels und auf Straße (die Linie reißt ab)', () => {
    const rock = setup('medium');
    drive(rock.trail, 0, 10, { rock: true });
    expect(rock.trail.sampleCount()).toBe(0);
    const onRoad = (x: number) => x >= 5 && x < 15;
    const road = setup('medium', onRoad);
    drive(road.trail, 0, 25);
    const hasRoadPoint = (() => {
      const pos = road.attr('position');
      for (let slot = 0; slot < road.trail.sampleCount(); slot++) {
        const x = pos.getX(slot * TRAIL_PROFILE_VERTS);
        if (x > 5.5 && x < 14.5) return true;
      }
      return false;
    })();
    expect(hasRoadPoint).toBe(false);
    expect(road.trail.sampleCount()).toBeGreaterThan(5);
    // Zwei Stücke: vor und hinter der Straße, nicht verbunden. Dreiecke nur innerhalb der Stücke.
    const points = road.trail.sampleCount();
    expect(road.activeTriangles()).toBeLessThan((points - 1) * 8);
  });

  it('Stufen: niedrig 150, mittel 300, hoch 600 Ringplätze; Wechsel der Qualität leert die Spur', () => {
    for (const [quality, max] of [['low', 150], ['medium', 300], ['high', 600]] as const) {
      const { trail } = setup(quality);
      // Ein Punkt je Schritt von 1,1 × Abstand (kein Float-Randfall bei genau dem Abstand): mehr als `max` Punkte füllen den Ring.
      drive(trail, 0, TRAIL_SPACING[quality] * 1.1 * (max + 80), {}, TRAIL_SPACING[quality] * 1.1);
      expect(trail.sampleCount()).toBe(max);
      expect(qualityProfile(quality).trailMax).toBe(max);
    }
    const { trail, setQuality } = setup('low');
    drive(trail, 0, 300);
    setQuality('high');
    trail.update(rider({ x: 400 }), 1 / 60);
    expect(trail.sampleCount()).toBe(1);
  });

  it('reset leert, unsichtbar zeichnet nichts', () => {
    const { trail } = setup();
    drive(trail, 0, 10);
    trail.reset();
    expect(trail.sampleCount()).toBe(0);
    trail.setVisible(false);
    expect(trail.mesh.visible).toBe(false);
    drive(trail, 0, 10);
    expect(trail.sampleCount()).toBe(0);
    trail.setVisible(true);
    drive(trail, 0, 5);
    expect(trail.sampleCount()).toBeGreaterThan(0);
  });

  it('Stockabdrücke: ein Schwungwechsel hinterlässt ein kleines Viereck vor und neben dem Fahrer, im selben Netz, niedrig keines', () => {
    for (const quality of ['medium', 'high'] as const) {
      const { trail, attr } = setup(quality);
      const capacity = qualityProfile(quality).trailMax;
      const markBase = capacity * TRAIL_PROFILE_VERTS;
      // Gerade, dann Rechtsschwung: der rechte Stock wird nach PLANT_TOUCH gesetzt.
      for (let i = 0; i < 20; i++) trail.update(rider({ x: i * 0.2, edge: 0 }), 1 / 60);
      for (let i = 0; i < 30; i++) trail.update(rider({ x: 4 + i * 0.2, edge: 0.5 }), 1 / 60);
      const position = attr('position');
      const color = attr('color');
      // Vier Eckpunkte des ersten Abdrucks hinter dem Spurring; Spitze vorn rechts (z > 0 bei Winkel 0), vor dem Fahrer.
      expect(color.getW(markBase)).toBeGreaterThan(0.3);
      expect(position.getX(markBase)).toBeGreaterThan(4);
      expect(position.getZ(markBase)).toBeGreaterThan(0.2);
      // Nur ein Mesh, Zeichenumfang schließt die Abdrücke ein.
      const index = trail.mesh.geometry.getIndex()!;
      expect(trail.mesh.geometry.drawRange.count).toBeGreaterThanOrEqual(capacity * 24 + 6);
      expect(index.getX(capacity * 24 + 1)).toBeGreaterThanOrEqual(markBase);
    }
    const low = setup('low');
    for (let i = 0; i < 20; i++) low.trail.update(rider({ x: i * 0.2, edge: 0 }), 1 / 60);
    for (let i = 0; i < 30; i++) low.trail.update(rider({ x: 4 + i * 0.2, edge: 0.5 }), 1 / 60);
    const lowBase = qualityProfile('low').trailMax * TRAIL_PROFILE_VERTS;
    expect(low.attr('color').getW(lowBase)).toBe(0);
  });
});
