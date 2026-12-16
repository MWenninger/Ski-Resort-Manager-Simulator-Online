import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { RiderState } from './physics';
import { AIR_POSE, BRAKE_POSE, PUSH_POSE, RIDE_POSE, SIT_POSE, STAND_POSE, TUCK_POSE } from './pose';
import { RIDER_SEAT_SINK } from './lift-ride';
import { FP_EYE_LOCAL, SKI_CONTACT_POINTS, SKI_X, THIGH_RADIUS } from './rider-dims';
import { BONE } from './rider-figure-render';
import { createRiderFigure, hipHeight, jointAngles, pushStroke, RIDER_DEPTH_OFFSET, RIDER_FIGURE_SCALE, riderDepthPull, riderTriangleCount, SEATED_HIP_HEIGHT } from './rider-render';

function rider(over: Partial<RiderState> = {}): RiderState {
  return { x: 3, y: 10, z: -4, vx: 0, vy: 0, vz: 0, heading: 0, edge: 0, tuck: false, pushing: false, pushPhase: 0, braking: false, grounded: true, pisteId: null, pisteDistance: null, rock: false, ...over };
}
const UP = { x: 0, y: 1, z: 0 };

describe('Fahrerfigur', () => {
  it('Dreiecke: nah 3.000–4.400, mittel 400–800 (G-F: nicht mehr als vorher; Obergrenzen als Wächter)', () => {
    const near = riderTriangleCount('near');
    expect(near).toBeGreaterThan(3000);
    expect(near).toBeLessThanOrEqual(4400);
    const mid = riderTriangleCount('mid');
    expect(mid).toBeGreaterThan(400);
    expect(mid).toBeLessThanOrEqual(800);
  });

  it('ein Zeichenaufruf je Stufe: je ein SkinnedMesh nah und mittel auf demselben Skelett, nah sichtbar', () => {
    const figure = createRiderFigure(0xff0000);
    const meshes: THREE.SkinnedMesh[] = [];
    figure.group.traverse((o) => {
      if (o instanceof THREE.Mesh) meshes.push(o as THREE.SkinnedMesh);
    });
    expect(meshes).toHaveLength(2);
    expect(meshes.every((m) => m.isSkinnedMesh)).toBe(true);
    expect(meshes[0]!.skeleton).toBe(meshes[1]!.skeleton);
    expect(meshes.filter((m) => m.visible).map((m) => m.name)).toEqual(['rider-near']);
    // Stufenwechsel über THREE.LOD: aus 5 m nur nah, aus 40 m nur mittel.
    let lod: THREE.LOD | null = null;
    figure.group.traverse((o) => {
      if (o instanceof THREE.LOD) lod = o;
    });
    expect(lod).not.toBeNull();
    const camera = new THREE.PerspectiveCamera();
    const visibleAt = (distance: number): string[] => {
      camera.position.set(distance, 1, 0);
      camera.updateMatrixWorld(true);
      figure.group.updateMatrixWorld(true);
      (lod as unknown as THREE.LOD).update(camera);
      return meshes.filter((m) => m.visible).map((m) => m.name);
    };
    expect(visibleAt(5)).toEqual(['rider-near']);
    expect(visibleAt(40)).toEqual(['rider-mid']);
    expect(visibleAt(5)).toEqual(['rider-near']);
    figure.dispose();
  });

  it('Hüfte sinkt mit der Kniebeugung; die Beine bleiben ganz', () => {
    expect(hipHeight(0)).toBeGreaterThan(hipHeight(0.35));
    expect(hipHeight(0.35)).toBeGreaterThan(hipHeight(1));
    expect(hipHeight(1)).toBeGreaterThan(0.5);
    expect(hipHeight(0)).toBeLessThan(1.1);
  });

  it('Gelenkwinkel: Hocke lehnt weiter vor und beugt tiefer als Stand; Bremsen stellt die Ski parallel quer; Sitzen legt die Oberschenkel waagerecht', () => {
    const stand = jointAngles(STAND_POSE);
    const ride = jointAngles(RIDE_POSE);
    const tuck = jointAngles(TUCK_POSE);
    expect(stand.torsoLean).toBeLessThan(ride.torsoLean);
    expect(ride.torsoLean).toBeLessThan(tuck.torsoLean);
    expect(Math.abs(tuck.thigh)).toBeGreaterThan(Math.abs(stand.thigh));
    expect(Math.abs(stand.wedge)).toBe(0);
    expect(jointAngles(BRAKE_POSE).wedge).toBeLessThan(-0.5);
    expect(jointAngles(BRAKE_POSE).spread).toBe(0);
    const sit = jointAngles(SIT_POSE);
    expect(sit.thigh).toBeCloseTo(-1.5, 6);
    expect(sit.hipHeight).toBeLessThan(0.2);
    expect(jointAngles(AIR_POSE).hipHeight).toBeGreaterThan(sit.hipHeight);
  });

  it('setzt Position und Skirichtung; die Blickrichtung (+z lokal) folgt dem Kurs', () => {
    const figure = createRiderFigure(0xff0000);
    figure.snap(rider({ heading: Math.PI / 2 }), UP);
    expect(figure.group.position.toArray()).toEqual([3, 10, -4]);
    figure.group.updateMatrixWorld(true);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(figure.group.quaternion);
    // heading π/2 = +z
    expect(forward.z).toBeCloseTo(1, 6);
    expect(forward.x).toBeCloseTo(0, 6);
    const east = createRiderFigure(0xff0000);
    east.snap(rider({ heading: 0 }), UP);
    expect(new THREE.Vector3(0, 0, 1).applyQuaternion(east.group.quaternion).x).toBeCloseTo(1, 6);
    figure.dispose();
    east.dispose();
  });

  it('neigt sich mit dem Hang: die Hochachse folgt der Flächennormale', () => {
    const figure = createRiderFigure(0xff0000);
    const slope = new THREE.Vector3(0.3, 1, 0).normalize();
    figure.snap(rider({ heading: 0 }), slope);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(figure.group.quaternion);
    expect(up.distanceTo(slope)).toBeLessThan(1e-6);
    figure.dispose();
  });

  it('Ski-Unterseite liegt ohne Gelände genau auf dem Ursprung der Figur: Kontaktpunkte bei y = 0', () => {
    const figure = createRiderFigure(0xff0000);
    figure.snap(rider({ y: 0 }), UP);
    figure.group.position.set(0, 0, 0);
    figure.group.updateMatrixWorld(true);
    for (const ski of figure.skis) {
      for (const p of SKI_CONTACT_POINTS) expect(ski.localToWorld(new THREE.Vector3(p.x, p.y, p.z)).y).toBeCloseTo(0, 6);
    }
    figure.dispose();
  });

  it('beim Bremsen stehen beide Ski parallel quer zur Fahrt (gleich gedreht, Abstand der Bindungen unverändert)', () => {
    const figure = createRiderFigure(0xff0000);
    figure.snap(rider({ vx: 10, braking: true }), UP);
    const offsets: number[] = [];
    for (const ski of figure.skis) {
      ski.updateMatrix();
      const tip = new THREE.Vector3(0, 0, 1).applyMatrix4(ski.matrix);
      offsets.push(tip.x - ski.position.x);
    }
    expect(Math.abs(offsets[0] as number)).toBeGreaterThan(0.5);
    expect(offsets[0]).toBeCloseTo(offsets[1] as number, 6);
    figure.dispose();
  });

  it('Kurvenlage nach rechts kippt Becken und Rumpf nach rechts, die Wurzel bleibt im Lot; links umgekehrt', () => {
    const figure = createRiderFigure(0xff0000);
    // heading 0: vorwärts +x, rechts +z.
    const tilt = (edge: number): { root: number; pelvis: number; torso: number; hipZ: number } => {
      figure.snap(rider({ heading: 0, edge, vx: 12 }), UP);
      figure.group.updateMatrixWorld(true);
      const up = (o: THREE.Object3D): number => new THREE.Vector3(0, 1, 0).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion())).z;
      return { root: up(figure.group), pelvis: up(figure.bones.pelvis), torso: up(figure.bones.torso), hipZ: figure.bones.pelvis.getWorldPosition(new THREE.Vector3()).z - figure.group.position.z };
    };
    const right = tilt(0.5);
    expect(Math.abs(right.root)).toBeLessThan(1e-9);
    expect(right.pelvis).toBeGreaterThan(0.2);
    // Hüftknick: der Oberkörper neigt sich weniger als das Becken, aber in dieselbe Richtung.
    expect(right.torso).toBeGreaterThan(0.05);
    expect(right.torso).toBeLessThan(right.pelvis);
    // Die Hüfte wandert zur Kurveninnenseite, die Ski bleiben unter dem Ursprung.
    expect(right.hipZ).toBeGreaterThan(0.2);
    const left = tilt(-0.5);
    expect(left.pelvis).toBeLessThan(-0.2);
    expect(left.hipZ).toBeLessThan(-0.2);
    figure.dispose();
  });

  it('die Pose geht weich auf die Zielpose zu und rastet beim Einstieg hart ein', () => {
    const figure = createRiderFigure(0xff0000);
    figure.snap(rider(), UP);
    expect(figure.pose.crouch).toBe(STAND_POSE.crouch);
    figure.update(rider({ vx: 20, tuck: true }), UP, 0.05);
    expect(figure.pose.crouch).toBeGreaterThan(0);
    expect(figure.pose.crouch).toBeLessThan(TUCK_POSE.crouch);
    for (let i = 0; i < 100; i++) figure.update(rider({ vx: 20, tuck: true }), UP, 0.05);
    expect(figure.pose.crouch).toBeCloseTo(TUCK_POSE.crouch, 3);
    figure.dispose();
  });

  it('färbt die Jacke um und räumt beim dispose die Szene auf', () => {
    const scene = new THREE.Scene();
    const figure = createRiderFigure(0xff0000);
    scene.add(figure.group);
    // Die Jacke steckt in den Eckpunktfarben (ein Material für die ganze Figur): Zahl der Eckpunkte in Jackenfarbe vor und nach dem Umfärben.
    const count = (hex: number): number => {
      const want = new THREE.Color(hex);
      let n = 0;
      figure.group.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const colors = (o.geometry as THREE.BufferGeometry).getAttribute('color');
        for (let i = 0; i < colors.count; i++) {
          if (Math.abs(colors.getX(i) - want.r) < 1e-6 && Math.abs(colors.getY(i) - want.g) < 1e-6 && Math.abs(colors.getZ(i) - want.b) < 1e-6) n++;
        }
      });
      return n;
    };
    const red = count(0xff0000);
    expect(red).toBeGreaterThan(200);
    figure.setJacketColor(0x2f6fd0);
    expect(count(0xff0000)).toBe(0);
    expect(count(0x2f6fd0)).toBe(red);
    figure.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it('Stockschieben: die Arme pendeln im Takt, der Oberkörper klappt vor, ohne Schieben bleibt alles wie vorher', () => {
    // Arme vorn (Stöcke gesetzt) bei 0,5, hinten bei 0: der Oberarm schwingt im Raum von hinten nach vorn.
    const forward = (p: number): number => -(jointAngles(PUSH_POSE, p).upperArm + jointAngles(PUSH_POSE, p).torsoLean);
    expect(forward(0.5)).toBeGreaterThan(forward(0) + 0.8);
    expect(forward(0.25)).toBeGreaterThan(forward(0));
    expect(forward(0.25)).toBeLessThan(forward(0.5));
    // Stöcke: gesetzt (0,5) weniger geneigt als am Ende des Schubs (0 bzw. 1), in der Rückführung angehoben.
    const poleAbs = (p: number): number => {
      const a = jointAngles(PUSH_POSE, p);
      return a.pole + a.forearm - forward(p);
    };
    expect(poleAbs(0.5)).toBeLessThan(poleAbs(0.9));
    expect(poleAbs(0.25)).toBeGreaterThan(poleAbs(0.5));
    // Oberkörper klappt gegen Ende des Schubs weiter vor als beim Setzen.
    expect(jointAngles(PUSH_POSE, 0).torsoLean).toBeGreaterThan(jointAngles(PUSH_POSE, 0.5).torsoLean);
    // Der Zyklus ist periodisch und übersteht Werte außerhalb 0..1.
    expect(jointAngles(PUSH_POSE, 1.25).upperArm).toBeCloseTo(jointAngles(PUSH_POSE, 0.25).upperArm, 9);
    expect(jointAngles(PUSH_POSE, -0.75).upperArm).toBeCloseTo(jointAngles(PUSH_POSE, 0.25).upperArm, 9);
    expect(Number.isFinite(pushStroke(0.37).upper)).toBe(true);
    // Ohne Schiebegewicht hat der Takt keinen Einfluss.
    expect(jointAngles(TUCK_POSE, 0.5)).toEqual(jointAngles(TUCK_POSE, 0));
    expect(jointAngles({ ...PUSH_POSE, sit: 1 }, 0.5)).toEqual(jointAngles({ ...PUSH_POSE, sit: 1, push: 0 }, 0));
  });

  it('die Figur blendet in die Schiebepose weich ein und aus und hält beim Auslaufen den letzten Takt', () => {
    const figure = createRiderFigure(0xff0000);
    figure.snap(rider(), UP);
    expect(figure.pose.push).toBe(0);
    figure.update(rider({ pushing: true, pushPhase: 0.4 }), UP, 0.05);
    expect(figure.pose.push).toBeGreaterThan(0);
    expect(figure.pose.push).toBeLessThan(1);
    expect(figure.pushPhase).toBe(0.4);
    for (let i = 0; i < 100; i++) figure.update(rider({ pushing: true, pushPhase: 0.6 }), UP, 0.05);
    expect(figure.pose.push).toBeCloseTo(1, 3);
    expect(figure.pose.lean).toBeCloseTo(PUSH_POSE.lean, 3);
    // Schieben endet: Physik setzt den Takt auf 0, die Figur behält 0,6 und blendet die Schiebepose aus.
    figure.update(rider({ pushing: false, pushPhase: 0 }), UP, 0.05);
    expect(figure.pushPhase).toBe(0.6);
    expect(figure.pose.push).toBeLessThan(1);
    for (let i = 0; i < 100; i++) figure.update(rider(), UP, 0.05);
    expect(figure.pose.push).toBeCloseTo(0, 3);
    figure.snap(rider({ pushing: true, pushPhase: 0.2 }), UP);
    expect(figure.pose.push).toBe(1);
    expect(figure.pushPhase).toBe(0.2);
    figure.dispose();
  });
});

