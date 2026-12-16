import { describe, expect, it } from 'vitest';
import {
  advanceChase,
  BRAKE_MIN_SPEED,
  BRAKE_SIDE_OFFSET,
  BRAKE_CLOSER,
  brakeTarget,
  angleDiff,
  chasePose,
  DRIVE_SIDE_OFFSET,
  LOOK_AHEAD_MAX,
  LOOK_AHEAD_MIN,
  LOOK_DROP_MAX,
  createChase,
  decayShake,
  DEFAULT_DISTANCE,
  DEFAULT_HEIGHT,
  desiredHeading,
  dragChase,
  FOLLOW_MIN_SPEED,
  LOOK_HEIGHT,
  MAX_DISTANCE,
  MIN_DISTANCE,
  MIN_GROUND_CLEARANCE,
  SNOW_HEIGHT,
  SEAT_ELEVATION,
  SEAT_VIEW_ABOVE,
  FP_EYE_FORWARD,
  FP_EYE_HEIGHT,
  FP_EYE_HEIGHT_SEATED,
  FP_DRAG_PITCH_MAX,
  FP_FOV_BOOST_DEG,
  FP_ROLL_MAX,
  FP_MOTION_MIN,
  FP_EYE_LEASH_XZ,
  FP_EYE_LEASH_Y,
  firstPersonMotionGain,
  FP_SLOPE_MAX,
  FP_TURN_LOOK,
  firstPersonRollTarget,
  firstPersonSlopeTarget,
  firstPersonViewAngle,
  horizontalFov,
  toggleFirstPerson,
  verticalFov,
  SEAT_MIN_PITCH_OFFSET,
  MIN_PITCH_OFFSET,
  shakeAmplitudeFor,
  shakeOffset,
  speedEffect,
  SPEED_EFFECT_MAX,
  SPEED_EFFECT_MIN,
  fovFor,
  FOV_BOOST_MAX,
  LAG_BACK_MAX,
  rumbleOffset,
  smoothAngle,
  wheelPixelsOf,
  zoomChase,
  type ChaseTarget,
  FP_NECK_FORWARD as NECK_FORWARD_MAX,
  firstPersonNeckForward,
} from './chase-camera';

const flat = (): number => 100;
const rider = (over: Partial<ChaseTarget> = {}): ChaseTarget => ({ x: 0, y: 100, z: 0, vx: 0, vz: 0, heading: 0, ...over });

