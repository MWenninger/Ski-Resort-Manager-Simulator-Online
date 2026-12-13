import { describe, expect, it } from 'vitest';
import { groupOf, summarizeScene, TOP_OBJECTS, type NodeInfo } from './render-stats';

function node(name: string, patch: Partial<NodeInfo> = {}): NodeInfo {
  return { name, kind: 'group', visible: true, inFrustum: true, castShadow: false, triangles: 0, vertices: 0, instances: 1, draws: 0, children: [], ...patch };
}
const mesh = (name: string, triangles: number, patch: Partial<NodeInfo> = {}): NodeInfo => node(name, { kind: 'mesh', triangles, draws: 1, ...patch });
const instanced = (name: string, triangles: number, instances: number, patch: Partial<NodeInfo> = {}): NodeInfo =>
  node(name, { kind: 'instanced', triangles, instances, draws: 1, ...patch });

describe('Gruppenzuordnung der Render-Statistik', () => {
  it('ordnet die Namen der Ansichten den Gruppen zu', () => {
    expect(groupOf(['terrain-ground'])).toBe('gelaende');
    expect(groupOf(['terrain-ground-fine'])).toBe('gelaende');
    expect(groupOf(['terrain-trees'])).toBe('wald');
    expect(groupOf(['terrain-backdrop'])).toBe('kulisse');
    expect(groupOf(['terrain-backdrop-trees'])).toBe('kulisse-wald');
    expect(groupOf(['resort', 'lift-3', ''])).toBe('lifte');
    expect(groupOf(['resort', 'cables'])).toBe('lifte');
    expect(groupOf(['resort', 'piste-4'])).toBe('pisten');
    expect(groupOf(['resort', 'hut-5'])).toBe('gebaeude');
    expect(groupOf(['resort', 'parking', 'parking-cars'])).toBe('parkplatz');
    expect(groupOf(['resort', 'village-ground'])).toBe('dorf');
    expect(groupOf(['guests-standing-body'])).toBe('gaeste');
    expect(groupOf(['guests-dots'])).toBe('gaeste');
    expect(groupOf(['rider', '', ''])).toBe('fahrer');
    expect(groupOf(['rider-trail'])).toBe('fahrer');
    expect(groupOf(['camera-tool-overlay'])).toBe('werkzeug');
    expect(groupOf(['hut-ghost'])).toBe('werkzeug');
    expect(groupOf(['sky-dome'])).toBe('himmel');
  });

  it('nimmt ohne Treffer den ersten Namen, sonst einen Platzhalter', () => {
    expect(groupOf(['mystery', 'x'])).toBe('mystery');
    expect(groupOf(['', 'resort'])).toBe('resort');
    expect(groupOf([''])).toBe('(ohne Namen)');
    expect(groupOf([])).toBe('(ohne Namen)');
  });
});

describe('summarizeScene', () => {
  it('rechnet Dreiecke je Instanz mal Instanzen und trennt gezeichnet von nur sichtbar', () => {
    const scene = node('scene', {
      children: [
        mesh('terrain-ground', 1000),
        instanced('terrain-trees', 200, 50),
        instanced('guests-standing-body', 150, 40, { inFrustum: false }),
        node('resort', { children: [node('lift-1', { children: [mesh('', 30, { castShadow: true }), instanced('', 10, 4)] })] }),
      ],
    });
    const result = summarizeScene(scene);
    expect(result.groups['gelaende']).toMatchObject({ objects: 1, drawn: 1, drawCalls: 1, instances: 1, triangles: 1000 });
    expect(result.groups['wald']).toMatchObject({ instances: 50, triangles: 10_000 });
    expect(result.groups['gaeste']).toMatchObject({ objects: 1, drawn: 0, drawCalls: 0, triangles: 0, trianglesAll: 6000 });
    expect(result.groups['lifte']).toMatchObject({ objects: 2, drawn: 2, instances: 5, triangles: 70, casters: 1, casterTriangles: 30 });
    expect(result.total).toMatchObject({ objects: 5, drawn: 4, drawCalls: 4, triangles: 11_070, trianglesAll: 17_070 });
  });

  it('sortiert die Gruppen absteigend nach Dreiecken', () => {
    const scene = node('scene', { children: [mesh('terrain-ground', 10), instanced('terrain-trees', 5, 100), mesh('sky-dome', 1)] });
    expect(Object.keys(summarizeScene(scene).groups)).toEqual(['wald', 'gelaende', 'himmel']);
  });

  it('lässt unsichtbare Teilbäume aus und zählt sie', () => {
    const scene = node('scene', {
      children: [node('resort', { visible: false, children: [mesh('piste-1', 500), mesh('piste-2', 500)] }), mesh('terrain-ground', 10)],
    });
    const result = summarizeScene(scene);
    expect(result.hiddenNodes).toBe(1);
    expect(result.total.triangles).toBe(10);
    expect(result.groups['pisten']).toBeUndefined();
  });

  it('zählt Punkte und Linien über Eckpunkte, nicht über Dreiecke; Materialgruppen erhöhen die Zeichenaufrufe', () => {
    const scene = node('scene', {
      children: [
        node('guests-dots', { kind: 'points', vertices: 300 }),
        mesh('piste-1', 80, { draws: 3 }),
      ],
    });
    const result = summarizeScene(scene);
    expect(result.groups['gaeste']).toMatchObject({ vertices: 300, triangles: 0 });
    expect(result.groups['pisten']).toMatchObject({ drawCalls: 3, triangles: 80 });
  });

  it('listet die schwersten Objekte zuerst, gezeichnete vor ungezeichneten, begrenzt auf TOP_OBJECTS', () => {
    const children: NodeInfo[] = [];
    for (let i = 0; i < TOP_OBJECTS + 5; i++) children.push(mesh(`piste-${i}`, 100 + i));
    children.push(mesh('terrain-ground', 1_000_000, { inFrustum: false }));
    const result = summarizeScene(node('scene', { children }));
    expect(result.top).toHaveLength(TOP_OBJECTS);
    expect(result.top[0]?.path).toBe(`piste-${TOP_OBJECTS + 4}`);
    expect(result.top.every((o) => o.drawn)).toBe(true);
  });

  it('beschriftet unbenannte Pfadteile lesbar', () => {
    const scene = node('scene', { children: [node('resort', { children: [node('lift-1', { children: [mesh('', 3)] })] })] });
    expect(summarizeScene(scene).top[0]?.path).toBe('resort/lift-1/(unbenannt)');
  });

  it('leere Szene: alles null', () => {
    const result = summarizeScene(node('scene'));
    expect(result.total.objects).toBe(0);
    expect(result.groups).toEqual({});
    expect(result.top).toEqual([]);
  });
});
