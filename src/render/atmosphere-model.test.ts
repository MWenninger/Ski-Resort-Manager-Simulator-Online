// Höhennebel, Entfernungsdunst, Himmel und Randfaktor. Die Formeln prüft die Referenzimplementierung (`atmosphere-reference.ts`,
// nur für Tests); der Abschnitt „GLSL gegen Referenz“ verbindet sie für Durchlass und Himmelsdunst mit dem echten GLSL-Text.
import { describe, expect, it } from 'vitest';
import { addBlock, createLand, ownedRects } from '../core/land';
import {
  ATMOSPHERE_FRAGMENT_GLSL,
  ATMOSPHERE_VERTEX_GLSL,
  DEFAULT_ATMOSPHERE_PARAMS,
  DISTANCE_HAZE_DENSITY,
  DISTANCE_HAZE_HEIGHT,
  EDGE_FAR_AMOUNT,
  EDGE_FOG_FULL,
  EDGE_NEAR_AMOUNT,
  EDGE_NEAR_DISTANCE,
  HAZE_LAND_FADE,
  LAND_RECT_SLOTS,
  PROFILE_HAZE_STRENGTH,
  VALLEY_FOG_DENSITY,
  VALLEY_FOG_HEIGHT,
} from './atmosphere-model';
import {
  edgeFogAmountFor,
  hazeLandFactorFor,
  hazeTransmittance,
  shadeSurface,
  skyColor,
  skyHazeAmount,
  type AtmosphereColors,
  type Rgb,
  type Vec3,
} from './atmosphere-reference';

const BASE = 1000;

/** Optische Dicke durch numerische Integration (Mittelpunktregel). */
function numericDepth(camY: number, ray: Vec3, steps = 10000): number {
  const length = Math.hypot(ray[0], ray[1], ray[2]);
  let tau = 0;
  for (let i = 0; i < steps; i++) {
    const y = camY + ray[1] * ((i + 0.5) / steps) - BASE;
    tau += VALLEY_FOG_DENSITY * Math.exp(-y / VALLEY_FOG_HEIGHT) + DISTANCE_HAZE_DENSITY * Math.exp(-y / DISTANCE_HAZE_HEIGHT);
  }
  return (tau * length) / steps;
}

const hazeAmount = (camY: number, ray: Vec3): number => 1 - hazeTransmittance(camY, BASE, ray);

describe('Durchlass längs des Sehstrahls', () => {
  it('analytisch gleich der numerischen Integration (auch waagerecht, abwärts, sehr hohe Kamera)', () => {
    const cases: [number, Vec3][] = [
      [BASE + 50, [4000, 0, 0]],
      [BASE + 50, [3000, 0.2, -1000]],
      [BASE + 300, [2500, 400, 1200]],
      [BASE + 1500, [-2000, -1400, 800]],
      [8000, [3000, -6800, 2000]],
      [8000, [100, -10, 0]],
      [BASE - 100, [1000, 1500, -500]],
      [BASE + 2000, [5000, 0.04, 5000]],
    ];
    for (const [camY, ray] of cases) {
      const tau = -Math.log(hazeTransmittance(camY, BASE, ray));
      expect(Math.abs(tau - numericDepth(camY, ray))).toBeLessThanOrEqual(1e-3 * Math.max(1, tau));
    }
  });

  it('Zielwerte: Tal waagerecht 4 km spürbar, in der Höhe und von oben schwach', () => {
    const valley = hazeAmount(BASE + 100, [4000, 0, 0]);
    expect(valley).toBeGreaterThanOrEqual(0.15);
    expect(valley).toBeLessThanOrEqual(0.35);
    expect(hazeAmount(BASE + 1500, [4000, 0, 0])).toBeLessThanOrEqual(0.1);
    // Kamera hoch über dem Tal, Blick 58° abwärts aufs Tal: kaum Dunst (Toleranz ≤ 0,15)
    const down = 58 * (Math.PI / 180);
    const length = 5000 / Math.sin(down);
    expect(hazeAmount(BASE + 5000, [Math.cos(down) * length, -5000, 0])).toBeLessThanOrEqual(0.15);
  });

  it('Dunst wächst mit dem Abstand; Profil-Stärke schwächt ihn', () => {
    let last = 0;
    for (let d = 100; d <= 9000; d += 200) {
      const amount = hazeAmount(BASE + 200, [d, -50, 0]);
      expect(amount).toBeGreaterThan(last);
      last = amount;
    }
    const full = 1 - hazeTransmittance(BASE + 200, BASE, [5000, 0, 0]);
    const profile = 1 - hazeTransmittance(BASE + 200, BASE, [5000, 0, 0], PROFILE_HAZE_STRENGTH);
    expect(profile).toBeLessThan(full);
    expect(profile).toBeGreaterThan(0);
  });
});