describe('Verfolgerkamera: Winkel', () => {
  it('angleDiff nimmt den kürzesten Weg', () => {
    expect(angleDiff(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2, 9);
    expect(angleDiff(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2, 9);
    expect(angleDiff(-Math.PI + 0.1, Math.PI - 0.1)).toBeCloseTo(-0.2, 9);
    expect(angleDiff(0, 7 * Math.PI)).toBeCloseTo(Math.PI, 6);
  });

  it('smoothAngle nähert sich auf dem kürzesten Weg und ist von der Bildrate unabhängig', () => {
    const once = smoothAngle(3, -3, 0.5, 0.6);
    let steps = 3;
    for (let i = 0; i < 10; i++) steps = smoothAngle(steps, -3, 0.05, 0.6);
    // 3 → −3 sind kürzer über π (Differenz ≈ 0,283), nicht über 6 rad.
    expect(angleDiff(3, once)).toBeGreaterThan(0);
    expect(angleDiff(3, once)).toBeLessThan(0.283);
    expect(angleDiff(once, steps)).toBeCloseTo(0, 6);
  });
});

describe('Verfolgerkamera: Richtung und Pose', () => {
  it('folgt der Bewegungsrichtung, im Stand und bei Rückwärtsrutschen der Skirichtung', () => {
    expect(desiredHeading(rider({ vx: 0, vz: 10, heading: 0.5 }))).toBeCloseTo(Math.PI / 2, 9);
    expect(desiredHeading(rider({ vx: FOLLOW_MIN_SPEED * 0.5, vz: 0, heading: 1 }))).toBe(1);
    expect(desiredHeading(rider({ vx: -10, vz: 0, heading: 0 }))).toBe(0);
  });

  it('Standardpose: 7 m hinter und 2,5 m über der Figur, Blick auf Figur + 1,2 m', () => {
    const chase = createChase(0);
    const pose = chasePose(chase, rider(), flat);
    expect(pose.target).toEqual({ x: LOOK_AHEAD_MIN, y: 100 + LOOK_HEIGHT * 0.5, z: 0 });
    expect(pose.position.x).toBeLessThan(0);
    // Dauerhaft etwas links (Blick +x: links = −z), damit man vor die Figur sieht.
    expect(pose.position.z).toBeCloseTo(-DRIVE_SIDE_OFFSET, 9);
    expect(pose.position.x).toBeCloseTo(-DEFAULT_DISTANCE, 6);
    expect(pose.position.y).toBeCloseTo(100 + DEFAULT_HEIGHT, 6);
  });

  it('die Kamera bleibt hinter der Fahrtrichtung, auch wenn sie sich dreht', () => {
    const chase = createChase(Math.PI / 2);
    const pose = chasePose(chase, rider({ x: 10, z: 20 }), flat);
    expect(pose.position.x).toBeCloseTo(10 + DRIVE_SIDE_OFFSET, 6);
    expect(pose.position.z).toBeLessThan(20);
  });

  it('Vorausblick: Blickpunkt wächst mit dem Tempo bis LOOK_AHEAD_MAX vor die Figur', () => {
    const slow = createChase(0);
    const fast = createChase(0);
    fast.speedEase = 1;
    expect(chasePose(slow, rider(), flat).target.x).toBeCloseTo(LOOK_AHEAD_MIN, 9);
    expect(chasePose(fast, rider(), flat).target.x).toBeCloseTo(LOOK_AHEAD_MAX, 9);
  });

  it('Blickpunkt folgt dem Gelände voraus: am steilen Abhang tiefer, begrenzt durch LOOK_DROP_MAX', () => {
    const fast = createChase(0);
    fast.speedEase = 1;
    const slope = (x: number): number => 100 - x * 0.45;
    const aim = chasePose(fast, rider(), (x) => slope(x)).target;
    expect(aim.y).toBeLessThan(100 + LOOK_HEIGHT - 1.5);
    const cliff = chasePose(fast, rider(), (x) => 100 - x * 5).target;
    expect(cliff.y).toBeCloseTo(100 + LOOK_HEIGHT - LOOK_DROP_MAX, 9);
  });

  it('am Hang steht die Kamera SNOW_HEIGHT über dem Schnee an ihrer Stelle (streift nicht über den Hang)', () => {
    for (const grade of [0.3, 0.45, 0.6]) {
      const slope = (x: number): number => 100 - x * grade;
      const pose = chasePose(createChase(0), rider(), (x) => slope(x));
      expect(pose.position.x).toBeCloseTo(-DEFAULT_DISTANCE, 6);
      expect(pose.position.y - slope(pose.position.x)).toBeCloseTo(SNOW_HEIGHT, 6);
      // Blick steil nach unten auf die Figur: Kamera deutlich höher als der Blickpunkt.
      expect(pose.position.y).toBeGreaterThan(pose.target.y + SNOW_HEIGHT);
    }
  });

  it('nach unten gezogen darf die Kamera am Hang tiefer, aber nie unter MIN_GROUND_CLEARANCE', () => {
    const slope = (x: number): number => 100 - x * 0.45;
    const chase = createChase(0);
    dragChase(chase, 0, -1000);
    const pose = chasePose(chase, rider(), (x) => slope(x));
    expect(pose.position.y - slope(pose.position.x)).toBeLessThan(SNOW_HEIGHT);
    expect(pose.position.y - slope(pose.position.x)).toBeGreaterThanOrEqual(MIN_GROUND_CLEARANCE - 1e-9);
  });

  it('nie unter dem Gelände: mindestens 1 m darüber', () => {
    const chase = createChase(0);
    // Gelände steigt hinter der Figur steil an (x < 0 hoch).
    const hill = (x: number): number => (x < 0 ? 100 + -x * 3 : 100);
    const pose = chasePose(chase, rider(), (x) => hill(x));
    expect(pose.position.y).toBeGreaterThanOrEqual(hill(pose.position.x) + MIN_GROUND_CLEARANCE - 1e-9);
  });

  it('Abstand und Höhe wachsen gemeinsam mit dem Mausrad, 3 bis 20 m', () => {
    const chase = createChase(0);
    const near = createChase(0);
    near.distance = MIN_DISTANCE;
    const far = createChase(0);
    far.distance = MAX_DISTANCE;
    const dNear = chasePose(near, rider(), flat).position;
    const dFar = chasePose(far, rider(), flat).position;
    expect(-dNear.x).toBeLessThan(-chasePose(chase, rider(), flat).position.x);
    expect(-dFar.x).toBeGreaterThan(-dNear.x);
    expect(dFar.y).toBeGreaterThan(dNear.y);
  });
});

describe('Verfolgerkamera: Maus', () => {
  it('Mausrad: nach unten weiter weg, nach oben näher, immer 3 bis 20 m', () => {
    const chase = createChase(0);
    zoomChase(chase, 100, 0);
    expect(chase.distance).toBeGreaterThan(DEFAULT_DISTANCE);
    for (let i = 0; i < 100; i++) zoomChase(chase, 400, 0);
    expect(chase.distance).toBe(MAX_DISTANCE);
    for (let i = 0; i < 200; i++) zoomChase(chase, -400, 0);
    expect(chase.distance).toBe(MIN_DISTANCE);
    expect(wheelPixelsOf(3, 1)).toBe(48);
  });

  it('Ziehen dreht frei um die Figur und begrenzt den Höhenwinkel', () => {
    const chase = createChase(0);
    dragChase(chase, 100, 50);
    expect(chase.yawOffset).toBeGreaterThan(0);
    expect(chase.pitchOffset).toBeGreaterThan(0);
    dragChase(chase, 0, 1e6);
    expect(chase.pitchOffset).toBeLessThanOrEqual(1.1);
    dragChase(chase, 0, -1e6);
    expect(chase.pitchOffset).toBeGreaterThanOrEqual(-0.25);
  });

  it('der gezogene Versatz bleibt stehen, auch lange ohne Mausbewegung (keine Rückkehr)', () => {
    const chase = createChase(0);
    dragChase(chase, 200, 40);
    const yaw = chase.yawOffset;
    const pitch = chase.pitchOffset;
    for (let i = 0; i < 60 * 20; i++) advanceChase(chase, rider(), 1 / 60);
    expect(chase.yawOffset).toBe(yaw);
    expect(chase.pitchOffset).toBe(pitch);
  });

  it('eine neue Kamera übernimmt Abstand und Drehung der bisherigen', () => {
    const old = createChase(0);
    dragChase(old, 120, 30);
    zoomChase(old, 300, 0);
    const next = createChase(1, old);
    expect(next.heading).toBe(1);
    expect(next.yawOffset).toBe(old.yawOffset);
    expect(next.pitchOffset).toBe(old.pitchOffset);
    expect(next.distance).toBe(old.distance);
  });

  it('die Blickrichtung folgt der Fahrtrichtung mit Verzögerung', () => {
    const chase = createChase(0);
    advanceChase(chase, rider({ vx: 0, vz: 10, heading: Math.PI / 2 }), 0.1);
    expect(chase.heading).toBeGreaterThan(0);
    expect(chase.heading).toBeLessThan(Math.PI / 2);
    for (let i = 0; i < 600; i++) advanceChase(chase, rider({ vx: 0, vz: 10, heading: Math.PI / 2 }), 0.1);
    expect(chase.heading).toBeCloseTo(Math.PI / 2, 4);
  });
});

describe('Verfolgerkamera: Wackler', () => {
  it('Stärke proportional und gedeckelt, klingt ab, Versatz beschränkt auf die Stärke', () => {
    expect(shakeAmplitudeFor(0)).toBe(0);
    expect(shakeAmplitudeFor(10)).toBeCloseTo(0.1, 9);
    expect(shakeAmplitudeFor(1000)).toBe(0.2);
    let a = 0.5;
    for (let i = 0; i < 200; i++) a = decayShake(a, 0.05);
    expect(a).toBe(0);
    const o = shakeOffset(0.4, 1.234);
    expect(Math.abs(o.x)).toBeLessThanOrEqual(0.4);
    const zero = shakeOffset(0, 5);
    expect([Math.abs(zero.x), Math.abs(zero.y), Math.abs(zero.z)]).toEqual([0, 0, 0]);
  });
});

describe('Verfolgerkamera: Tempogefühl', () => {
  it('speedEffect: 0 im Stand, 1 bei Höchsttempo, monoton', () => {
    expect(speedEffect(0)).toBe(0);
    expect(speedEffect(SPEED_EFFECT_MIN)).toBe(0);
    expect(speedEffect(SPEED_EFFECT_MAX)).toBe(1);
    expect(speedEffect(80)).toBe(1);
    let last = 0;
    for (let v = 6; v <= 34; v += 2) {
      expect(speedEffect(v)).toBeGreaterThanOrEqual(last);
      last = speedEffect(v);
    }
  });

  it('Sichtfeld wächst mit dem Tempo, ohne Sprung, und erreicht den Höchstwert', () => {
    const chase = createChase(0);
    expect(fovFor(chase, 50)).toBe(50);
    let prev = 50;
    for (let i = 0; i < 600; i++) {
      advanceChase(chase, rider({ vx: SPEED_EFFECT_MAX }), 1 / 60);
      const fov = fovFor(chase, 50);
      expect(fov - prev).toBeLessThan(0.5);
      expect(fov).toBeGreaterThanOrEqual(prev);
      prev = fov;
    }
    expect(prev).toBeCloseTo(50 + FOV_BOOST_MAX, 1);
  });

  it('Nachziehen: Kamera liegt bei Tempo weiter hinten', () => {
    const slow = createChase(0);
    const fast = createChase(0);
    for (let i = 0; i < 600; i++) advanceChase(fast, rider({ vx: SPEED_EFFECT_MAX }), 1 / 60);
    const a = chasePose(slow, rider(), flat).position;
    const b = chasePose(fast, rider({ vx: SPEED_EFFECT_MAX }), flat).position;
    expect(a.x - b.x).toBeCloseTo(LAG_BACK_MAX, 1);
    // Die Kamera gleitet auf ihrer Blicklinie zurück: auch höher.
    expect(b.y).toBeGreaterThan(a.y);
  });

  it('je schneller, desto weiter hinten (stetig wachsend)', () => {
    let last = -Infinity;
    for (const v of [5, 10, 20, 30, SPEED_EFFECT_MAX]) {
      const chase = createChase(0);
      for (let i = 0; i < 600; i++) advanceChase(chase, rider({ vx: v }), 1 / 60);
      const back = -chasePose(chase, rider({ vx: v }), flat).position.x;
      expect(back).toBeGreaterThanOrEqual(last);
      last = back;
    }
  });

  it('beim Bremsen rückt die Kamera näher an die Figur', () => {
    const rolling = createChase(0);
    const braking = createChase(0);
    for (let i = 0; i < 120; i++) {
      advanceChase(rolling, rider({ vx: 20 }), 1 / 60);
      advanceChase(braking, rider({ vx: 20, braking: true }), 1 / 60);
    }
    const dist = (c: typeof rolling, r: ReturnType<typeof rider>): number => {
      const p = chasePose(c, r, flat).position;
      return Math.hypot(p.x, p.y - 100, p.z);
    };
    expect(dist(braking, rider({ vx: 20, braking: true }))).toBeLessThan(dist(rolling, rider({ vx: 20 })) - 1);
  });

  it('Rütteln: deterministisch, nur am Boden und schnell, gedeckelt', () => {
    const chase = createChase(0);
    const still = rumbleOffset(chase, 3);
    expect(Math.hypot(still.x, still.y, still.z)).toBe(0);
    for (let i = 0; i < 600; i++) advanceChase(chase, rider({ vx: 34 }), 1 / 60);
    expect(rumbleOffset(chase, 3.3)).toEqual(rumbleOffset(chase, 3.3));
    for (let t = 0; t < 5; t += 0.013) {
      const o = rumbleOffset(chase, t);
      expect(Math.hypot(o.x, o.y, o.z)).toBeLessThan(0.03);
    }
    for (let i = 0; i < 600; i++) advanceChase(chase, rider({ vx: 34, grounded: false }), 1 / 60);
    const o = rumbleOffset(chase, 3.3);
    expect(Math.hypot(o.x, o.y, o.z)).toBeLessThan(1e-6);
  });

  it('Sturz: Blickrichtung bleibt, auch wenn der Fahrer rutscht', () => {
    const chase = createChase(0);
    advanceChase(chase, rider({ vz: 10, heading: 0, fallen: true }), 1);
    expect(chase.heading).toBe(0);
  });
});

describe('Verfolgerkamera: Bremsversatz nach links', () => {
  it('Ziel nur beim Bremsen mit Tempo, nie im Sturz', () => {
    expect(brakeTarget(rider({ vx: 10, braking: true }))).toBe(1);
    expect(brakeTarget(rider({ vx: 10 }))).toBe(0);
    expect(brakeTarget(rider({ vx: BRAKE_MIN_SPEED - 0.5, braking: true }))).toBe(0);
    expect(brakeTarget(rider({ vx: 10, braking: true, fallen: true }))).toBe(0);
  });

  it('blendet mit rund 0,3 s Zeitkonstante ein und wieder aus, ohne Sprung', () => {
    const chase = createChase(0);
    const braking = rider({ vx: 10, braking: true });
    advanceChase(chase, braking, 0.3);
    expect(chase.brakeEase).toBeGreaterThan(0.55);
    expect(chase.brakeEase).toBeLessThan(0.7);
    for (let i = 0; i < 60; i++) advanceChase(chase, braking, 1 / 30);
    expect(chase.brakeEase).toBeGreaterThan(0.99);
    for (let i = 0; i < 90; i++) advanceChase(chase, rider({ vx: 10 }), 1 / 30);
    expect(chase.brakeEase).toBe(0);
  });

  it('die Kamera rückt um den Versatz nach links (Blick +x: links = −z), der Blickpunkt bleibt', () => {
    const base = createChase(0);
    const braked = createChase(0);
    braked.brakeEase = 1;
    const a = chasePose(base, rider(), flat);
    const b = chasePose(braked, rider(), flat);
    // Zusätzlich rückt sie beim Bremsen näher heran (Blick +x: Kamera wandert nach +x).
    expect(b.position.x - a.position.x).toBeCloseTo(BRAKE_CLOSER, 9);
    expect(b.position.z - a.position.z).toBeCloseTo(-BRAKE_SIDE_OFFSET, 9);
    expect(b.target).toEqual(a.target);
    // Blick talwärts (+z): links = +x
    const c = chasePose({ ...createChase(Math.PI / 2), brakeEase: 1 }, rider(), flat);
    const d = chasePose(createChase(Math.PI / 2), rider(), flat);
    expect(c.position.x - d.position.x).toBeCloseTo(BRAKE_SIDE_OFFSET, 9);
    expect(c.position.z - d.position.z).toBeCloseTo(BRAKE_CLOSER, 9);
  });
});

describe('Verfolgerkamera: im Lift', () => {
  const seated = (over: Partial<ChaseTarget> = {}): ChaseTarget => rider({ y: 12, seated: true, ...over });
  const flat = (): number => 0;

  it('sitzt flacher hinter dem Sitz und schaut die Liftlinie hinauf', () => {
    const chase = createChase(0);
    for (let i = 0; i < 600; i++) advanceChase(chase, seated(), 1 / 60);
    expect(chase.seatEase).toBe(1);
    const slope = (x: number): number => x * 0.4;
    const pose = chasePose(chase, seated({ y: 12 }), slope);
    const eye = pose.position.y - (12 + LOOK_HEIGHT);
    expect(eye).toBeLessThan(DEFAULT_DISTANCE * Math.tan(SEAT_ELEVATION) + 0.2);
    // Blickpunkt vorn höher als der Sitz: man schaut den Berg hinauf.
    expect(pose.target.x).toBeGreaterThan(10);
    expect(pose.target.y).toBeGreaterThan(12 + LOOK_HEIGHT);
  });

  it('der eigene Sitz bleibt am steilen Hang im Bild, auch herausgezoomt', () => {
    for (const grade of [0, 0.4, 0.8]) {
      for (const distance of [DEFAULT_DISTANCE, 15]) {
        const chase = createChase(0);
        chase.distance = distance;
        for (let i = 0; i < 600; i++) advanceChase(chase, seated(), 1 / 60);
        const hill = (x: number): number => x * grade;
        const pose = chasePose(chase, seated({ y: 12 }), hill);
        const p = pose.position;
        const pitch = (tx: number, ty: number, tz: number): number => Math.atan2(ty - p.y, Math.hypot(tx - p.x, tz - p.z));
        const view = pitch(pose.target.x, pose.target.y, pose.target.z);
        // Sitz (Blickpunkt-Höhe) und Unterkante des Sessels (1,5 m tiefer) liegen innerhalb des halben Sichtfelds (22,5°) unter der Bildmitte.
        expect(view - pitch(0, 12 + LOOK_HEIGHT, 0), `Steigung ${grade}, Abstand ${distance}`).toBeLessThanOrEqual(SEAT_VIEW_ABOVE + 1e-9);
        expect(view - pitch(0, 12 + LOOK_HEIGHT - 1.5, 0), `Steigung ${grade}, Abstand ${distance}`).toBeLessThan((22.5 * Math.PI) / 180);
      }
    }
  });

  it('darf im Lift bis unter den Sitz gezogen werden, nach dem Lift gleitet der Winkel zurück', () => {
    const chase = createChase(0);
    for (let i = 0; i < 600; i++) advanceChase(chase, seated(), 1 / 60);
    dragChase(chase, 0, -1e6);
    expect(chase.pitchOffset).toBeCloseTo(SEAT_MIN_PITCH_OFFSET, 6);
    const pose = chasePose(chase, seated(), flat);
    expect(pose.position.y).toBeLessThan(12);
    for (let i = 0; i < 600; i++) advanceChase(chase, rider(), 1 / 60);
    expect(chase.pitchOffset).toBeGreaterThanOrEqual(MIN_PITCH_OFFSET - 1e-3);
  });
});

describe('Verfolgerkamera: Ich-Sicht (Taste C)', () => {
  const flat = (): number => 0;

  it('C schaltet um, neue Kamera übernimmt die Ich-Sicht', () => {
    const chase = createChase(0);
    expect(chase.firstPerson).toBe(false);
    expect(toggleFirstPerson(chase)).toBe(true);
    expect(createChase(1, chase).firstPerson).toBe(true);
    expect(toggleFirstPerson(chase)).toBe(false);
  });

  it('Kamera an den Augen vor der Figur, Blick nach vorn leicht hinunter; sitzend tiefer', () => {
    const chase = createChase(0);
    toggleFirstPerson(chase);
    const standing = chasePose(chase, rider({ y: 0 }), flat);
    expect(standing.position.y).toBeCloseTo(FP_EYE_HEIGHT, 6);
    expect(standing.position.x).toBeCloseTo(FP_EYE_FORWARD, 6);
    expect(standing.target.x).toBeGreaterThan(standing.position.x + 5);
    expect(standing.target.y).toBeLessThan(standing.position.y);
    const seated = chasePose(chase, rider({ y: 12, seated: true }), flat);
    expect(seated.position.y).toBeCloseTo(12 + FP_EYE_HEIGHT_SEATED, 6);
  });

  it('Ziehen dreht den Blick: nach unten schaut hinunter, nach oben hinauf', () => {
    const chase = createChase(0);
    toggleFirstPerson(chase);
    dragChase(chase, 0, 1e6);
    const down = chasePose(chase, rider({ y: 0 }), flat);
    dragChase(chase, 0, -1e6);
    const up = chasePose(chase, rider({ y: 0 }), flat);
    expect(down.target.y).toBeLessThan(down.position.y - 5);
    expect(up.target.y).toBeGreaterThan(up.position.y + 5);
    // Der Winkel bleibt beim Weiterfahren stehen (kein Zurückgleiten), die Verfolgersicht behält ihren eigenen Winkel.
    for (let i = 0; i < 300; i++) advanceChase(chase, rider(), 1 / 60);
    expect(chase.fpPitch).toBeCloseTo(-FP_DRAG_PITCH_MAX, 6);
    expect(chase.pitchOffset).toBe(0);
    expect(chase.yawOffset).toBe(0);
  });

  it('eigener Maus-Versatz: jede Ansicht behält ihre Einstellung über das Umschalten mit C', () => {
    const chase = createChase(0);
    dragChase(chase, 200, 150);
    zoomChase(chase, 300, 0);
    const follow = { yaw: chase.yawOffset, pitch: chase.pitchOffset, distance: chase.distance };
    expect(follow.pitch).toBeGreaterThan(0.5);
    toggleFirstPerson(chase);
    expect(chase.fpYaw).toBe(0);
    expect(chase.fpPitch).toBe(0);
    dragChase(chase, 100, 50);
    const eye = { yaw: chase.fpYaw, pitch: chase.fpPitch };
    for (let i = 0; i < 120; i++) advanceChase(chase, rider(), 1 / 60);
    toggleFirstPerson(chase);
    for (let i = 0; i < 120; i++) advanceChase(chase, rider(), 1 / 60);
    expect(chase.yawOffset).toBeCloseTo(follow.yaw, 9);
    expect(chase.pitchOffset).toBeCloseTo(follow.pitch, 9);
    expect(chase.distance).toBeCloseTo(follow.distance, 9);
    toggleFirstPerson(chase);
    expect(chase.fpYaw).toBeCloseTo(eye.yaw, 9);
    expect(chase.fpPitch).toBeCloseTo(eye.pitch, 9);
  });
});

describe('Sichtfeld der Ich-Sicht', () => {
  it('rechnet waagerecht in senkrecht um: quadratisch gleich, breit kleiner', () => {
    expect(verticalFov(90, 1)).toBeCloseTo(90, 6);
    expect(verticalFov(100, 16 / 9)).toBeCloseTo(67.67, 1);
    expect(verticalFov(130, 16 / 9)).toBeLessThan(130);
    expect(verticalFov(100, 0)).toBeCloseTo(100, 6);
  });
});

describe('Ich-Sicht am Kopf', () => {
  it('rastet beim ersten Bild am übergebenen Augenpunkt ein und schaut in Körperrichtung', () => {
    const chase = createChase(0);
    toggleFirstPerson(chase);
    const eye = { x: 0.2, y: 1.2, z: 0.1 };
    const target = rider({ y: 0, heading: Math.PI / 2, eye });
    advanceChase(chase, target, 1 / 60);
    const pose = chasePose(chase, target, () => 0);
    expect(pose.position.x).toBeCloseTo(eye.x, 9);
    expect(pose.position.y).toBeCloseTo(eye.y, 9);
    expect(pose.position.z).toBeCloseTo(eye.z, 9);
    expect(pose.target.z - eye.z).toBeGreaterThan(5);
    expect(Math.abs(pose.target.x - eye.x)).toBeLessThan(1e-6);
  });

  it('Augenpunkt geglättet: die Fahrt kommt ohne Verzögerung, ein Kopfsprung (Hocke, IK-Zittern) weich', () => {
    const chase = createChase(0);
    toggleFirstPerson(chase);
    const at = (x: number, eyeY: number): ChaseTarget => rider({ x, y: 0, vx: 20, eye: { x: x + 0.1, y: eyeY, z: 0 } });
    advanceChase(chase, at(0, 1.6), 1 / 60);
    // 20 m/s Fahrt: die Kamera bleibt genau mit der Figur mit.
    advanceChase(chase, at(1 / 3, 1.6), 1 / 60);
    expect(chasePose(chase, at(1 / 3, 1.6), () => 0).position.x).toBeCloseTo(1 / 3 + 0.1, 6);
    // Kopf springt 0,5 m tiefer (Hocke): die Kamera bleibt an der Leine im Kopf (höchstens FP_EYE_LEASH_Y darüber), der Rest weich.
    advanceChase(chase, at(1 / 3, 1.1), 1 / 60);
    const first = chasePose(chase, at(1 / 3, 1.1), () => 0).position.y;
    expect(first).toBeLessThanOrEqual(1.1 + FP_EYE_LEASH_Y + 1e-9);
    expect(first).toBeGreaterThan(1.1);
    for (let i = 0; i < 360; i++) advanceChase(chase, at(1 / 3, 1.1), 1 / 60);
    expect(chasePose(chase, at(1 / 3, 1.1), () => 0).position.y).toBeCloseTo(1.1, 2);
  });

  it('Kamera bleibt im Kopf: langsam lenken (Körper legt sich 40 cm zur Seite, Drehung um 90°) zieht den Augenpunkt nicht heraus', () => {
    const chase = createChase(0);
    toggleFirstPerson(chase);
    let worst = 0;
    for (let i = 0; i < 240; i++) {
      const t = i / 60;
      const heading = Math.sin(t * 3) * (Math.PI / 2);
      const side = 0.4 * Math.sin(t * 5);
      // Auge 10 cm vor der Figur, dazu seitlich (rechts zur Skirichtung) gelehnt.
      const ex = Math.cos(heading) * 0.1 - Math.sin(heading) * side;
      const ez = Math.sin(heading) * 0.1 + Math.cos(heading) * side;
      const target = rider({ y: 0, heading, vx: 2, eye: { x: ex, y: 1.5, z: ez } });
      advanceChase(chase, target, 1 / 60);
      chase.speedEase = 0;
      const p = chasePose(chase, target, () => -100).position;
      worst = Math.max(worst, Math.hypot(p.x - ex, p.z - ez));
    }
    expect(worst).toBeLessThanOrEqual(FP_EYE_LEASH_XZ + 1e-9);
  });

  it('Wackeln wächst mit dem Tempo: Kopfnicken (Stockschub 1,2 Hz, ±10 cm) im Stand kaum, bei Höchsttempo deutlich', () => {
    const swing = (speedEase: number): number => {
      const chase = createChase(0);
      toggleFirstPerson(chase);
      let low = Infinity;
      let high = -Infinity;
      for (let i = 0; i < 600; i++) {
        const eyeY = 1.5 + 0.1 * Math.sin(2 * Math.PI * 1.2 * (i / 60));
        const target = rider({ y: 0, eye: { x: 0.1, y: eyeY, z: 0 } });
        advanceChase(chase, target, 1 / 60);
        chase.speedEase = speedEase;
        if (i < 300) continue;
        const y = chasePose(chase, target, () => 0).position.y;
        low = Math.min(low, y);
        high = Math.max(high, y);
      }
      return (high - low) / 2;
    };
    expect(swing(0)).toBeLessThan(0.1 - FP_EYE_LEASH_Y + 0.015);
    expect(swing(1)).toBeGreaterThan(0.06);
    expect(swing(1)).toBeGreaterThan(2 * swing(0));
    expect(firstPersonMotionGain(0)).toBeCloseTo(FP_MOTION_MIN, 9);
    expect(firstPersonMotionGain(1)).toBe(1);
  });

  it('Blickrichtung dreht weich nach (kein Sprung beim Lenken) und schaut in die Kurve', () => {
    const chase = createChase(0);
    toggleFirstPerson(chase);
    advanceChase(chase, rider({ y: 0, heading: 0 }), 1 / 60);
    // Richtung springt um 0,3 rad: je Bild (1/60 s) höchstens ein Bruchteil.
    advanceChase(chase, rider({ y: 0, heading: 0.3 }), 1 / 60);
    expect(chase.fpHeading).toBeGreaterThan(0);
    expect(chase.fpHeading).toBeLessThan(0.05);
    for (let i = 0; i < 120; i++) advanceChase(chase, rider({ y: 0, heading: 0.3, edge: 0.5 }), 1 / 60);
    expect(chase.fpHeading).toBeCloseTo(0.3 + 0.5 * FP_TURN_LOOK, 3);
    // Im Lift kein Blick in die Kurve.
    for (let i = 0; i < 120; i++) advanceChase(chase, rider({ y: 0, heading: 0.3, edge: 0.5, seated: true }), 1 / 60);
    expect(chase.fpHeading).toBeCloseTo(0.3, 3);
  });

  it('rollt in der Kurve mit (Rechtskurve kippt nach rechts = negativ), gedeckelt, nicht im Lift, Sturz oder in der Luft', () => {
    expect(firstPersonRollTarget(rider({ edge: 0.3 }))).toBeLessThan(0);
    expect(firstPersonRollTarget(rider({ edge: -0.3 }))).toBeGreaterThan(0);
    expect(firstPersonRollTarget(rider({ edge: 5 }))).toBeCloseTo(-FP_ROLL_MAX, 9);
    expect(firstPersonRollTarget(rider({ edge: 0.5, seated: true }))).toBe(0);
    expect(firstPersonRollTarget(rider({ edge: 0.5, fallen: true }))).toBe(0);
    expect(firstPersonRollTarget(rider({ edge: 0.5, grounded: false }))).toBe(0);
    const chase = createChase(0);
    toggleFirstPerson(chase);
    advanceChase(chase, rider({ y: 0 }), 1 / 60);
    for (let i = 0; i < 120; i++) advanceChase(chase, rider({ y: 0, edge: 0.4 }), 1 / 60);
    const pose = chasePose(chase, rider({ y: 0, edge: 0.4 }), () => 0);
    expect(pose.roll).toBeLessThan(0);
    expect(Math.abs(pose.roll ?? 0)).toBeLessThanOrEqual(FP_ROLL_MAX);
  });

  it('folgt dem Gelände: talwärts schaut man tiefer, bergauf höher, gedeckelt', () => {
    // Hang fällt nach +x (30 %).
    const slope = (x: number): number => -0.3 * x;
    expect(firstPersonSlopeTarget(rider({ y: 0 }), 0, slope)).toBeLessThan(-0.1);
    expect(firstPersonSlopeTarget(rider({ y: 0 }), Math.PI, slope)).toBeGreaterThan(0.1);
    expect(firstPersonSlopeTarget(rider({ y: 0 }), Math.PI / 2, slope)).toBeCloseTo(0, 9);
    expect(firstPersonSlopeTarget(rider({ y: 0 }), 0, (x) => -5 * x)).toBeCloseTo(-FP_SLOPE_MAX, 9);
    expect(firstPersonSlopeTarget(rider({ y: 0, seated: true }), 0, slope)).toBe(0);
    const chase = createChase(0);
    toggleFirstPerson(chase);
    const down = rider({ y: 0 });
    advanceChase(chase, down, 1 / 60, slope);
    const pose = chasePose(chase, down, slope);
    const flatChase = createChase(0);
    toggleFirstPerson(flatChase);
    advanceChase(flatChase, down, 1 / 60, () => 0);
    expect(pose.target.y - pose.position.y).toBeLessThan(chasePose(flatChase, down, () => -100).target.y - chasePose(flatChase, down, () => -100).position.y);
  });

  it('Sturz: blendet weich in die Verfolgersicht und nach dem Aufstehen zurück', () => {
    const chase = createChase(0);
    toggleFirstPerson(chase);
    const up = rider({ y: 0, eye: { x: 0.1, y: 1.6, z: 0 } });
    const down = rider({ y: 0, fallen: true, eye: { x: 0.5, y: 0.3, z: 0 } });
    advanceChase(chase, up, 1 / 60);
    advanceChase(chase, down, 1 / 60);
    expect(chase.fpFall).toBeGreaterThan(0);
    expect(chase.fpFall).toBeLessThan(0.1);
    for (let i = 0; i < 180; i++) advanceChase(chase, down, 1 / 60);
    expect(chase.fpFall).toBe(1);
    const pose = chasePose(chase, down, () => 0);
    // Ganz in der Verfolgersicht: hinter der Figur, ohne Rollen.
    expect(pose.position.x).toBeLessThan(-2);
    expect(pose.roll).toBe(0);
    for (let i = 0; i < 480; i++) advanceChase(chase, up, 1 / 60);
    expect(chase.fpFall).toBe(0);
    expect(chasePose(chase, up, () => 0).position.y).toBeCloseTo(1.6, 2);
  });

  it('Sturz zeigt immer die Grundstellung hinter der Figur, egal wie die Verfolgersicht zuletzt gedreht oder gezoomt war', () => {
    const chase = createChase(0);
    dragChase(chase, 600, 100);
    zoomChase(chase, 4000, 0);
    toggleFirstPerson(chase);
    const down = rider({ y: 0, fallen: true });
    advanceChase(chase, down, 1 / 60);
    for (let i = 0; i < 180; i++) advanceChase(chase, down, 1 / 60);
    const pose = chasePose(chase, down, () => 0);
    expect(pose.position.x).toBeLessThan(-DEFAULT_DISTANCE + 0.5);
    expect(pose.position.x).toBeGreaterThan(-DEFAULT_DISTANCE - 0.5);
    expect(Math.abs(pose.position.z)).toBeLessThan(0.5);
  });

  it('Hocke hebt den Blick weich (Hände unten im Bild statt mitten davor)', () => {
    const chase = createChase(0);
    toggleFirstPerson(chase);
    const upright = rider({ y: 0 });
    const tucked = rider({ y: 0, tuck: true });
    advanceChase(chase, upright, 1 / 60);
    const before = chasePose(chase, upright, () => 0);
    advanceChase(chase, tucked, 1 / 60);
    expect(chase.fpTuck).toBeGreaterThan(0);
    expect(chase.fpTuck).toBeLessThan(0.1);
    for (let i = 0; i < 120; i++) advanceChase(chase, tucked, 1 / 60);
    const after = chasePose(chase, tucked, () => 0);
    expect(after.target.y - after.position.y).toBeGreaterThan(before.target.y - before.position.y + 1);
  });

  it('Absetzen nach dem Lift: neue Kamera übernimmt Augenpunkt und Glättung (sitzend → stehend kommt weich)', () => {
    const chase = createChase(0);
    toggleFirstPerson(chase);
    advanceChase(chase, rider({ y: 0, seated: true }), 1 / 60);
    const next = createChase(0.5, chase);
    expect(next.fpEye?.y).toBeCloseTo(FP_EYE_HEIGHT_SEATED, 9);
    advanceChase(next, rider({ y: 0 }), 1 / 60);
    expect(chasePose(next, rider({ y: 0 }), () => 0).position.y).toBeLessThan(FP_EYE_HEIGHT);
  });
});

describe('Sichtfeld der Ich-Sicht: Tempo', () => {
  it('Tempo erweitert waagerecht um höchstens FP_FOV_BOOST_DEG; horizontalFov kehrt verticalFov um', () => {
    const chase = createChase(0);
    expect(firstPersonViewAngle(chase, 125)).toBe(125);
    chase.speedEase = 1;
    expect(firstPersonViewAngle(chase, 125)).toBe(125 + FP_FOV_BOOST_DEG);
    expect(horizontalFov(verticalFov(130, 16 / 9), 16 / 9)).toBeCloseTo(130, 9);
  });
});

describe('Ich-Sicht: Nackenbeugung beim Blick nach unten (Fehler 2.5.41)', () => {
  it('geradeaus kein Versatz, beim Blick steil nach unten wandert das Auge voll vor die Brust, dazwischen stetig', () => {
    expect(firstPersonNeckForward(-0.26)).toBe(0);
    expect(firstPersonNeckForward(0.5)).toBe(0);
    expect(firstPersonNeckForward(-1.0)).toBeCloseTo(NECK_FORWARD_MAX, 12);
    expect(firstPersonNeckForward(-1.3)).toBeCloseTo(NECK_FORWARD_MAX, 12);
    const mid = firstPersonNeckForward(-0.7);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(NECK_FORWARD_MAX);
    // Weit genug vor die Brust (Rumpf vorn ~0,15 m vor der Halsachse, Auge im Kopf ~0,1 m davor).
    expect(NECK_FORWARD_MAX).toBeGreaterThanOrEqual(0.2);
  });
});