describe('Sitz im Lift: Maße von Figur und Fahrt', () => {
  it('Ursprung der sitzenden Figur liegt an der Unterkante des Gesäßes; sie sinkt höchstens ins Polster ein (lift-ride.ts)', () => {
    // Hüfte (Entwurfsmaß 0,1) minus Oberschenkelradius (0,095), im Weltmaß: knapp über dem Ursprung.
    expect(jointAngles(SIT_POSE).hipHeight).toBeCloseTo(SEATED_HIP_HEIGHT, 9);
    const thighBottom = (SEATED_HIP_HEIGHT - THIGH_RADIUS) * RIDER_FIGURE_SCALE;
    expect(thighBottom).toBeGreaterThanOrEqual(0);
    expect(thighBottom).toBeLessThan(0.05);
    // Die Fahrt setzt den Ursprung `RIDER_SEAT_SINK` unter die Polsteroberkante: die Oberschenkel liegen im Polster, nicht darüber.
    const bottomVsCushion = thighBottom - RIDER_SEAT_SINK;
    expect(bottomVsCushion).toBeGreaterThan(-0.15);
    expect(bottomVsCushion).toBeLessThanOrEqual(0);
  });
});


describe('Bein-IK an der echten Figur (Mangel A6): beide Ski liegen auf der Fläche', () => {
  /** Tiefster Kontaktpunkt je Ski gegen die Fläche (m, Weltmaß; negativ = steckt drin). */
  const contact = (figure: ReturnType<typeof createRiderFigure>, ground: (x: number, z: number) => number): number[] => {
    figure.group.updateMatrixWorld(true);
    return figure.skis.map((ski) => {
      let min = Infinity;
      for (const p of SKI_CONTACT_POINTS) {
        const w = ski.localToWorld(new THREE.Vector3(p.x, p.y, p.z));
        min = Math.min(min, w.y - ground(w.x, w.z));
      }
      return min;
    });
  };
  /** Abstand Ende des Unterschenkels ↔ Knöchel über dem Ski (m, Weltmaß): das Bein bleibt ganz. */
  const legGap = (figure: ReturnType<typeof createRiderFigure>, index: 0 | 1): number => {
    const end = figure.bones.shins[index].localToWorld(new THREE.Vector3(0, -0.42, 0));
    return end.distanceTo(figure.skis[index].localToWorld(new THREE.Vector3(0, 0.13, 0)));
  };
  // Querhang (Anstieg nach −x) mit Längsknick bei x = 1 und leichtem Gefälle in z.
  const ground = (x: number, z: number): number => -0.4 * x + 0.25 * z + 0.15 * Math.abs(x - 1);
  const normal = new THREE.Vector3(0.4, 1, -0.25).normalize();

  it('Aufkanten bis 1,0 rad, quer und längs zum Hang, Pflug, Hocke: tiefster Skipunkt innerhalb ±3 cm, Beine ganz', () => {
    const figure = createRiderFigure(0xff0000);
    for (const heading of [0, 0.8, Math.PI / 2, 2.5, -2]) {
      for (const over of [{ edge: 0 }, { edge: 0.5 }, { edge: 1 }, { edge: -1 }, { braking: true, vx: 4 }, { tuck: true, vx: 20 }] as Partial<RiderState>[]) {
        figure.snap(rider({ x: 1, y: ground(1, 0), z: 0, heading, vx: 12, ...over }), normal, false, ground);
        for (const d of contact(figure, ground)) {
          expect(d).toBeGreaterThan(-0.03);
          expect(d).toBeLessThan(0.03);
        }
        expect(legGap(figure, 0)).toBeLessThan(0.01);
        expect(legGap(figure, 1)).toBeLessThan(0.01);
      }
    }
    figure.dispose();
  });

  it('auch nach geglätteten Bildern (update) bleiben die Ski auf der Fläche; ohne Gelände liegen sie in der Ebene der Füße', () => {
    const figure = createRiderFigure(0xff0000);
    const state = rider({ x: 1, y: ground(1, 0), z: 0, heading: 0.3, vx: 15, edge: 0.9 });
    figure.snap(state, normal, false, ground);
    for (let i = 0; i < 20; i++) {
      state.x += 0.3;
      state.y = ground(state.x, state.z);
      figure.update(state, normal, 1 / 60, false, ground);
      for (const d of contact(figure, ground)) expect(Math.abs(d)).toBeLessThan(0.03);
    }
    figure.dispose();
  });

  it('am Querhang steht der bergseitige Ski höher und das Bein dort ist stärker gebeugt', () => {
    const figure = createRiderFigure(0xff0000);
    const slope = (_x: number, z: number): number => -0.5 * z;
    // heading 0: vorwärts +x, links −z ist bergauf.
    figure.snap(rider({ x: 0, y: 0, z: 0, heading: 0 }), new THREE.Vector3(0, 1, 0.5).normalize(), false, slope);
    figure.group.updateMatrixWorld(true);
    const [left, right] = figure.skis.map((ski) => ski.getWorldPosition(new THREE.Vector3()));
    expect(left!.y).toBeGreaterThan(right!.y + 0.05);
    const knee = (i: 0 | 1): number => {
      const hip = figure.bones.thighs[i].getWorldPosition(new THREE.Vector3());
      const ankle = figure.skis[i].localToWorld(new THREE.Vector3(0, 0.13, 0));
      return hip.distanceTo(ankle);
    };
    expect(knee(0)).toBeLessThan(knee(1));
    figure.dispose();
  });

  it('Sturz als Pose-Eingabe: die Figur legt sich zur Seite, beim Aufstehen kommt sie weich zurück', () => {
    const figure = createRiderFigure(0xff0000);
    figure.snap(rider(), UP);
    const hip = (): number => figure.bones.pelvis.position.y;
    const standing = hip();
    figure.setFallen(true);
    for (let i = 0; i < 40; i++) figure.update(rider(), UP, 0.05);
    expect(figure.pose.fall).toBeGreaterThan(0.99);
    expect(hip()).toBeLessThan(standing * 0.5);
    figure.setFallen(false);
    figure.update(rider(), UP, 0.05);
    expect(figure.pose.fall).toBeGreaterThan(0.5);
    for (let i = 0; i < 60; i++) figure.update(rider(), UP, 0.05);
    expect(figure.pose.fall).toBeLessThan(0.01);
    expect(hip()).toBeCloseTo(standing, 2);
    figure.dispose();
  });
  describe('Schleuderbremse (Hockey-Stop)', () => {
    const FAST = { vx: 10, vz: 0, braking: true };
    const yawOf = (o: THREE.Object3D): number => {
      const f = new THREE.Vector3(0, 0, 1).applyQuaternion(o.quaternion);
      return Math.atan2(f.x, f.z);
    };
    const settle = (figure: ReturnType<typeof createRiderFigure>, state: RiderState, seconds = 2): void => {
      for (let t = 0; t < seconds; t += 1 / 60) figure.update(state, UP, 1 / 60);
    };

    it('beim vollen Bremsen stehen beide Ski quer zur Fahrt (≥ 1,0 rad) und gleich gedreht', () => {
      const figure = createRiderFigure(0xff0000);
      figure.snap(rider({ ...FAST, braking: false, edge: 0.2 }), UP);
      settle(figure, rider({ ...FAST, edge: 0.2 }));
      const [a, b] = figure.skis.map(yawOf) as [number, number];
      expect(Math.abs(a)).toBeGreaterThan(1.0);
      expect(a).toBeCloseTo(b, 6);
      figure.dispose();
    });

    it('Oberkörper dreht gegen das Becken und schaut weiter in Fahrtrichtung; der Kopf auch', () => {
      const figure = createRiderFigure(0xff0000);
      figure.snap(rider({ ...FAST, braking: false }), UP);
      settle(figure, rider(FAST));
      const pelvis = figure.bones.pelvis.rotation.y;
      const torso = figure.bones.torso.rotation.y;
      const ski = yawOf(figure.skis[0]);
      expect(Math.abs(pelvis)).toBeGreaterThan(0.4);
      expect(Math.abs(pelvis)).toBeLessThan(Math.abs(ski));
      expect(Math.sign(torso)).toBe(-Math.sign(pelvis));
      expect(Math.abs(pelvis + torso)).toBeLessThan(0.15 * Math.abs(pelvis));
      figure.dispose();
    });

    it('im Stand wird zur ruhigen Bremsstellung zurückgeblendet (Ski fast parallel zur Blickrichtung)', () => {
      const figure = createRiderFigure(0xff0000);
      figure.snap(rider({ ...FAST, braking: false }), UP);
      settle(figure, rider(FAST));
      expect(Math.abs(yawOf(figure.skis[0]))).toBeGreaterThan(1);
      settle(figure, rider({ braking: true }), 2);
      expect(Math.abs(yawOf(figure.skis[0]))).toBeLessThan(0.1);
      expect(Math.abs(figure.bones.torso.rotation.y)).toBeLessThan(0.05);
      figure.dispose();
    });

    it('Seitenwahl: gehaltene Lenkung vor zuletzt gefahrener Kurve vor rechts', () => {
      const side = (before: Partial<RiderState> | null, during: Partial<RiderState>): number => {
        const figure = createRiderFigure(0xff0000);
        figure.snap(rider({ vx: 10, braking: false }), UP);
        if (before) settle(figure, rider({ vx: 10, ...before }), 0.5);
        settle(figure, rider({ ...FAST, ...during }), 1.5);
        const sign = Math.sign(yawOf(figure.skis[0]));
        figure.dispose();
        return sign;
      };
      // rechts = Spitzen nach rechts = lokal −x = negativer Winkel
      expect(side(null, {})).toBe(-1);
      expect(side(null, { edge: -0.3 })).toBe(1);
      expect(side(null, { edge: 0.3 })).toBe(-1);
      expect(side({ edge: -0.3 }, {})).toBe(1);
      expect(side({ edge: 0.3 }, {})).toBe(-1);
      expect(side({ edge: 0.3 }, { edge: -0.3 })).toBe(1);
    });
  });
});

