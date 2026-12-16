// Shader-Baustein für Dunst, Nebel und Himmel gegen die echten Shader von three.
import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { describe, expect, it } from 'vitest';
import { addBlock, createLand } from '../core/land';
import { DEFAULT_ATMOSPHERE_PARAMS, LAND_RECT_SLOTS, PROFILE_HAZE_STRENGTH } from './atmosphere-model';
import {
  atmosphereUniforms,
  getAtmosphereParams,
  resetAtmosphereParams,
  setAtmosphereParams,
  installAtmosphere,
  landRectsUniform,
  setAtmosphereLand,
  setAtmospherePanorama,
  setAtmosphereProfile,
  setSkyExtras,
  updateAtmosphere,
  updateSky,
  updateWeatherAtmosphere,
} from './atmosphere';
import { panoramaSpec } from './sky-model';
import { createBillboardMaterial } from '../terrain/billboard';
import { createTreeFadeUniform, installTreeFade } from '../terrain/tree-fade';
import { installProfileShader } from '../terrain/view';

interface Shader {
  vertexShader: string;
  fragmentShader: string;
  uniforms: Record<string, unknown>;
}

const LIB = {
  lambert: THREE.ShaderLib.lambert,
  basic: THREE.ShaderLib.basic,
  points: THREE.ShaderLib.points,
};

const compile = (material: THREE.Material, lib: { vertexShader: string; fragmentShader: string } = LIB.lambert): Shader => {
  const shader: Shader = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
  material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return shader;
};

const count = (text: string, part: string): number => text.split(part).length - 1;

describe('Anker in den Shadern von three', () => {
  it('lambert, basic, points: fog_vertex/fog_fragment vorhanden, mvPosition vor fog_vertex definiert', () => {
    for (const lib of Object.values(LIB)) {
      expect(lib.vertexShader).toContain('#include <fog_vertex>');
      expect(lib.fragmentShader).toContain('#include <fog_fragment>');
      expect(lib.vertexShader).toContain('#include <common>');
      expect(lib.fragmentShader).toContain('#include <common>');
      expect(lib.vertexShader.indexOf('#include <project_vertex>')).toBeGreaterThan(-1);
      expect(lib.vertexShader.indexOf('#include <project_vertex>')).toBeLessThan(lib.vertexShader.indexOf('#include <fog_vertex>'));
    }
    expect(THREE.ShaderChunk.project_vertex).toContain('vec4 mvPosition');
  });

  it('LineMaterial (Ausnahmeliste, für N4): Anker vorhanden', () => {
    const line = new LineMaterial();
    expect(line.vertexShader).toContain('#include <fog_vertex>');
    expect(line.fragmentShader).toContain('#include <fog_fragment>');
    line.dispose();
  });
});

