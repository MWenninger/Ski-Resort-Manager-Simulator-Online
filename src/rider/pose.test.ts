import { describe, expect, it } from 'vitest';
import type { RiderState } from './physics';
import {
  AIR_POSE,
  ANGULATION_SHARE,
  BRAKE_POSE,
  createPlantState,
  createPose,
  FALL_POSE,
  LEAN_MAX,
  leanAngles,
  PLANT_DURATION,
  PLANT_TOUCH,
  plantMotion,
  plantProgress,
  poseTargets,
  PUSH_POSE,
  RIDE_POSE,
  SIT_POSE,
  SKI_MAX_EDGE,
  smoothPose,
  STAND_POSE,
  TUCK_POSE,
  turnMotion,
  updatePlant,
} from './pose';

function rider(over: Partial<RiderState> = {}): RiderState {
  return { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, edge: 0, tuck: false, pushing: false, pushPhase: 0, braking: false, grounded: true, pisteId: null, pisteDistance: null, rock: false, ...over };
}

describe('Fahrerpose', () => {
  it('Stand, Fahren und Hocke werden von aufrecht nach tief gestaffelt', () => {
    const stand = poseTargets(rider());
    const ride = poseTargets(rider({ vx: 10 }));
    const tuck = poseTargets(rider({ vx: 20, tuck: true }));
    expect(stand).toEqual(STAND_POSE);
    expect(ride).toEqual(RIDE_POSE);
    expect(tuck).toEqual(TUCK_POSE);
    expect(stand.crouch).toBeLessThan(ride.crouch);
    expect(ride.crouch).toBeLessThan(tuck.crouch);
    expect(ride.lean).toBeLessThan(tuck.lean);
  });

  it('Bremsen setzt den Pflug, in der Luft die Luftpose, sitzend die Sitzpose', () => {
    expect(poseTargets(rider({ vx: 10, braking: true }))).toEqual(BRAKE_POSE);
    expect(poseTargets(rider({ braking: true })).brake).toBeGreaterThan(0);
    expect(poseTargets(rider({ vx: 10, grounded: false }))).toEqual(AIR_POSE);
    expect(poseTargets(rider({ vx: 10 }), true)).toEqual(SIT_POSE);
  });

  it('der Übergang vom Stand zur Fahrt ist weich', () => {
    const slow = poseTargets(rider({ vx: 1.5 }));
    expect(slow.crouch).toBeGreaterThan(STAND_POSE.crouch);
    expect(slow.crouch).toBeLessThan(RIDE_POSE.crouch);
  });

  it('Stockschieben setzt die Schiebepose mit vollem Gewicht, auch im Stand; Bremse, Luft und Sitzen haben Vorrang', () => {
    const standing = poseTargets(rider({ pushing: true }));
    expect(standing).toEqual(PUSH_POSE);
    expect(standing.push).toBe(1);
    expect(poseTargets(rider({ pushing: true, vx: 5 }))).toEqual(PUSH_POSE);
    expect(PUSH_POSE.lean).toBeGreaterThan(RIDE_POSE.lean);
    expect(PUSH_POSE.crouch).toBeLessThan(TUCK_POSE.crouch);
    expect(poseTargets(rider({ pushing: true, braking: true, vx: 5 })).push).toBe(0);
    expect(poseTargets(rider({ pushing: true, grounded: false })).push).toBe(0);
    expect(poseTargets(rider({ pushing: true }), true).push).toBe(0);
    // Alle übrigen Posen schieben nicht.
    for (const pose of [STAND_POSE, RIDE_POSE, TUCK_POSE, AIR_POSE, BRAKE_POSE, SIT_POSE]) expect(pose.push).toBe(0);
  });

  it('Sturz hat Vorrang vor allem außer Sitzen; schreibt ohne neues Objekt in das Ziel', () => {
    expect(poseTargets(rider({ vx: 10, tuck: true }), false, true)).toEqual(FALL_POSE);
    expect(poseTargets(rider(), true, true)).toEqual(SIT_POSE);
    const out = createPose();
    expect(poseTargets(rider({ vx: 10 }), false, false, out)).toBe(out);
    expect(out).toEqual(RIDE_POSE);
  });

  it('Glättung: weich auf das Ziel, Hinfallen schneller als Aufstehen, unabhängig von der Bildrate', () => {
    const a = createPose();
    smoothPose(a, TUCK_POSE, 0.05);
    expect(a.crouch).toBeGreaterThan(0);
    expect(a.crouch).toBeLessThan(1);
    const b = createPose();
    for (let i = 0; i < 5; i++) smoothPose(b, TUCK_POSE, 0.01);
    expect(b.crouch).toBeCloseTo(a.crouch, 9);
    const down = createPose();
    smoothPose(down, FALL_POSE, 0.1);
    const up = createPose(FALL_POSE);
    smoothPose(up, STAND_POSE, 0.1);
    expect(down.fall).toBeGreaterThan(1 - up.fall);
  });

  it('Stockeinsatz am Schwungwechsel auf der Kurveninnenseite, nicht in Hocke/Bremse und nicht langsam', () => {
    const plant = createPlantState();
    updatePlant(plant, 0.5, 10, 0.02, true);
    expect(plant.side).toBe(-1); // Rechtsschwung: rechter Stock
    updatePlant(plant, 0.5, 10, PLANT_DURATION / 2, true);
    expect(plant.amount).toBeGreaterThan(0.9);
    updatePlant(plant, 0.5, 10, PLANT_DURATION, true);
    expect(plant.amount).toBe(0);
    updatePlant(plant, -0.5, 10, 0.02, true);
    expect(plant.side).toBe(1);
    // Kleine Kantwinkel ändern nichts (Hysterese), langsam oder gesperrt kein Einsatz.
    const quiet = createPlantState();
    updatePlant(quiet, 0.05, 10, 0.1, true);
    expect(quiet.amount).toBe(0);
    updatePlant(quiet, 0.5, 2, 0.1, true);
    expect(quiet.amount).toBe(0);
    updatePlant(quiet, -0.5, 10, 0.1, false);
    expect(quiet.amount).toBe(0);
  });

  it('Kurvenlage folgt dem Kantwinkel, Hüftknick wächst mit dem Tempo, Ski kanten höchstens SKI_MAX_EDGE', () => {
    const slow = leanAngles(0.6, 2, RIDE_POSE);
    const fast = leanAngles(0.6, 20, RIDE_POSE);
    expect(slow.incline).toBeCloseTo(0.6, 9);
    expect(slow.angulation).toBe(0);
    expect(fast.angulation).toBeCloseTo(0.6 * ANGULATION_SHARE, 9);
    expect(leanAngles(1.2, 20, RIDE_POSE).skiEdge).toBe(SKI_MAX_EDGE);
    // Große Kantwinkel der Physik (seit 2.5.48 bis ~80°): die Figur kippt höchstens LEAN_MAX (~50°).
    expect(leanAngles(1.12, 20, RIDE_POSE).incline).toBeCloseTo(LEAN_MAX, 9);
    expect(leanAngles(-1.4, 30, RIDE_POSE).incline).toBeCloseTo(-LEAN_MAX, 9);
    expect(LEAN_MAX).toBeLessThan(0.9);
    expect(leanAngles(-0.6, 20, RIDE_POSE).angulation).toBeLessThan(0);
    // Sitzen hebt alles auf; der Sturz legt die Figur zur Seite.
    expect(leanAngles(0.6, 20, SIT_POSE).incline).toBe(0);
    expect(Math.abs(leanAngles(0, 0, FALL_POSE).incline)).toBeGreaterThan(1);
  });
});