describe('Ich-Sicht (G-F): nichts vom eigenen Körper ragt in die Kamera', () => {
  /** Kleinster Abstand (m, Weltmaß) eines Eckpunkts der nahen Stufe, der nicht am Kopf hängt, vom Augenpunkt. */
  const eyeClearance = (figure: ReturnType<typeof createRiderFigure>): number => {
    figure.group.updateMatrixWorld(true);
    let mesh: THREE.SkinnedMesh | null = null;
    figure.group.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh && o.name === 'rider-near') mesh = o;
    });
    const near = mesh as unknown as THREE.SkinnedMesh;
    const head = figure.bones.head;
    const eye = head.getWorldPosition(new THREE.Vector3());
    const q = head.getWorldQuaternion(new THREE.Quaternion());
    eye.add(new THREE.Vector3(FP_EYE_LOCAL.x, FP_EYE_LOCAL.y, FP_EYE_LOCAL.z).multiplyScalar(RIDER_FIGURE_SCALE).applyQuaternion(q));
    const position = near.geometry.getAttribute('position');
    const bones = near.geometry.getAttribute('skinIndex');
    const p = new THREE.Vector3();
    let min = Infinity;
    for (let i = 0; i < position.count; i++) {
      if (bones.getX(i) === BONE.head) continue;
      p.fromBufferAttribute(position, i);
      near.applyBoneTransform(i, p);
      p.applyMatrix4(near.matrixWorld);
      min = Math.min(min, p.distanceTo(eye));
    }
    return min;
  };

  it('Stand, Fahrt, Hocke, Kurve mit Stockeinsatz, Bremsen, Schieben, Sitzen: Abstand ≥ 0,17 m (nahe Ebene 0,15 m)', () => {
    const figure = createRiderFigure(0xff0000);
    const cases: { state: RiderState; seated?: boolean; turn?: boolean }[] = [
      { state: rider() },
      { state: rider({ vx: 12 }) },
      { state: rider({ vx: 22, tuck: true }) },
      { state: rider({ vx: 13, edge: 0.6 }), turn: true },
      { state: rider({ vx: 10, braking: true }) },
      { state: rider({ vx: 2, pushing: true, pushPhase: 0.5 }) },
      { state: rider({ vx: 2, pushing: true, pushPhase: 0 }) },
      { state: rider(), seated: true },
    ];
    for (const { state, seated, turn } of cases) {
      figure.snap(state, UP, seated ?? false);
      if (turn) {
        // Umkanten: Stockeinsatz läuft, Hand und Stock schwingen vor.
        for (let i = 0; i < 30; i++) figure.update({ ...state, edge: -0.6 }, UP, 1 / 60);
        for (let i = 0; i < 9; i++) figure.update(state, UP, 1 / 60);
      }
      expect(eyeClearance(figure)).toBeGreaterThanOrEqual(0.17);
    }
    figure.dispose();
  });
});