describe('Baustein', () => {
  it('Oberfläche: Strahl und Randfaktor im Vertex, fog_fragment ersetzt ohne USE_FOG, kein discard', () => {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    installAtmosphere(material, 'surface');
    const shader = compile(material);
    expect(shader.vertexShader).toMatch(/#include <fog_vertex>\nvAtmoRay = \( vec4\( mvPosition\.xyz, 0\.0 \) \* viewMatrix \)\.xyz;/);
    expect(shader.vertexShader).toContain('atmoEdge( cameraPosition.xz + vAtmoRay.xz )');
    expect(shader.fragmentShader).not.toContain('#include <fog_fragment>');
    expect(shader.fragmentShader).toContain('atmoTransmittance( cameraPosition.y, vAtmoRay )');
    // Himmel nur bei Randfaktor > 0 (eigenes Land rechnet ihn nicht), Zusätze (Wolken, Glanz, Fernberge) erst ab 0,6, bei 1 voll.
    expect(shader.fragmentShader).toContain('if ( vAtmoEdge > 0.0 ) atmoColor = mix( atmoColor, atmoSkyWith( atmoDir, smoothstep( 0.60, 1.0, vAtmoEdge ) ), vAtmoEdge );');
    expect(shader.fragmentShader).not.toContain('#define ATMO_SKY');
    expect(shader.fragmentShader).not.toContain('discard');
    // Die Mischung steht nicht in einem USE_FOG-Block (gilt ohne scene.fog).
    const at = shader.fragmentShader.indexOf('vec3 atmoDir');
    // Bildweg W1a: Mischung linear vor dem Tone-Mapping (gleich auf jeder Qualitätsstufe), Hin- und Rückweg über sRGB.
    const tonemap = shader.fragmentShader.indexOf('#include <tonemapping_fragment>');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(tonemap);
    expect(shader.fragmentShader.slice(at, tonemap)).toContain('sRGBTransferOETF');
    expect(shader.fragmentShader.slice(at, tonemap)).toContain('sRGBTransferEOTF');
    expect(shader.fragmentShader.slice(shader.fragmentShader.indexOf('void main()'), tonemap)).not.toContain('USE_FOG');
    // Funktionen stehen vor ihrer Benutzung
    expect(shader.fragmentShader.indexOf('vec3 atmoSky(')).toBeLessThan(at);
    expect(shader.vertexShader.indexOf('vec2 atmoEdge(')).toBeLessThan(shader.vertexShader.indexOf('vAtmoRay = '));
  });

  it('Himmel: ATMO_SKY, nur Himmelsfarbe, keine Randfaktor-Varyings', () => {
    const material = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    installAtmosphere(material, 'sky');
    const shader = compile(material, LIB.basic);
    expect(shader.fragmentShader).toContain('#define ATMO_SKY');
    expect(shader.fragmentShader).toContain('gl_FragColor.rgb = sRGBTransferEOTF( vec4( atmoSky( atmoDir ), 1.0 ) ).rgb;');
    expect(shader.fragmentShader).not.toContain('vAtmoEdge');
    expect(shader.vertexShader).not.toContain('vAtmoEdge');
    expect(shader.vertexShader).toContain('vAtmoRay = ');
  });

  it('Oberfläche mit Dunst ohne Landgrenze (Morgennebel, Wetter) und Wolkenschatten vor dem Mischen zum Himmel', () => {
    const material = new THREE.MeshLambertMaterial();
    installAtmosphere(material, 'surface');
    const shader = compile(material);
    expect(shader.fragmentShader).toContain('* atmoMistTransmittance( cameraPosition.y, vAtmoRay );');
    const shade = shader.fragmentShader.indexOf('skyCloudShade( cameraPosition + vAtmoRay )');
    expect(shade).toBeGreaterThan(0);
    expect(shade).toBeLessThan(shader.fragmentShader.indexOf('if ( vAtmoEdge > 0.0 )'));
    // Der Himmel (und damit Randfaktor 1) bekommt denselben Dunst ohne Landgrenze.
    expect(shader.fragmentShader).toContain('return mix( atmoSkyClear( dir, extras ), atmoHaze( dir ), atmoMistSky( cameraPosition.y, dir.y ) );');
    expect(Object.keys(atmosphereUniforms)).toEqual(expect.arrayContaining(['uAtmoMist', 'uAtmoCloudShadow', 'uSkySunVis']));
  });

  it('ohne Morgen und bei sonnigem Wetter ist der Dunst ohne Landgrenze aus; Wolkenschatten nur mit Wolken', () => {
    updateWeatherAtmosphere(0, 140, 0, 2500, 0.3);
    expect(atmosphereUniforms.uAtmoMist.value.x).toBe(0);
    expect(atmosphereUniforms.uAtmoMist.value.z).toBe(0);
    expect(atmosphereUniforms.uAtmoMist.value.y).toBeCloseTo(1 / 140);
    expect(atmosphereUniforms.uAtmoCloudShadow.value.x).toBeCloseTo(0.3);
    setSkyExtras(false);
    updateWeatherAtmosphere(1e-3, 140, 0, 2500, 0.3);
    expect(atmosphereUniforms.uAtmoCloudShadow.value.x).toBe(0);
    setSkyExtras(true);
    updateWeatherAtmosphere(0, 140, 0, 2500, 0);
  });

  it('Points (für N4): Baustein greift', () => {
    const material = new THREE.PointsMaterial();
    installAtmosphere(material, 'surface');
    const shader = compile(material, LIB.points);
    expect(shader.vertexShader).toContain('vAtmoRay = ');
    expect(shader.fragmentShader).toContain('vAtmoEdge');
  });

  it('Uniforms sind zwischen den Materialien dasselbe Objekt', () => {
    const a = new THREE.MeshLambertMaterial();
    const b = new THREE.MeshBasicMaterial();
    installAtmosphere(a, 'surface');
    installAtmosphere(b, 'sky');
    const sa = compile(a);
    const sb = compile(b, LIB.basic);
    for (const name of Object.keys(atmosphereUniforms)) {
      expect(sa.uniforms[name]).toBeDefined();
      expect(sa.uniforms[name]).toBe(sb.uniforms[name]);
    }
    expect(sa.uniforms.uLandRects).toBe(landRectsUniform);
  });

  it('Programm-Schlüssel je Rolle verschieden, vorheriger Schlüssel bleibt, vorheriges onBeforeCompile läuft zuerst', () => {
    const plain = new THREE.MeshLambertMaterial();
    const sky = new THREE.MeshLambertMaterial();
    installAtmosphere(plain, 'surface');
    installAtmosphere(sky, 'sky');
    expect(plain.customProgramCacheKey()).not.toBe(sky.customProgramCacheKey());
    const earlier = new THREE.MeshLambertMaterial();
    let called = 0;
    earlier.onBeforeCompile = (shader) => {
      called++;
      shader.fragmentShader = `${shader.fragmentShader}\n// vorher`;
    };
    const before = earlier.customProgramCacheKey();
    installAtmosphere(earlier, 'surface');
    const shader = compile(earlier);
    expect(called).toBe(1);
    expect(shader.fragmentShader).toContain('// vorher');
    expect(earlier.customProgramCacheKey()).toContain(before);
    expect(earlier.customProgramCacheKey()).not.toBe(plain.customProgramCacheKey());
  });
});

describe('Materialien des Geländes', () => {
  it('Bildtafel: eigener Shader → Einblenden → Baustein; mvPosition aus bbWorld vor dem Strahl; Schlüssel bleiben', () => {
    const fade = createTreeFadeUniform(700);
    const material = createBillboardMaterial(new THREE.Texture(), fade);
    const shader = compile(material);
    const v = shader.vertexShader;
    expect(v.indexOf('vec4 mvPosition = viewMatrix * vec4( bbWorld, 1.0 );')).toBeGreaterThan(-1);
    expect(v.indexOf('vec4 mvPosition = viewMatrix * vec4( bbWorld, 1.0 );')).toBeLessThan(v.indexOf('vAtmoRay = '));
    expect(v).toContain('vTreeFade = ');
    expect(shader.fragmentShader).toContain('discard');
    const key = material.customProgramCacheKey();
    expect(key).toContain('tree-billboard');
    expect(key).toContain('treefade-billboard');
    expect(key.endsWith('|atmo-surface')).toBe(true);
    // Kulisse ohne Einblenden: anderer Schlüssel
    expect(createBillboardMaterial(new THREE.Texture()).customProgramCacheKey()).not.toBe(key);
  });

  it('Baum-Modell: Einblenden und Baustein zusammen', () => {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    installTreeFade(material, createTreeFadeUniform(700), 'model');
    installAtmosphere(material, 'surface');
    const shader = compile(material);
    expect(shader.vertexShader).toContain('vTreeFade = ');
    expect(shader.vertexShader).toContain('vAtmoRay = ');
    expect(material.customProgramCacheKey()).toContain('treefade-model');
  });

  it('Boden: Profil-Shader und Baustein; uLandRects je Stufe genau einmal deklariert und gebunden', () => {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    installProfileShader(material, { value: 0 });
    installAtmosphere(material, 'surface');
    const shader = compile(material);
    expect(count(shader.fragmentShader, 'uLandRects[')).toBeGreaterThan(0);
    expect(count(shader.fragmentShader, 'vec4 uLandRects[')).toBe(1);
    expect(count(shader.vertexShader, 'vec4 uLandRects[')).toBe(1);
    expect(shader.uniforms.uLandRects).toBe(landRectsUniform);
    expect(shader.uniforms.uProfile).toBeDefined();
    expect(shader.vertexShader).toContain('profileColor');
    expect(shader.fragmentShader).toContain('vAtmoEdge');
  });
});

describe('Zustand der Uniforms', () => {
  it('Landbesitz füllt die Rechtecke und räumt leere Plätze weg', () => {
    const rects = landRectsUniform.value;
    expect(rects).toHaveLength(LAND_RECT_SLOTS);
    const land = createLand();
    addBlock(land, 0, 1);
    setAtmosphereLand(land);
    expect(rects[0]!.toArray()).toEqual([-2000, -2000, 2000, 2000]);
    expect(rects[1]!.toArray()).toEqual([-3000, -1000, -2000, 0]);
    expect(rects[2]!.x).toBeGreaterThan(1e6);
    setAtmosphereLand(createLand());
    expect(rects[1]!.x).toBeGreaterThan(1e6);
  });

  it('Tagesfarben kommen als sRGB-Werte an (wie die Hex-Farben), Talboden und Sonne', () => {
    updateAtmosphere(
      {
        direction: new THREE.Vector3(0, 2, 0),
        haze: new THREE.Color(0xb4d4ee),
        sunHaze: new THREE.Color(0xfff0dc),
        skyLow: new THREE.Color(0x9cc8f0),
        zenith: new THREE.Color(0x3f86d0),
      },
      1234,
    );
    const haze = atmosphereUniforms.uAtmoHaze.value;
    expect(haze.x).toBeCloseTo(0xb4 / 255, 4);
    expect(haze.y).toBeCloseTo(0xd4 / 255, 4);
    expect(haze.z).toBeCloseTo(0xee / 255, 4);
    expect(atmosphereUniforms.uAtmoZenith.value.x).toBeCloseTo(0x3f / 255, 4);
    expect(atmosphereUniforms.uAtmoSunDir.value.toArray()).toEqual([0, 1, 0]);
    expect(atmosphereUniforms.uAtmoBase.value).toBe(1234);
  });

  it('Höhenprofil schwächt den Dunst, danach wieder voll', () => {
    setAtmosphereProfile(true);
    expect(atmosphereUniforms.uAtmoStrength.value).toBe(PROFILE_HAZE_STRENGTH);
    setAtmosphereProfile(false);
    expect(atmosphereUniforms.uAtmoStrength.value).toBe(1);
  });
});

describe('Regler (Uniforms für Dichten und Rampen)', () => {
  it('Standardwerte der Uniforms sind die Konstanten', () => {
    resetAtmosphereParams();
    const p = getAtmosphereParams();
    for (const key of Object.keys(DEFAULT_ATMOSPHERE_PARAMS) as (keyof typeof DEFAULT_ATMOSPHERE_PARAMS)[]) {
      expect(p[key]).toBeCloseTo(DEFAULT_ATMOSPHERE_PARAMS[key], 9);
    }
    expect(atmosphereUniforms.uAtmoFog.value.toArray()).toEqual([6e-5, 1 / 500, 2e-5, 1 / 6000]);
  });

  it('set ändert nur die genannten Werte, reset stellt sie wieder her', () => {
    setAtmosphereParams({ valleyDensity: 1e-4, edgeFull: 900 });
    const p = getAtmosphereParams();
    expect(p.valleyDensity).toBe(1e-4);
    expect(p.edgeFull).toBe(900);
    expect(p.hazeHeight).toBeCloseTo(6000, 6);
    resetAtmosphereParams();
    expect(getAtmosphereParams().valleyDensity).toBeCloseTo(6e-5, 12);
  });

  it('beide Shader-Texte lesen die Uniforms', () => {
    const material = new THREE.MeshLambertMaterial();
    installAtmosphere(material, 'surface');
    const shader: Shader = { ...THREE.ShaderLib.lambert, uniforms: {} };
    material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as never);
    expect(shader.uniforms).toHaveProperty('uAtmoFog');
    expect(shader.uniforms).toHaveProperty('uAtmoEdge');
    expect(shader.uniforms).toHaveProperty('uAtmoRamp');
    // Wolken, Sonne und Fernberge laufen über dieselben Uniforms (auch Böden, weil die Kulisse bei Randfaktor 1 Himmel ist).
    for (const name of ['uSkySun', 'uSkyCloud', 'uPanoRidge', 'uPanoFreq', 'uPanoPhase', 'uPanoMisc']) expect(shader.uniforms).toHaveProperty(name);
  });

  it('Himmelsdetail, Wolkenwind, Sonnenfarbe und Fernberge landen in den Uniforms', () => {
    updateSky(0, 120, 340);
    expect(atmosphereUniforms.uSkyCloud.value.toArray().slice(0, 3)).toEqual([120, 340, 0]);
    updateSky(1, 0, 0);
    updateAtmosphere(
      {
        direction: new THREE.Vector3(0, 1, 0),
        haze: new THREE.Color(0xb4d4ee),
        sunHaze: new THREE.Color(0xfff0dc),
        skyLow: new THREE.Color(0x9cc8f0),
        zenith: new THREE.Color(0x3f86d0),
        sunColor: new THREE.Color(0xffd09a),
      },
      1000,
    );
    expect(atmosphereUniforms.uSkySun.value.y).toBeCloseTo(0xd0 / 255, 4);
    const spec = panoramaSpec(9, 1000, 2700, 1700);
    setAtmospherePanorama(spec);
    expect(atmosphereUniforms.uPanoMisc.value.w).toBe(1);
    expect(atmosphereUniforms.uPanoRidge.value[2]!.toArray()).toEqual([...spec.ridge[2]!]);
    expect(atmosphereUniforms.uPanoFreq.value[0]!.toArray()).toEqual([...spec.freq[0]!]);
    setAtmospherePanorama(null);
    expect(atmosphereUniforms.uPanoMisc.value.w).toBe(0);
  });

  it('Kuppel und Kulisse rufen dieselbe Himmelsfunktion (Kernbedingung), nur die Kuppel zeichnet die Sonnenscheibe', () => {
    const sky = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    installAtmosphere(sky, 'sky');
    const ground = new THREE.MeshLambertMaterial();
    installAtmosphere(ground, 'surface');
    const skyShader = compile(sky, LIB.basic);
    const groundShader = compile(ground);
    // atmoSky( dir ) = atmoSkyWith( dir, 1.0 ): der Boden bei Randfaktor 1 nimmt dieselben Zusätze voll.
    for (const shader of [skyShader, groundShader]) expect(shader.fragmentShader).toContain('return atmoSkyWith( dir, 1.0 );');
    expect(groundShader.fragmentShader).toContain('smoothstep( 0.60, 1.0, vAtmoEdge )');
    expect(skyShader.fragmentShader.indexOf('#define ATMO_SKY')).toBeLessThan(skyShader.fragmentShader.indexOf('#ifdef ATMO_SKY'));
    expect(groundShader.fragmentShader).not.toContain('#define ATMO_SKY');
  });
});