describe('Schwungbewegung (G-F)', () => {
  it('geradeaus ohne Stockeinsatz: keine Zusatzbewegung', () => {
    const m = turnMotion(0, 12, 0, RIDE_POSE);
    expect(m.crouch).toBe(0);
    expect(m.headYaw).toBeCloseTo(0, 12);
    expect(m.lead).toBeCloseTo(0, 12);
    expect(m.kneeIn).toBeCloseTo(0, 12);
  });

  it('Rechtsschwung: tiefer im Scheitel, Kopf nach rechts, rechter Ski vor, Knie nach rechts; links gespiegelt', () => {
    const right = turnMotion(0.6, 14, 0, RIDE_POSE);
    expect(right.crouch).toBeGreaterThan(0.15);
    expect(right.headYaw).toBeLessThan(-0.2);
    expect(right.lead).toBeGreaterThan(0.05);
    expect(right.kneeIn).toBeGreaterThan(0.3);
    const left = turnMotion(-0.6, 14, 0, RIDE_POSE);
    expect(left.crouch).toBeCloseTo(right.crouch, 12);
    expect(left.headYaw).toBeCloseTo(-right.headYaw, 12);
    expect(left.lead).toBeCloseTo(-right.lead, 12);
    expect(left.kneeIn).toBeCloseTo(-right.kneeIn, 12);
    // Kopfdrehung begrenzt, langsam kein Hoch-Tief.
    expect(Math.abs(turnMotion(1.2, 14, 0, RIDE_POSE).headYaw)).toBeLessThanOrEqual(0.38 + 1e-12);
    expect(turnMotion(0.6, 2, 0, RIDE_POSE).crouch).toBe(0);
  });

  it('beim Umkanten (Stockeinsatz) streckt sich der Fahrer: weniger Beugung als ohne', () => {
    expect(turnMotion(0.1, 14, 1, RIDE_POSE).crouch).toBeLessThan(turnMotion(0.1, 14, 0, RIDE_POSE).crouch);
    expect(turnMotion(0, 14, 1, RIDE_POSE).crouch).toBeLessThan(0);
  });

  it('Sitzen, Sturz, Bremsen und Schieben heben die Bewegung auf; die Hocke nur das Hoch-Tief', () => {
    for (const pose of [SIT_POSE, FALL_POSE, BRAKE_POSE, PUSH_POSE]) {
      const m = turnMotion(0.6, 14, 1, pose);
      expect(Math.abs(m.crouch)).toBe(0);
      expect(Math.abs(m.headYaw)).toBe(0);
      expect(Math.abs(m.lead)).toBe(0);
    }
    const tuck = turnMotion(0.6, 20, 1, TUCK_POSE);
    expect(tuck.crouch).toBe(0);
    expect(tuck.headYaw).toBeLessThan(0);
  });

  it('Stockeinsatz: Spitze schwingt bis PLANT_TOUCH vor und kehrt zurück, der Arm reicht in der Mitte am weitesten, an den Enden 0', () => {
    expect(plantMotion(0)).toEqual({ shoulder: 0, elbow: 0, wrist: 0, abduct: 0 });
    expect(plantMotion(1)).toEqual({ shoulder: 0, elbow: 0, wrist: 0, abduct: 0 });
    expect(plantMotion(PLANT_TOUCH).wrist).toBeCloseTo(-1, 9);
    expect(plantMotion(0.1).wrist).toBeGreaterThan(plantMotion(PLANT_TOUCH).wrist);
    expect(plantMotion(0.8).wrist).toBeGreaterThan(plantMotion(PLANT_TOUCH).wrist);
    expect(plantMotion(0.5).shoulder).toBeLessThan(plantMotion(0.2).shoulder);
    expect(Math.abs(plantMotion(0.999).wrist)).toBeLessThan(0.01);
    // Fortschritt aus dem Gedächtnis des Einsatzes.
    const plant = createPlantState();
    expect(plantProgress(plant)).toBe(1);
    updatePlant(plant, 0.5, 10, 0.02, true);
    updatePlant(plant, 0.5, 10, PLANT_DURATION / 2, true);
    expect(plantProgress(plant)).toBeCloseTo(0.5, 9);
  });
});

