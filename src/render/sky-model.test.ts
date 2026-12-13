// Himmel und Fernberge. Seed-Werte, Form der Ketten, Strahl zur Ellipse, Wolkenwind und der GLSL-Text.
import { describe, expect, it } from 'vitest';
import { ATMOSPHERE_FRAGMENT_GLSL } from './atmosphere-model';
import {
  CLOUD_CELL,
  CLOUD_PERIOD,
  CLOUD_WIND,
  cloudOffset,
  PANORAMA_LAYERS,
  PANORAMA_WEIGHTS,
  panoramaRidge,
  panoramaSpec,
  rayEllipseFar,
  SKY_FRAGMENT_GLSL,
  skyDetailFor,
} from './sky-model';
import { BACKDROP_RING } from '../terrain/backdrop';
import { TERRAIN_HALF_DEPTH, TERRAIN_HALF_WIDTH } from '../core/terrain-edits';

const MIN = 1000;
const MAX = 2750;
const TREE = 1700;

describe('Fernberge: Seed-Werte', () => {
  it('gleicher Seed gleiche Werte, anderer Seed andere; Frequenzen ganzzahlig in ihren Bereichen', () => {
    const a = panoramaSpec(7, MIN, MAX, TREE);
    expect(panoramaSpec(7, MIN, MAX, TREE)).toEqual(a);
    expect(panoramaSpec(8, MIN, MAX, TREE)).not.toEqual(a);
    expect(a.ridge).toHaveLength(PANORAMA_LAYERS.length);
    for (const freq of a.freq) {
      for (const value of freq) expect(Number.isInteger(value)).toBe(true);
      expect(freq[0]).toBeLessThan(freq[1]);
      expect(freq[1]).toBeLessThan(freq[2]);
      expect(freq[2]).toBeLessThan(freq[3]);
    }
    expect(a.snowLine).toBeGreaterThan(TREE);
    expect(a.foot).toBeLessThan(MIN);
  });

  it('Kamm schließt bei 360° ohne Sprung (auch die Ableitung)', () => {
    const spec = panoramaSpec(42, MIN, MAX, TREE);
    for (let k = 0; k < PANORAMA_LAYERS.length; k++) {
      for (const side of [-1, 0, 0.5]) {
        const a = panoramaRidge(spec, k, Math.PI, side, 1);
        const b = panoramaRidge(spec, k, -Math.PI, side, 1);
        expect(Math.abs(a.height - b.height)).toBeLessThan(1e-6);
        expect(Math.abs(a.slope - b.slope)).toBeLessThan(1e-4 * Math.max(1, Math.abs(a.slope)));
      }
    }
  });

  it('Kamm ist stetig: benachbarte Winkel weichen wenig ab (keine Sprünge im Umlauf)', () => {
    const spec = panoramaSpec(3, MIN, MAX, TREE);
    const steps = 20000;
    for (let k = 0; k < PANORAMA_LAYERS.length; k++) {
      let previous = panoramaRidge(spec, k, -Math.PI, 0, 1).height;
      for (let i = 1; i <= steps; i++) {
        const theta = -Math.PI + (2 * Math.PI * i) / steps;
        const h = panoramaRidge(spec, k, theta, Math.sin(theta), 1).height;
        expect(Math.abs(h - previous)).toBeLessThan(40);
        previous = h;
      }
    }
  });

  it('Höhen: nahe Kette unter dem Gipfel der Karte, fernere im Mittel höher, hinter dem Gipfel höher als zur Talseite', () => {
    for (const seed of [1, 7, 42, 99]) {
      const spec = panoramaSpec(seed, MIN, MAX, TREE);
      const means: number[] = [];
      for (let k = 0; k < PANORAMA_LAYERS.length; k++) {
        let sum = 0;
        let top = -Infinity;
        for (let i = 0; i < 720; i++) {
          const theta = -Math.PI + (i / 720) * 2 * Math.PI;
          const h = panoramaRidge(spec, k, theta, 0, 1).height;
          sum += h;
          top = Math.max(top, panoramaRidge(spec, k, theta, -1, 1).height);
        }
        means.push(sum / 720);
        if (k === 0) expect(top).toBeLessThan(MAX);
        expect(top).toBeLessThan(MAX + 1500);
        expect(panoramaRidge(spec, k, 0.3, -1, 1).height).toBeGreaterThan(panoramaRidge(spec, k, 0.3, 1, 1).height);
      }
      expect(means[1]).toBeGreaterThan(means[0]!);
      expect(means[2]).toBeGreaterThan(means[1]!);
      expect(means[0]).toBeGreaterThan(MIN);
    }
  });

  it('„niedrig“ lässt nur die feinste Welle weg', () => {
    const spec = panoramaSpec(5, MIN, MAX, TREE);
    const full = panoramaRidge(spec, 1, 0.77, 0, 1).height;
    const low = panoramaRidge(spec, 1, 0.77, 0, 0).height;
    expect(Math.abs(full - low)).toBeLessThanOrEqual(PANORAMA_WEIGHTS[3] * spec.ridge[1]![1] + 1e-9);
    expect(PANORAMA_WEIGHTS.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });
});

describe('Fernberge: Lage der Ketten', () => {
  it('jede Ellipse umschließt den Kulissenring mit Abstand, fernere umschließen nähere', () => {
    const corner = { x: TERRAIN_HALF_WIDTH + BACKDROP_RING, z: TERRAIN_HALF_DEPTH + BACKDROP_RING };
    let previous = 0;
    for (const layer of PANORAMA_LAYERS) {
      expect((corner.x / layer.a) ** 2 + (corner.z / layer.b) ** 2).toBeLessThan(0.9);
      expect(layer.a - corner.x).toBeGreaterThan(1500);
      expect(layer.b - corner.z).toBeGreaterThan(1500);
      expect(layer.a).toBeGreaterThan(previous);
      previous = layer.a;
      expect(layer.clear).toBeGreaterThan(0);
      expect(layer.clear).toBeLessThanOrEqual(1);
    }
    for (let k = 1; k < PANORAMA_LAYERS.length; k++) expect(PANORAMA_LAYERS[k]!.clear).toBeLessThan(PANORAMA_LAYERS[k - 1]!.clear);
  });

  it('Strahl von innen trifft die Ellipse genau einmal, Treffpunkt liegt auf ihr', () => {
    const { a, b } = PANORAMA_LAYERS[0]!;
    for (const angle of [0, 0.7, 2, 3.1, -1.4]) {
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      const t = rayEllipseFar(500, -300, dx, dz, a, b);
      expect(t).not.toBeNull();
      const x = 500 + dx * t!;
      const z = -300 + dz * t!;
      expect((x / a) ** 2 + (z / b) ** 2).toBeCloseTo(1, 9);
    }
  });

  it('Kamera außerhalb (weit herausgezoomt): sieht die Kette jenseits der Karte, nicht die Rückseite vor sich; abgewandt kein Treffer', () => {
    const { a, b } = PANORAMA_LAYERS[0]!;
    const camX = -(a + 2000);
    const t = rayEllipseFar(camX, 0, 1, 0, a, b);
    expect(t).toBeCloseTo(2 * a + 2000, 6);
    expect(rayEllipseFar(camX, 0, -1, 0, a, b)).toBeNull();
    expect(rayEllipseFar(camX, 0, 0, 1, a, b)).toBeNull();
  });
});

describe('Wolken und Stufen', () => {
  it('Windversatz wächst mit der Anzeigezeit und springt beim Zurücksetzen um ganze Perioden', () => {
    const period = CLOUD_PERIOD * CLOUD_CELL;
    const [x0, z0] = cloudOffset(10);
    expect(x0).toBeCloseTo(CLOUD_WIND[0] * 10, 9);
    expect(z0).toBeCloseTo(CLOUD_WIND[1] * 10, 9);
    const seconds = period / CLOUD_WIND[0] + 3;
    const [x1] = cloudOffset(seconds);
    expect(x1).toBeGreaterThanOrEqual(0);
    expect(x1).toBeLessThan(period);
    const wrapped = CLOUD_WIND[0] * seconds - x1;
    expect(wrapped / period).toBeCloseTo(Math.round(wrapped / period), 6);
    // gemächlich: höchstens eine Zelle je Minute
    expect(Math.hypot(...CLOUD_WIND) * 60).toBeLessThan(CLOUD_CELL);
  });

  it('niedrig = 0, mittel und hoch = 1', () => {
    expect(skyDetailFor('low')).toBe(0);
    expect(skyDetailFor('medium')).toBe(1);
    expect(skyDetailFor('high')).toBe(1);
  });
});

describe('GLSL', () => {
  it('gültiger Text: keine offenen Platzhalter, kein discard, alle Uniforms deklariert', () => {
    expect(SKY_FRAGMENT_GLSL).not.toMatch(/undefined|NaN|Infinity|\$\{/);
    expect(SKY_FRAGMENT_GLSL).not.toContain('discard');
    for (const name of ['uSkySun', 'uSkyCloud', 'uPanoRidge', 'uPanoFreq', 'uPanoPhase', 'uPanoMisc']) {
      expect(SKY_FRAGMENT_GLSL).toMatch(new RegExp(`uniform [\\w ]*${name}\\b`));
    }
    expect(SKY_FRAGMENT_GLSL).toContain(`uPanoRidge[ ${PANORAMA_LAYERS.length} ]`);
    // Gewichte der Kamm-Wellen wie im TypeScript-Spiegel
    expect(SKY_FRAGMENT_GLSL).toContain(`vec4 w = vec4( ${PANORAMA_WEIGHTS.slice(0, 3).map((w) => w.toFixed(6)).join(', ')}, ${PANORAMA_WEIGHTS[3].toFixed(6)} * uSkyCloud.z );`);
    // Ferne Schnittstelle (größere Wurzel), wie `rayEllipseFar`
    expect(SKY_FRAGMENT_GLSL).toContain('float t = ( - qb + sqrt( disc ) ) / qa;');
  });

  it('Himmel: Zusätze in atmoSky, Scheibe nur mit ATMO_SKY, Berge zuletzt; Bausteine vor ihrer Benutzung', () => {
    const text = ATMOSPHERE_FRAGMENT_GLSL;
    const body = text.slice(text.indexOf('float cloud = extras'));
    expect(text).toContain('if ( extras <= 0.0 ) return mix( grad, atmoHaze( dir ), atmoSkyHaze( cameraPosition.y, dir.y ) );');
    expect(body).toMatch(/#ifdef ATMO_SKY\n\s*grad = skySunDisk\(/);
    expect(body.indexOf('skyClouds(')).toBeLessThan(body.indexOf('atmoSkyHaze('));
    expect(body.indexOf('atmoSkyHaze(')).toBeLessThan(body.indexOf('skyPanorama('));
    expect(text).toContain('vec3 atmoSky( vec3 dir ) {\n  return atmoSkyWith( dir, 1.0 );\n}');
    for (const name of ['vec3 atmoHaze(', 'float atmoTransmittance(', 'float skyCloudAmount(', 'vec3 skyPanorama(']) {
      expect(text.indexOf(name)).toBeGreaterThan(-1);
      expect(text.indexOf(name)).toBeLessThan(text.indexOf('vec3 atmoSkyWith('));
    }
    expect(text.indexOf('float atmoTransmittance(')).toBeLessThan(text.indexOf('vec3 skyPanorama('));
  });
});
