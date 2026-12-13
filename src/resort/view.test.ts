// View-Test mit Fake-Szene: Bau, Abriss, Ausbau und Terraforming spiegeln sich in der Szene,
// und jedes entfernte Darstellungsobjekt gibt seine Geometrien frei (Dispose-Zählung).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DriveMode, type ViewContext } from '../app/view';
import { createFixtureGame, createFixtureTerrain } from '../core/testing/fixture';
import { createLiftUsage, type Garage, type Hotel, type Hut, type Lift, type Piste } from '../core/state';
import type { Terrain } from '../core/terrain';
import { createResortView } from './view';

type MutableTerrain = { -readonly [K in keyof Terrain]: Terrain[K] };

function setup() {
  const game = createFixtureGame();
  const terrain = { ...createFixtureTerrain() } as MutableTerrain;
  const scene = new THREE.Scene();
  const ctx = {
    scene,
    game,
    terrain: terrain as Terrain,
    renderer: { getSize: (v: THREE.Vector2) => v.set(800, 600) },
    tools: { active: 'none' },
    display: { time: 0 },
    drive: new DriveMode(),
  } as unknown as ViewContext;
  const view = createResortView(ctx);
  const root = (): THREE.Object3D => scene.getObjectByName('resort')!;
  /** Geometrien unter dem Wurzelknoten; ein Zähler hängt an jedem „dispose“-Ereignis. */
  const geometries = new Set<THREE.BufferGeometry>();
  let disposedGeometries = 0;
  const track = (): void => {
    root().traverse((o) => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      if (!g || geometries.has(g)) return;
      geometries.add(g);
      g.addEventListener('dispose', () => disposedGeometries++);
    });
  };
  return {
    ctx,
    game,
    terrain,
    scene,
    view,
    root,
    track,
    disposed: () => disposedGeometries,
    names: () => root().children.map((c) => c.name).filter(Boolean),
  };
}

const hut = (id: string, x: number, level = 1): Hut => ({ id, type: 'lodge', level, position: { x, z: 100 }, builtAt: 0 });
const garage = (id: string, x: number): Garage => ({ id, name: 'Garage', position: { x, z: 120 }, cats: 1, builtAt: 0 });
const hotel = (id: string, x: number, beds = 150): Hotel => ({ id, name: 'Hotel', position: { x, z: 220 }, beds, builtAt: 0 });
const lift = (id: string, x: number, type: Lift['type'] = 'chair4'): Lift => ({
  id,
  type,
  bottom: { x, z: 250 },
  top: { x, z: -150 },
  capacityPerMinute: 20,
  speed: 5,
  builtAt: 0,
  feeder: true,
  usage: createLiftUsage(0),
});
const piste = (id: string, x: number): Piste => ({
  id,
  points: [
    { x, z: -150 },
    { x: x + 20, z: 0 },
    { x, z: 240 },
  ],
  difficulty: 'blue',
  width: 20,
  builtAt: 0,
  condition: 100,
});

/** Anzahl der Kinder der Wurzel (Anlagen, Verbindungslinien, Dorfzone, Parkplatz). */
const childCount = (t: ReturnType<typeof setup>): number => t.root().children.length;