describe('Himmel', () => {
  it('am und unter dem Horizont ganz Dunst, nach oben stetig weniger, im Zenit unter 20 %', () => {
    for (const camY of [BASE, BASE + 800, 6000]) {
      expect(skyHazeAmount(camY, BASE, 0)).toBe(1);
      expect(skyHazeAmount(camY, BASE, -0.5)).toBe(1);
      expect(skyHazeAmount(camY, BASE, 1)).toBeLessThan(0.2);
      let last = 1;
      for (let y = 0.0005; y <= 1; y += 0.0005) {
        const amount = skyHazeAmount(camY, BASE, y);
        expect(amount).toBeLessThanOrEqual(last);
        expect(last - amount).toBeLessThan(0.02);
        last = amount;
      }
    }
  });

  it('höhere Kamera sieht weniger Dunst', () => {
    expect(skyHazeAmount(BASE + 3000, BASE, 0.2)).toBeLessThan(skyHazeAmount(BASE, BASE, 0.2));
  });
});

describe('Randfaktor und Dunst-Einsatz', () => {
  const rects = ownedRects(createLand());

  it('auf eigenem Land 0, auch am Gipfel- und Talrand der Karte', () => {
    for (const [x, z] of [[0, 0], [1999, 1999], [-2000, -2000], [0, -2000], [0, 2000], [1500, 1990]] as const) {
      expect(edgeFogAmountFor(rects, x, z)).toBe(0);
      expect(hazeLandFactorFor(rects, x, z)).toBe(0);
    }
  });

  it('ungekauftes Land lesbar: 30 % nach 150 m, bis 55 % am Kartenende, genau 1 erst 600 m dahinter', () => {
    expect(edgeFogAmountFor(rects, 2005, 0)).toBeLessThan(0.001);
    expect(edgeFogAmountFor(rects, 2000 + EDGE_NEAR_DISTANCE, 0)).toBeCloseTo(EDGE_NEAR_AMOUNT, 6);
    expect(edgeFogAmountFor(rects, 3000, 0)).toBeCloseTo(EDGE_FAR_AMOUNT, 6);
    expect(edgeFogAmountFor(rects, 3000 + EDGE_FOG_FULL / 2, 0)).toBeLessThan(1);
    expect(edgeFogAmountFor(rects, 3000 + EDGE_FOG_FULL, 0)).toBe(1);
    expect(edgeFogAmountFor(rects, 9000, 0)).toBe(1);
    // an allen vier Seiten
    expect(edgeFogAmountFor(rects, -3000 - EDGE_FOG_FULL, 0)).toBe(1);
    expect(edgeFogAmountFor(rects, 0, 2000 + EDGE_FOG_FULL)).toBe(1);
    expect(edgeFogAmountFor(rects, 0, -2000 - EDGE_FOG_FULL)).toBe(1);
    expect(edgeFogAmountFor(rects, 0, -2000 - EDGE_FOG_FULL / 2)).toBeGreaterThan(0.3);
  });

  it('nie fallend nach außen, stetig, zwischen 0 und 1', () => {
    for (const z of [0, -1900, 1500]) {
      let last = 0;
      for (let x = 0; x <= 4000; x += 10) {
        const value = edgeFogAmountFor(rects, x, z);
        expect(value).toBeGreaterThanOrEqual(last - 1e-12);
        expect(value - last).toBeLessThan(0.05);
        expect(value).toBeLessThanOrEqual(1);
        last = value;
      }
    }
    let last = 0;
    for (let z = 0; z >= -3000; z -= 10) {
      const value = edgeFogAmountFor(rects, 500, z);
      expect(value).toBeGreaterThanOrEqual(last - 1e-12);
      last = value;
    }
  });

  it('gekaufter Block wird klar, auch an seiner Kartenkante; Dunst setzt nach dem Abstand ein', () => {
    const land = createLand();
    addBlock(land, 5, 2); // x 2000..3000, z 0..1000
    const bought = ownedRects(land);
    expect(edgeFogAmountFor(bought, 2500, 500)).toBe(0);
    expect(edgeFogAmountFor(bought, 2990, 500)).toBe(0);
    expect(hazeLandFactorFor(bought, 2500, 500)).toBe(0);
    expect(edgeFogAmountFor(bought, 2500, -300)).toBeGreaterThan(EDGE_NEAR_AMOUNT);
    expect(hazeLandFactorFor(rects, 2000 + HAZE_LAND_FADE / 2, 0)).toBeCloseTo(0.5, 6);
    expect(hazeLandFactorFor(rects, 2000 + HAZE_LAND_FADE, 0)).toBe(1);
  });
});

