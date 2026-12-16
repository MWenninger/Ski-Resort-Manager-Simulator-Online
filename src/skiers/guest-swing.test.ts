import { describe, expect, it } from 'vitest';
import { flowSeed, polylineTable, seedLateral } from './flow-seeds';
import {
  carveWave,
  carveWeight,
  CARVE_FULL_RANGE,
  CARVE_OUT_RANGE,
  createSwingPose,
  GUEST_LIFE_LIMITS,
  guestOffset,
  guestPointAt,
  guestSpeed,
  LEAN_MAX,
  MAX_NEAR_SLOTS,
  NearGuests,
  swingHeading,
  swingPose,
  type GuestPoint,
} from './guest-swing';

const SEED = flowSeed('piste-1#3');
const WIDTH = 30;

describe('Schwünge der Gäste: Gewicht und Linie', () => {
  it('das Gewicht ist 1 nah, 0 jenseits der Außengrenze und dazwischen stetig fallend', () => {
    expect(carveWeight(0)).toBe(1);
    expect(carveWeight(CARVE_FULL_RANGE * CARVE_FULL_RANGE)).toBe(1);
    expect(carveWeight(CARVE_OUT_RANGE * CARVE_OUT_RANGE)).toBe(0);
    expect(carveWeight(1e6)).toBe(0);
    let last = 1;
    for (let d = CARVE_FULL_RANGE; d <= CARVE_OUT_RANGE; d += 0.5) {
      const w = carveWeight(d * d);
      expect(w).toBeLessThanOrEqual(last + 1e-12);
      last = w;
    }
  });

  it('ohne Gewicht ist der Versatz exakt der gewohnte (Spur plus langsames Pendeln), mit Gewicht kommt der Schwung dazu', () => {
    for (const along of [0, 17.3, 250, 911]) {
      expect(guestOffset(SEED, along, WIDTH, 0)).toBeCloseTo(seedLateral(SEED, along) * WIDTH * 0.4, 12);
    }
    let moved = false;
    for (let along = 0; along < 100; along += 1) if (Math.abs(guestOffset(SEED, along, WIDTH, 1) - guestOffset(SEED, along, WIDTH, 0)) > 0.5) moved = true;
    expect(moved).toBe(true);
  });

  it('der Zusatz-Schwung ist deterministisch, hat die Amplitude höchstens CARVE_AMPLITUDE_MAX und bleibt auf schmalen Pisten klein', () => {
    expect(carveWave(SEED, 12.5, WIDTH)).toBe(carveWave(SEED, 12.5, WIDTH));
    for (let along = 0; along < 200; along += 0.7) {
      expect(Math.abs(carveWave(SEED, along, WIDTH))).toBeLessThanOrEqual(3.2 + 1e-9);
      expect(Math.abs(carveWave(SEED, along, 10))).toBeLessThanOrEqual(1.1 + 1e-9);
    }
  });

  it('der Versatz bleibt auf der Piste (höchstens 46 % der Breite)', () => {
    for (let along = 0; along < 500; along += 1.3) expect(Math.abs(guestOffset(SEED, along, 12, 1))).toBeLessThanOrEqual(12 * 0.46 + 1e-9);
  });

  it('Richtung und Kurvenlage: Schwung nach rechts am Scheitel der Welle (Krümmung des Versatzes über 0) neigt nach rechts, Vorzeichen folgen der Krümmung', () => {
    const pose = createSwingPose();
    let sawRight = false;
    let sawLeft = false;
    for (let along = 0; along < 120; along += 0.25) {
      swingPose(SEED, along, WIDTH, 1, 9, pose);
      expect(Math.abs(pose.lean)).toBeLessThanOrEqual(LEAN_MAX + 1e-12);
      // Krümmung des Versatzes bestimmt das Vorzeichen der Lage.
      const h = 0.5;
      const curvature = guestOffset(SEED, along + h, WIDTH, 1) - 2 * guestOffset(SEED, along, WIDTH, 1) + guestOffset(SEED, along - h, WIDTH, 1);
      if (Math.abs(curvature) > 0.05 && Math.abs(pose.lean) < LEAN_MAX - 0.01) expect(Math.sign(pose.lean)).toBe(Math.sign(curvature));
      if (pose.lean > 0.3) sawRight = true;
      if (pose.lean < -0.3) sawLeft = true;
    }
    expect(sawRight).toBe(true);
    expect(sawLeft).toBe(true);
  });

  it('bei Tempo 0 keine Kurvenlage; schneller Fahren neigt stärker', () => {
    const pose = createSwingPose();
    swingPose(SEED, 30, WIDTH, 1, 0, pose);
    expect(pose.lean).toBe(0);
    const slow = Math.abs(swingPose(SEED, 20, WIDTH, 1, 4, createSwingPose()).lean);
    const fast = Math.abs(swingPose(SEED, 20, WIDTH, 1, 9, createSwingPose()).lean);
    expect(fast).toBeGreaterThanOrEqual(slow);
  });

  it('Blickrichtung: Steigung 0 ergibt die Pistenrichtung, positive Steigung dreht nach rechts (Querrichtung (−dirZ, dirX))', () => {
    // Piste nach +z (dirX 0, dirZ 1): Heading 0.
    expect(swingHeading(0, 1, 0)).toBeCloseTo(0, 12);
    // Rechts von +z ist −x: ein wachsender Versatz zeigt nach −x, der Blick dreht also zu negativem Winkel (atan2(dirX, dirZ) mit dirX < 0).
    expect(swingHeading(0, 1, 0.3)).toBeLessThan(0);
    expect(swingHeading(0, 1, -0.3)).toBeGreaterThan(0);
    expect(swingHeading(1, 0, 0)).toBeCloseTo(Math.PI / 2, 12);
  });

  it('Tempo in wirklicher Zeit: Anzeigetempo mal Anzeigefaktor, in der Pause 0', () => {
    expect(guestSpeed(SEED, 0)).toBe(0);
    expect(guestSpeed(SEED, 2)).toBeCloseTo(2 * guestSpeed(SEED, 1), 12);
    expect(guestSpeed(SEED, 1)).toBeGreaterThanOrEqual(2.5);
    expect(guestSpeed(SEED, 1)).toBeLessThanOrEqual(7);
  });

  it('guestPointAt: Punkt der Mittellinie, Gewicht aus dem Abstand des Punktes mit gewohntem Versatz', () => {
    const table = polylineTable([
      { x: 0, z: 0 },
      { x: 0, z: 400 },
    ]);
    const out: GuestPoint = { x: 0, z: 0, dirX: 0, dirZ: 0, weight: 0 };
    guestPointAt(table, SEED, 100, WIDTH, 0, 100, out);
    expect(out.x).toBeCloseTo(0, 9);
    expect(out.z).toBeCloseTo(100, 9);
    expect(out.dirZ).toBeCloseTo(1, 9);
    expect(out.weight).toBe(1);
    guestPointAt(table, SEED, 100, WIDTH, 0, 300, out);
    expect(out.weight).toBe(0);
  });
});

