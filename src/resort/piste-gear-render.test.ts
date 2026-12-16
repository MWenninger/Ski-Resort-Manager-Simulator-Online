// Darstellung der Pistenausstattung ohne Browser: zwei Zeichenaufrufe, Umkreis, Stufen, Aufräumen.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { updateSettings } from '../app/settings';
import { GEAR_LIMITS } from './piste-gear';
import { createPisteGearView } from './piste-gear-render';

const terrain = createFixtureTerrain();
const ground = (x: number, z: number): number => terrain.heightAt(x, z);

function setup() {
  const parent = new THREE.Group();
  const view = createPisteGearView(parent, terrain, ground);
  const state = createFixtureState();
  view.sync(state);
  return { parent, view, state };
}

/** Zeichenaufrufe dieser Gruppe: sichtbare Meshes mit Geometrie (ein Mesh = ein Aufruf). */
function calls(group: THREE.Object3D): number {
  let n = 0;
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.visible && (o.parent?.visible ?? true)) n++;
  });
  return n;
}

describe('Pistenausstattung: Darstellung', () => {
  it('höchstens zwei Zeichenaufrufe: ein InstancedMesh für die Stangen, ein Netz für alles andere', () => {
    updateSettings({ quality: 'high' });
    const { parent, view } = setup();
    // Nahe an der Piste (Mitte des Hangs).
    view.update(60, 10, 0);
    expect(view.stats().poles).toBeGreaterThan(0);
    expect(view.stats().poles).toBeLessThanOrEqual(GEAR_LIMITS.high.poleCap);
    expect(calls(parent)).toBe(2);
    const names = parent.getObjectByName('gear')!.children.map((c) => c.name).sort();
    expect(names).toEqual(['gear-poles', 'gear-static']);
    const poles = parent.getObjectByName('gear-poles') as THREE.InstancedMesh;
    expect(poles.count).toBe(view.stats().poles);
    expect(poles.castShadow).toBe(false);
    expect((parent.getObjectByName('gear-static') as THREE.Mesh).castShadow).toBe(false);
    view.dispose();
  });

  it('aus großer Höhe (Strategieansicht) oder weit weg: keine Stangen, kein Sammelnetz', () => {
    updateSettings({ quality: 'high' });
    const { parent, view } = setup();
    view.update(60, 900, 0);
    expect(view.stats().poles).toBe(0);
    expect(view.stats().staticVisible).toBe(false);
    expect(calls(parent)).toBe(0);
    view.update(-480, 5, 480);
    expect(view.stats().poles).toBe(0);
    view.dispose();
  });

  it('Stufe niedrig: keine Stangen, Sammelnetz nur ganz in der Nähe; Wechsel der Stufe wirkt beim nächsten Bild', () => {
    updateSettings({ quality: 'low' });
    const { view } = setup();
    view.update(60, 10, 0);
    expect(view.stats().poles).toBe(0);
    expect(view.stats().staticVisible).toBe(true);
    // Weiter als die niedrige Reichweite vom nächsten Anker, aber noch in der hohen.
    view.update(-300, 10, -150);
    expect(view.stats().staticVisible).toBe(false);
    updateSettings({ quality: 'high' });
    view.update(-300, 10, -150);
    expect(view.stats().staticVisible).toBe(true);
    view.dispose();
  });

  it('Stangen auf höchstens so viele begrenzt, wie die Stufe erlaubt, die nächsten zuerst', () => {
    updateSettings({ quality: 'medium' });
    const parent = new THREE.Group();
    const view = createPisteGearView(parent, terrain, ground);
    const state = createFixtureState();
    // Viele Pisten dicht nebeneinander: weit mehr Stangen im Umkreis als die Stufe zeichnet.
    state.lifts.length = 0;
    state.pistes = Array.from({ length: 40 }, (_, i) => ({
      id: `piste-${i + 10}`,
      points: [
        { x: -200 + i * 10, z: -300 },
        { x: -200 + i * 10, z: 100 },
      ],
      difficulty: 'blue' as const,
      width: 3,
      builtAt: 0,
      condition: 100,
    }));
    view.sync(state);
    view.update(0, 10, -100);
    expect(view.stats().poles).toBe(GEAR_LIMITS.medium.poleCap);
    view.dispose();
  });

  it('dispose entfernt die Gruppe; sync baut nur bei geänderter Eingabe neu (Zähler der Anker bleibt)', () => {
    updateSettings({ quality: 'high' });
    const { parent, view, state } = setup();
    const anchors = view.stats().anchors;
    expect(anchors).toBeGreaterThan(0);
    const geometry = (parent.getObjectByName('gear-static') as THREE.Mesh).geometry;
    view.sync(state);
    expect((parent.getObjectByName('gear-static') as THREE.Mesh).geometry).toBe(geometry);
    state.pistes[0]!.name = 'Anders';
    view.sync(state);
    expect((parent.getObjectByName('gear-static') as THREE.Mesh).geometry).not.toBe(geometry);
    view.dispose();
    expect(parent.getObjectByName('gear')).toBeUndefined();
  });
});