describe('Kernbedingung: Boden bei Randfaktor 1 ist genau der Himmel dahinter', () => {
  const day = (warm: number): AtmosphereColors => ({
    sunDir: [Math.cos(0.4) * Math.sin(1 - warm), Math.sin(0.3 + 0.3 * (1 - warm)), Math.cos(0.4) * Math.cos(1 - warm)],
    haze: [0.7 + 0.25 * warm, 0.83 - 0.02 * warm, 0.93 - 0.2 * warm],
    sunHaze: [1, 0.94 - 0.13 * warm, 0.86 - 0.23 * warm],
    skyLow: [0.61, 0.78, 0.94],
    zenith: [0.25 + 0.1 * warm, 0.53, 0.82 - 0.04 * warm],
  });

  it('über Richtungen, Kamerahöhen, Tagesfarben und beliebige Bodenfarben', () => {
    const colors: Rgb[] = [[0, 0, 0], [1, 1, 1], [0.2, 0.6, 0.3]];
    for (const warm of [0, 0.5, 1]) {
      for (const camY of [BASE + 20, BASE + 1200, 7000]) {
        for (let a = 0; a < 12; a++) {
          for (const dy of [-0.9, -0.3, -0.02, 0, 0.05, 0.4]) {
            const ray: Vec3 = [Math.cos(a) * 3000, dy * 3000, Math.sin(a) * 3000];
            const length = Math.hypot(...ray);
            const dir: Vec3 = [ray[0] / length, ray[1] / length, ray[2] / length];
            const sky = skyColor(dir, camY, BASE, day(warm));
            for (const color of colors) {
              for (const land of [0, 0.4, 1]) {
                expect(shadeSurface(color, ray, camY, BASE, 1, land, day(warm))).toEqual(sky);
              }
            }
          }
        }
      }
    }
  });

  it('auf eigenem Land (Randfaktor 0, Dunst-Einsatz 0) bleibt die Farbe unverändert', () => {
    const color: Rgb = [0.3, 0.5, 0.7];
    expect(shadeSurface(color, [5000, -800, 200], BASE + 900, BASE, 0, 0, day(0.5))).toEqual(color);
  });
});

