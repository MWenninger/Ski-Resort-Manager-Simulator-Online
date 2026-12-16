// Dreieckszahlen der Gebäude-, Lift-, Pisten-, Parkplatz- und Dorf-Modelle. Der Zeichen-Bausatz (render/building-kit,
// ribbon-geometry, surface-material) darf die Modelle nicht verändern; die Zahlen stammen vom Stand vor dem Umbau.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { LiftType } from '../core/state';
import { createGarageResources } from './garage-render';
import { buildHotelFar, buildHotelParts } from './hotel-render';
import { createHutResources } from './hut-render';
import { createLiftResources, createLiftVisual } from './lift-render';
import { createParkingVisual } from './parking-render';
import { meshHeightAt } from '../terrain/mesh-grid';
import { createPisteMaterial, createPisteVisual } from './piste-render';
import { VillageView } from './village-render';
import {
  buildFigureGeometry,
  buildSeatedFigureGeometry,
  buildSimpleFigureGeometry,
  buildSimpleSeatedFigureGeometry,
} from '../skiers/figure';

/** Dreiecke einer Geometrie (indiziert oder nicht). */
function triangles(geometry: THREE.BufferGeometry | undefined): number {
  if (!geometry) return 0;
  return geometry.index ? geometry.index.count / 3 : geometry.getAttribute('position').count / 3;
}

function meshes(root: THREE.Object3D): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) found.push(o as THREE.Mesh);
  });
  return found;
}

