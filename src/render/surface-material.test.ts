// Materialfabrik und die Regel „in src/resort entsteht jedes Material über die Fabrik“.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { nodeFs } from '../testing/node';
import { createGlassMaterial, createSurfaceMaterial, createUnlitSurfaceMaterial, decalOffset } from './surface-material';

/** Dateien in src/resort, die ein Material selbst anlegen dürfen (Bedienoberfläche ohne Dunst, siehe atmosphere-coverage.test.ts). */
// Eigene Materialien mit Grund: Dorfzone (Umriss), Kaminrauch (Punkte mit eigenem Shader, ruft installAtmosphere selbst).
const OWN_MATERIAL = new Set(['village-render.ts', 'chimney-smoke-render.ts']);

describe('Materialfabrik', () => {
  const baseline = new THREE.MeshLambertMaterial().onBeforeCompile.toString();

  it('hängt den Atmosphäre-Baustein ein (Lambert, unbeleuchtet, Glas)', () => {
    for (const material of [createSurfaceMaterial({ vertexColors: true }), createUnlitSurfaceMaterial({ vertexColors: true }), createGlassMaterial(0.4)]) {
      expect(material.onBeforeCompile.toString()).not.toBe(baseline);
      material.dispose();
    }
  });

  it('Glas ist durchscheinend, doppelseitig und schreibt keine Tiefe', () => {
    const glass = createGlassMaterial(0.38);
    expect(glass).toMatchObject({ transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false, vertexColors: true });
    glass.dispose();
  });

  it('Polygon-Versatz je Stärke', () => {
    expect(decalOffset(3)).toEqual({ polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  });

  it('src/resort legt Materialien nur über die Fabrik an', () => {
    const files = nodeFs();
    if (!files) return;
    const direct: string[] = [];
    for (const name of files.readdirSync('src/resort')) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts') || OWN_MATERIAL.has(name)) continue;
      const text = files.readFileSync(`src/resort/${name}`, 'utf8');
      if (/new (THREE\.)?\w*Material\(/.test(text)) direct.push(name);
    }
    expect(direct).toEqual([]);
  });
});