describe('GLSL mit Uniforms statt fester Zahlen', () => {
  it('Vertex: Rechteckliste, Rampen-Uniforms und Kartenende', () => {
    expect(ATMOSPHERE_VERTEX_GLSL).toContain(`uLandRects[ ${LAND_RECT_SLOTS} ]`);
    for (const name of ['uAtmoEdge', 'uAtmoRamp']) expect(ATMOSPHERE_VERTEX_GLSL).toContain(`uniform highp vec4 ${name};`);
    expect(ATMOSPHERE_VERTEX_GLSL).toContain('3000.0000, 2000.0000');
    // Rampen kommen aus den Uniforms, nicht mehr aus Zahlen
    expect(ATMOSPHERE_VERTEX_GLSL).not.toContain(EDGE_FOG_FULL.toFixed(4));
    expect(ATMOSPHERE_VERTEX_GLSL).not.toContain(HAZE_LAND_FADE.toFixed(4));
  });

  it('Fragment: Dichten aus Uniforms, gültiger Text', () => {
    for (const name of ['uAtmoFog', 'uAtmoRamp']) expect(ATMOSPHERE_FRAGMENT_GLSL).toContain(`uniform highp vec4 ${name};`);
    expect(ATMOSPHERE_FRAGMENT_GLSL).not.toContain('6.000000e-5');
    expect(ATMOSPHERE_FRAGMENT_GLSL).not.toContain(VALLEY_FOG_HEIGHT.toFixed(4));
    for (const text of [ATMOSPHERE_VERTEX_GLSL, ATMOSPHERE_FRAGMENT_GLSL]) {
      expect(text).not.toMatch(/undefined|NaN|Infinity|\$\{/);
      expect(text).not.toContain('discard');
    }
  });

  it('Standardparameter sind die Konstanten, Parameter wirken in der reinen Formel', () => {
    expect(DEFAULT_ATMOSPHERE_PARAMS).toMatchObject({
      valleyDensity: VALLEY_FOG_DENSITY,
      valleyHeight: VALLEY_FOG_HEIGHT,
      hazeDensity: DISTANCE_HAZE_DENSITY,
      hazeHeight: DISTANCE_HAZE_HEIGHT,
      edgeNearAmount: EDGE_NEAR_AMOUNT,
      edgeNearDistance: EDGE_NEAR_DISTANCE,
      edgeFarAmount: EDGE_FAR_AMOUNT,
      edgeFull: EDGE_FOG_FULL,
      landFade: HAZE_LAND_FADE,
    });
    const ray: [number, number, number] = [3000, -200, 1000];
    expect(hazeTransmittance(BASE + 500, BASE, ray)).toBe(hazeTransmittance(BASE + 500, BASE, ray, 1, DEFAULT_ATMOSPHERE_PARAMS));
    const dense = { ...DEFAULT_ATMOSPHERE_PARAMS, valleyDensity: VALLEY_FOG_DENSITY * 3 };
    expect(hazeTransmittance(BASE + 500, BASE, ray, 1, dense)).toBeLessThan(hazeTransmittance(BASE + 500, BASE, ray));
    expect(hazeLandFactorFor([], 100, 100, { ...DEFAULT_ATMOSPHERE_PARAMS, landFade: 1 })).toBe(1);
  });
});

/**
 * Übersetzt einfache GLSL-Funktionen (nur float/vec3-Parameter, keine Vektor-Arithmetik) aus dem echten Shader-Text in JavaScript,
 * damit die Referenzformeln gegen den Text geprüft werden, der wirklich im Shader läuft. Unbekannte Konstrukte lassen den Test
 * scheitern (die Übersetzung wirft oder liefert NaN), sie werden nie still übergangen.
 */
function compileGlsl(source: string, names: readonly string[]): Record<string, (...args: never[]) => number> {
  let js = '';
  for (const name of names) {
    const match = new RegExp(`float\\s+${name}\\s*\\(([^)]*)\\)\\s*\\{([\\s\\S]*?)\\n\\}`).exec(source);
    if (!match) throw new Error(`GLSL-Funktion ${name} fehlt im Shader-Text`);
    const params = (match[1] ?? '').split(',').map((part) => part.replace(/\bhighp\b/, '').trim().split(/\s+/));
    const vec3 = params.filter((p) => p[0] === 'vec3').map((p) => p[1] ?? '');
    let body = match[2] ?? '';
    for (const v of vec3) body = body.replace(new RegExp(`\\b${v}\\.([xyz])\\b`, 'g'), (_, c: string) => `${v}[${'xyz'.indexOf(c)}]`);
    body = body
      .replace(/\bhighp\s+/g, '')
      .replace(/\bfloat\s+(\w+)\s*=/g, 'const $1 =')
      .replace(/\b(exp|abs|max|min|pow|sqrt)\s*\(/g, 'Math.$1(')
      .replace(/\blength\(\s*(\w+)\s*\)/g, 'Math.hypot(...$1)');
    js += `function ${name}(${params.map((p) => p[p.length - 1]).join(', ')}) {${body}\n}\n`;
  }
  const make = new Function('uAtmoFog', 'uAtmoBase', 'uAtmoStrength', `${js}return { ${names.join(', ')} };`) as (
    fog: { x: number; y: number; z: number; w: number },
    base: number,
    strength: number,
  ) => Record<string, (...args: never[]) => number>;
  const p = DEFAULT_ATMOSPHERE_PARAMS;
  return make({ x: p.valleyDensity, y: 1 / p.valleyHeight, z: p.hazeDensity, w: 1 / p.hazeHeight }, BASE, 1);
}

describe('GLSL gegen Referenz (Durchlass und Himmelsdunst)', () => {
  const glsl = compileGlsl(ATMOSPHERE_FRAGMENT_GLSL, ['atmoLayer', 'atmoTransmittance', 'atmoSkyHaze']);
  const transmittance = glsl.atmoTransmittance as unknown as (camY: number, ray: Vec3) => number;
  const skyHaze = glsl.atmoSkyHaze as unknown as (camY: number, dirY: number) => number;
  const close = (a: number, b: number): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(b)));

  it('atmoTransmittance im Shader-Text = hazeTransmittance (Stichproben, auch u ≈ 0 und sehr hohe Kamera)', () => {
    const rays: Vec3[] = [[4000, 0, 0], [3000, 0.2, -1000], [2500, 400, 1200], [-2000, -1400, 800], [100, -10, 0], [5000, 0.04, 5000], [3000, -6800, 2000]];
    for (const camY of [BASE - 100, BASE + 50, BASE + 1500, 8000]) {
      for (const ray of rays) close(transmittance(camY, ray), hazeTransmittance(camY, BASE, ray));
    }
  });

  it('atmoSkyHaze im Shader-Text = skyHazeAmount', () => {
    for (const camY of [BASE, BASE + 800, 6000]) {
      for (const dirY of [-0.5, 0, 0.0001, 0.001, 0.05, 0.3, 1]) close(skyHaze(camY, dirY), skyHazeAmount(camY, BASE, dirY));
    }
  });

  it('Übersetzer erkennt eine geänderte GLSL-Formel (Gegenprobe)', () => {
    const broken = ATMOSPHERE_FRAGMENT_GLSL.replace('return 1.0 - exp( - column / max( dirY, 1.0e-4 ) );', 'return 1.0 - exp( - 2.0 * column / max( dirY, 1.0e-4 ) );');
    expect(broken).not.toBe(ATMOSPHERE_FRAGMENT_GLSL);
    const skyBroken = compileGlsl(broken, ['atmoSkyHaze']).atmoSkyHaze as unknown as (camY: number, dirY: number) => number;
    expect(Math.abs(skyBroken(BASE, 0.3) - skyHazeAmount(BASE, BASE, 0.3))).toBeGreaterThan(1e-3);
  });
});