describe('Nahe Gäste: Auswahl der nächsten', () => {
  it('behält höchstens max Gäste, sortiert nach Abstand, und verdrängt den entferntesten', () => {
    const near = new NearGuests();
    near.begin(true, 0, 0, 1, 3);
    for (const d of [30, 10, 50, 20, 5, 40]) {
      const slot = near.claim(d * d);
      if (slot) slot.along = d;
    }
    expect(near.count).toBe(3);
    expect([0, 1, 2].map((i) => near.at(i).along)).toEqual([5, 10, 20]);
  });

  it('max 0 (niedrig) oder inaktiv nimmt nichts auf; die Plätze sind begrenzt', () => {
    const near = new NearGuests();
    near.begin(true, 0, 0, 1, 0);
    expect(near.claim(1)).toBeNull();
    near.begin(true, 0, 0, 1, 1000);
    for (let i = 0; i < 100; i++) near.claim(i + 1);
    expect(near.count).toBe(MAX_NEAR_SLOTS);
    expect(GUEST_LIFE_LIMITS.high.guests).toBeLessThanOrEqual(MAX_NEAR_SLOTS);
  });

  it('keine doppelten Plätze nach vielem Einsortieren', () => {
    const near = new NearGuests();
    near.begin(true, 0, 0, 1, 12);
    for (let i = 0; i < 200; i++) near.claim(((i * 37) % 101) + 1);
    const seen = new Set<unknown>();
    for (let i = 0; i < near.count; i++) seen.add(near.at(i));
    expect(seen.size).toBe(near.count);
    for (let i = 1; i < near.count; i++) expect(near.at(i).distanceSquared).toBeGreaterThanOrEqual(near.at(i - 1).distanceSquared);
  });

  it('Stufen: niedrig ohne Spur und Staub, hoch mit mehr als mittel', () => {
    expect(GUEST_LIFE_LIMITS.low).toMatchObject({ guests: 0, dust: 0, trailLength: 0 });
    expect(GUEST_LIFE_LIMITS.high.guests).toBeGreaterThan(GUEST_LIFE_LIMITS.medium.guests);
    expect(GUEST_LIFE_LIMITS.high.dust).toBeGreaterThan(GUEST_LIFE_LIMITS.medium.dust);
  });
});