describe('createResortView (Fake-Szene)', () => {
  it('Bau: neue Anlagen erscheinen in der Szene, ohne Änderung bleibt alles gleich', () => {
    const t = setup();
    t.view.update(0.1);
    const base = childCount(t);
    t.game.state.huts.push(hut('h1', -100));
    t.game.state.garages.push(garage('g1', -150));
    t.game.state.hotels.push(hotel('t1', 200));
    t.game.state.lifts.push(lift('lift-9', 120));
    t.game.state.pistes.push(piste('piste-9', 160));
    t.view.update(0.1);
    expect(childCount(t)).toBe(base + 5);
    t.view.update(0.1);
    t.view.update(0.1);
    expect(childCount(t)).toBe(base + 5);
    t.view.dispose();
  });

  it('wechselt die gezeichnete Bodenfläche (Fein-Bereich), setzt das Pistenband dort im selben Aufruf die neuen Höhen', () => {
    const t = setup();
    t.game.state.pistes.push(piste('piste-9', 160));
    t.view.update(0.1);
    const mesh = t.root().getObjectByName('piste-9') as THREE.Mesh;
    const pos = mesh.geometry.getAttribute('position');
    const before = pos.getY(0);
    // Neue Bodenfunktion 2 m höher, gemeldet für einen Bereich um die ganze Piste.
    const lifted = (x: number, z: number): number => t.terrain.heightAt(x, z) + 2;
    t.ctx.drive.setGroundHeight(lifted);
    t.ctx.drive.groundChanged([{ x0: -1000, z0: -1000, x1: 1000, z1: 1000 }]);
    expect(pos.getY(0)).toBeCloseTo(lifted(pos.getX(0), pos.getZ(0)) + 0.01, 4);
    expect(pos.getY(0)).not.toBeCloseTo(before, 1);
    t.view.dispose();
  });

  it('Schatten (W1L-b): nur die nahe Stufe der Lifte wirft Schatten, mittlere und ferne nicht', () => {
    const t = setup();
    t.game.state.lifts.push(lift('lift-9', 120, 'chair6'));
    t.view.update(0.1);
    const group = t.root().children.find((c) => c.name === 'lift-9');
    if (!group) throw new Error('Lift fehlt');
    const names = group.children.map((c) => c.name);
    expect(names).toContain('carriers-near');
    expect(names).toContain('carriers-mid');
    for (const child of group.children) {
      // auch Seile und Glas (Stationsglas, Fahrzeugglas) werfen keinen Schatten.
      const glass = child.name.startsWith('carrier-glass') || (child.name === '' && child.renderOrder === 1);
      expect(child.castShadow, child.name || 'Station').toBe(!(/-(mid|far)$/.test(child.name) || child.name === 'cables' || glass));
    }
    t.view.dispose();
  });

  it('Abriss: entfernte Anlagen verschwinden, Lift und Piste geben ihre Geometrien frei', () => {
    const t = setup();
    t.game.state.huts.push(hut('h1', -100));
    t.game.state.garages.push(garage('g1', -150));
    t.game.state.hotels.push(hotel('t1', 200));
    t.game.state.lifts.push(lift('lift-9', 120));
    t.game.state.pistes.push(piste('piste-9', 160));
    t.view.update(0.1);
    const full = childCount(t);
    t.track();
    expect(t.disposed()).toBe(0);
    t.game.state.huts.length = 0;
    t.game.state.garages.length = 0;
    t.game.state.hotels.length = 0;
    t.game.state.lifts.pop();
    t.game.state.pistes.pop();
    t.view.update(0.1);
    // Hütte, Garage und Hotel teilen Geometrien über ihre Ressourcen: nur die Gruppen verschwinden.
    expect(childCount(t)).toBe(full - 5);
    expect(t.disposed()).toBeGreaterThan(0);
    t.view.dispose();
  });

  it('Ausbau: andere Hüttenstufe und anderer Lifttyp zeichnen neu (ein Objekt, altes freigegeben)', () => {
    const t = setup();
    t.game.state.huts.push(hut('h1', -100, 1));
    t.view.update(0.1);
    const before = childCount(t);
    const children = new Set(t.root().children);
    t.track();
    t.game.state.huts[0]!.level = 2;
    t.game.state.lifts[0]!.type = 'chair6';
    t.view.update(0.1);
    expect(childCount(t)).toBe(before);
    // Hütte und Lift sind neue Gruppen, die alten sind aus der Szene.
    expect(t.root().children.filter((c) => !children.has(c)).length).toBe(2);
    expect(t.disposed()).toBeGreaterThan(0);
    t.view.dispose();
  });

  it('Terraforming: nur berührte Anlagen werden neu gezeichnet, ohne Bereich alle', () => {
    const t = setup();
    t.game.state.huts.push(hut('near', 300), hut('far', -400));
    t.view.update(0.1);
    const before = childCount(t);
    const first = new Set(t.root().children);
    // Bereich um die nahe Hütte (x = 300, z = 100); Lift und Piste der Fixture liegen weit weg.
    t.terrain.revision = 1;
    t.game.events.emit({ type: 'terrainChanged', bounds: { x0: 280, z0: 80, x1: 320, z1: 120 }, revision: 1 });
    t.view.update(0.1);
    expect(childCount(t)).toBe(before);
    expect(t.root().children.filter((c) => !first.has(c)).length).toBe(1);

    // Revision ohne Ereignis (Laden): alle Anlagen neu, die zwei Hütten, Lift und Piste.
    const second = new Set(t.root().children);
    t.track();
    t.terrain.revision = 2;
    t.view.update(0.1);
    expect(childCount(t)).toBe(before);
    expect(t.root().children.filter((c) => !second.has(c)).length).toBe(4);
    expect(t.disposed()).toBeGreaterThan(0);
    t.view.dispose();
  });

  it('Ende der Sitzung: Wurzel weg und alle Geometrien freigegeben', () => {
    const t = setup();
    t.game.state.huts.push(hut('h1', -100));
    t.game.state.hotels.push(hotel('t1', 200));
    t.view.update(0.1);
    t.track();
    const count = [...t.root().children].length;
    expect(count).toBeGreaterThan(0);
    t.view.dispose();
    expect(t.scene.getObjectByName('resort')).toBeUndefined();
    // Hütte, Hotel, Lift und Piste der Fixture: mindestens deren Geometrien sind freigegeben.
    expect(t.disposed()).toBeGreaterThan(3);
  });
});