describe('Haltung nach Vorbild', () => {
  /** Lage (Raum der Figur, Entwurfsmaß) von Hand, Stockspitze, Knie und Becken je Seite nach dem Einrasten auf ebener Fläche. */
  const measure = (state: RiderState) => {
    const figure = createRiderFigure(0xff0000);
    figure.snap(state, UP, false, () => state.y);
    figure.group.updateMatrixWorld(true);
    let mesh: THREE.SkinnedMesh | null = null;
    figure.group.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh && !mesh) mesh = o;
    });
    const bones = (mesh as unknown as THREE.SkinnedMesh).skeleton.bones;
    const local = (v: THREE.Vector3): THREE.Vector3 => figure.group.worldToLocal(v);
    const sides = ([[1, BONE.handL, BONE.shinL], [-1, BONE.handR, BONE.shinR]] as const).map(([sign, hand, shin]) => ({
      sign,
      hand: local(bones[hand]!.getWorldPosition(new THREE.Vector3())),
      tip: local(bones[hand]!.localToWorld(new THREE.Vector3(0, -1.07, 0))),
      knee: local(bones[shin]!.getWorldPosition(new THREE.Vector3())),
    }));
    const pelvis = local(figure.bones.pelvis.getWorldPosition(new THREE.Vector3()));
    figure.dispose();
    return { sides, pelvis };
  };

  it('Stand und Fahrt: Hände auf Hüfthöhe neben dem Körper, Stöcke schräg nach hinten außen, Spitzen über dem Schnee und unter dem Knie', () => {
    for (const state of [rider(), rider({ vx: 10 })]) {
      const { sides, pelvis } = measure(state);
      for (const { sign, hand, tip, knee } of sides) {
        expect(Math.abs(hand.y - pelvis.y)).toBeLessThan(0.15);
        expect(Math.sign(hand.x)).toBe(sign);
        expect(Math.abs(hand.x)).toBeGreaterThan(0.25);
        expect(hand.z).toBeLessThan(0.45);
        expect(tip.z).toBeLessThan(hand.z - 0.3);
        expect(Math.sign(tip.x)).toBe(sign);
        expect(Math.abs(tip.x)).toBeGreaterThan(SKI_X + 0.1);
        expect(tip.y).toBeGreaterThan(0.05);
        expect(tip.y).toBeLessThan(knee.y);
      }
    }
  });

  it('Versatz zur Kamera: wie der alte Faktor bei streifendem Blick, klein bei steilem Blick, höchstens die halbe Entfernung', () => {
    const steep = riderDepthPull({ x: 0, y: 1.8, z: 0 }, { x: 0, y: 0, z: 1 }, UP, 1, 1000);
    const grazing = riderDepthPull({ x: 0, y: 3, z: -6 }, { x: 0, y: 0, z: 0 }, UP, 1, 1000);
    expect(steep).toBeLessThan(0.05);
    expect(grazing).toBeGreaterThan(steep);
    // Bei 6,7 m, Bildhöhe 1000 und 1/tan = 1: Tiefe je Bildpunkt ≈ 1,34 cm × cot (= 2) × Faktor.
    expect(grazing).toBeCloseTo(0.005 + RIDER_DEPTH_OFFSET * ((2 * Math.hypot(3, 6)) / 1000) * 2, 3);
    expect(riderDepthPull({ x: 0, y: 0.01, z: -6 }, { x: 0, y: 0, z: 0 }, UP, 1, 50)).toBeLessThan(3.01);
  });
});