describe('Dreieckszahlen der Modelle (vor und nach dem Zeichen-Bausatz gleich)', () => {
  it('Hütten: Berghütte in drei Stufen und Gipfelrestaurant (fest, leuchtend)', () => {
    const resources = createHutResources();
    const count = (type: 'lodge' | 'summit', level: number): number[] => resources.partsFor(type, level).map((p) => triangles(p.geometry));
    // Liegestühle, Sonnenschirme und Skiständer in der nahen Stufe (Berghütte +500/+548/+596, Gipfelrestaurant +524).
    expect(count('lodge', 1)).toEqual([5792, 264]);
    expect(count('lodge', 2)).toEqual([7268, 360]);
    expect(count('lodge', 3)).toEqual([8744, 456]);
    expect(count('summit', 1)).toEqual([2220, 188]);
    resources.dispose();
  });

  it('Hütten fern: Kasten mit Dach, ein Teil ohne Fenster', () => {
    const resources = createHutResources();
    const far = (type: 'lodge' | 'summit', level: number): number => triangles(resources.farFor(type, level).geometry);
    // Fernstufe: Sockel, zwei Wandbänder, Satteldach mit Giebeln und Veranda (Berghütte) bzw. Sockel, Bänder, Vordach, Terrasse (Gipfel).
    expect([far('lodge', 1), far('lodge', 2), far('lodge', 3), far('summit', 1)]).toEqual([112, 112, 112, 72]);
    resources.dispose();
  });

  it('Hotels: zwei bis sieben Stockwerke bei 30 × 13 m (fest, leuchtend)', () => {
    // Maßstab Welle C: Fensterraster 3 m, 1,2 × 1,4 m (statt 6 feste Achsen je Front), daher mehr Fenster als vor dem Maßstab
    // (Start 3 Stockwerke: 4520 + 996 gegenüber 2 Stockwerke 2252 + 348 im alten Modell). Grundriss fest, unabhängig von core/hotel.ts.
    const expected: Record<number, [number, number]> = { 2: [3104, 660], 3: [4520, 996], 4: [5936, 1332], 5: [7352, 1668], 6: [8768, 2004], 7: [10184, 2340] };
    for (const [floors, [solid, glow]] of Object.entries(expected)) {
      const parts = buildHotelParts(Number(floors), 30, 13);
      expect([triangles(parts.solid), triangles(parts.glow)], `Stockwerke ${floors}`).toEqual([solid, glow]);
      parts.solid.dispose();
      parts.glow.dispose();
    }
  });

  it('Hotels fern', () => {
    // Fernstufe: Sockel, Erdgeschoss, verputzter Körper, Satteldach, Vordach; unabhängig von der Stockwerkzahl.
    for (const floors of [2, 3, 4, 5, 6, 7]) {
      const g = buildHotelFar(floors, 30, 13);
      expect(triangles(g), `Stockwerke ${floors}`).toBe(112);
      g.dispose();
    }
  });

  it('Garage: Halle, Tore, Raupe', () => {
    const r = createGarageResources();
    expect(triangles(r.far), 'Fernstufe').toBe(48);
    expect(triangles(r.hall)).toBe(636);
    expect(triangles(r.hallGlass)).toBe(96);
    expect(triangles(r.doorClosed)).toBe(264);
    expect(triangles(r.doorClosedGlass)).toBe(60);
    expect(triangles(r.doorOpen)).toBe(48);
    expect(triangles(r.cat)).toBe(1208);
    expect(triangles(r.catGlass)).toBe(108);
    r.dispose();
  });

  it('Lifte: Fahrzeuge je Typ und die feste Geometrie mit Stationen, Stützen und Seil', () => {
    const resources = createLiftResources();
    const vehicles: Record<LiftType, [number, number]> = { drag: [164, 0], chair4: [384, 0], chair6: [592, 32], chair8: [592, 32], gondola: [668, 12] };
    // Fahrzeuge inzwischen in echten Maßen (Sessel 4er 1132 → 620, Gondel 3176 → 956 Dreiecke, jeweils weniger Kleinteile).
    // W6c (nah): abgerundete Kästen (rbox, 108 Dreiecke) durch einfache Kästen ersetzt, dafür Polster, Klemmbacken, Fußplatte mit
    // Ankerschrauben; Summe je Typ kleiner als vorher (Sessel 4er 620 → 384, Gondel 956 → 668, Schlepplift 248 → 164).
    // Feste Geometrie ohne Seile (die liegen inzwischen in einem eigenen Mesh `cables`, 8 Dreiecke je Abschnitt und Strang);
    // Stand nach B1, B2a und B2b (Schlepplift-Station mit Portal ±1,5 m, Seil 3,5 m). Seit W1L-b liegen die Stützen in eigenen
    // Abschnitten mit Detailstufen: Stationen (erstes Mesh) plus alle Stützen der nahen Stufe ergeben genau die alte Zahl
    // (nah unverändert), die Stationen allein `stationTriangles`.
    // Paket Z2 (Station am Boden, Seil steigt hinter der Halle zur Anstiegsstütze) und Z4 (Schneerampen statt Treppe und
    // Betonrampe): Stationen kleiner (vorher 4er 6264, 6er 6912, 8er 7260, Gondel 12368), dafür je Abschnitt zwei Anstiegsstützen
    // und zwei Seilstücke mehr.
    const staticTriangles: Record<LiftType, number> = { drag: 8088, chair4: 8864, chair6: 9272, chair8: 9488, gondola: 12884 };
    // Version 2.5.31: ohne Gassen und Geländer der Anstell-Zone (vorher Schlepplift 3096, 4er 5444, 6er 6092, 8er 6440, Gondel 10484;
    // fest vorher 8352, 9140, 9776, 10124, 14180).
    // Talstation mit Schalteröffnung im Technikraum (hohler Bereich mit Tresen, +120 je Talstation).
    const stationTriangles: Record<LiftType, number> = { drag: 2832, chair4: 5168, chair6: 5588, chair8: 5804, gondola: 9188 };
    const cableTriangles: Record<LiftType, number> = { drag: 640, chair4: 80, chair6: 80, chair8: 80, gondola: 160 };
    const terrain = createFixtureTerrain();
    const base = createFixtureState().lifts[0];
    if (!base) throw new Error('Fixture ohne Lift');
    for (const type of Object.keys(vehicles) as LiftType[]) {
      expect([triangles(resources.carrierGeometry[type]), triangles(resources.glassGeometry[type])], type).toEqual(vehicles[type]);
      const lift = type === 'gondola' ? { ...base, type, middle: { x: 0, z: 50 } } : { ...base, type };
      const visual = createLiftVisual(lift, terrain, resources);
      const stations = triangles(meshes(visual.group)[0]?.geometry);
      const nearPylons = meshes(visual.group).filter((m) => m.name === 'pylons-near').reduce((sum, m) => sum + triangles(m.geometry), 0);
      expect(stations, `${type} Stationen`).toBe(stationTriangles[type]);
      expect(stations + nearPylons, `${type} fest (Stationen und nahe Stützen)`).toBe(staticTriangles[type]);
      expect(triangles(meshes(visual.group).find((m) => m.name === 'cables')?.geometry), `${type} Seile`).toBe(cableTriangles[type]);
      visual.dispose();
    }
    resources.dispose();
  });

  it('Piste (Fixture) und Parkplatz mit Straße und Dorfzone', () => {
    const terrain = createFixtureTerrain();
    const piste = createFixtureState().pistes[0];
    if (!piste) throw new Error('Fixture ohne Piste');
    const material = createPisteMaterial();
    // Band am 10-m-Bodengitter zerschnitten (Auflage auf der gezeichneten Fläche); einfarbige gerade Stücke werden vorher zu
    // langen Vierecken zusammengefasst. Vorher 792 (6-m-Zeilen, je 6 Vierecke quer).
    const visual = createPisteVisual(piste, terrain, material, (x, z) => meshHeightAt(terrain, x, z));
    expect(triangles(visual.mesh.geometry)).toBe(836);
    visual.dispose();
    material.dispose();

    const scene = new THREE.Group();
    const parking = createParkingVisual(scene, terrain);
    parking.update({ position: { x: 0, z: 400 }, capacity: 100 }, 150);
    const byName = new Map(meshes(scene).map((m) => [m.name, triangles(m.geometry)]));
    expect(byName.get('parking-surface')).toBe(60);
    expect(byName.get('parking-marking')).toBe(488);
    expect(byName.get('parking-decor')).toBe(2568);
    expect(byName.get('access-road')).toBe(302);
    expect(byName.get('parking-cars')).toBe(348);
    parking.dispose();

    const village = new THREE.Group();
    const view = new VillageView(village, terrain);
    view.update({ x0: -300, z0: 250, x1: 300, z1: 550 }, false);
    expect(triangles(meshes(village)[0]?.geometry)).toBe(900);
    view.dispose();
  });

  it('Gäste-Figuren: Dreiecke je Art, Fahrer-Look in Rundformen, nicht teurer als vorher (stehend 332, sitzend 380; einfach 36/46)', () => {
    const count = (f: { body: THREE.BufferGeometry; head: THREE.BufferGeometry; ski: THREE.BufferGeometry }): number =>
      triangles(f.body) + triangles(f.head) + triangles(f.ski);
    expect(count(buildFigureGeometry())).toBe(268);
    expect(count(buildSeatedFigureGeometry())).toBe(292);
    expect(count(buildSimpleFigureGeometry())).toBe(36);
    expect(count(buildSimpleSeatedFigureGeometry())).toBe(46);
  });
});
