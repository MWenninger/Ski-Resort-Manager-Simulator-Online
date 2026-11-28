// Instanzpool der Gäste-Ansicht: Die Zahl der gesetzten Instanzen übersteigt nie die Kapazität, überzählige Figuren
// werden verworfen und gezählt; der Pool wächst mit `begin`.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFigurePool, nextCapacity, START_CAPACITY } from './figures-render';

const RANGES = { figure: 1000, dot: 3000 };

function setup(ranges = RANGES) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 100, 0);
  const pool = createFigurePool(scene, camera, () => ranges);
  const meshes = (): THREE.InstancedMesh[] => scene.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
  return { scene, camera, pool, meshes };
}

describe('Instanzpool der Gäste-Figuren', () => {
  it('Kapazität: mindestens START_CAPACITY, sonst Verdopplung bis genug Platz ist', () => {
    expect(nextCapacity(0, 0)).toBe(START_CAPACITY);
    expect(nextCapacity(START_CAPACITY, START_CAPACITY)).toBe(START_CAPACITY);
    expect(nextCapacity(START_CAPACITY, START_CAPACITY + 1)).toBe(START_CAPACITY * 2);
    expect(nextCapacity(START_CAPACITY, 1000)).toBe(1024);
    // Wächst nur, schrumpft nie.
    expect(nextCapacity(1024, 10)).toBe(1024);
  });

  it('setzt höchstens so viele Figuren wie Kapazität und verwirft den Rest', () => {
    const { pool, meshes } = setup();
    pool.begin(10, 0);
    const capacity = pool.stats.capacity;
    expect(capacity).toBe(START_CAPACITY);
    const extra = 50;
    for (let i = 0; i < capacity + extra; i++) pool.put(i % 100, 0, 0, 0, 'beginner');
    expect(pool.stats.figures).toBe(capacity);
    expect(pool.stats.dropped).toBe(extra);
    pool.end();
    for (const mesh of meshes()) expect(mesh.count).toBeLessThanOrEqual(mesh.instanceMatrix.count);
    for (const mesh of meshes()) expect(mesh.count).toBeLessThanOrEqual(capacity);
  });

  it('sitzende Figuren haben eine eigene Grenze', () => {
    const { pool, meshes } = setup();
    pool.begin(10, 10);
    const seatedCapacity = pool.stats.seatedCapacity;
    for (let i = 0; i < seatedCapacity + 5; i++) pool.put(i % 100, 0, 0, 0, 'expert', true);
    expect(pool.stats.seated).toBe(seatedCapacity);
    expect(pool.stats.figures).toBe(0);
    expect(pool.stats.dropped).toBe(5);
    pool.end();
    expect(meshes().filter((m) => m.count === seatedCapacity)).toHaveLength(3);
  });

  it('ferne Gäste werden Punkte (ebenfalls begrenzt), jenseits der Reichweite nichts', () => {
    const { pool } = setup({ figure: 10, dot: 500 });
    pool.begin(10, 0);
    const capacity = pool.stats.capacity;
    // Kamera bei (0, 100, 0): 300 m entfernt = Punkt, 2000 m = aus, direkt darunter = Figur.
    pool.put(300, 100, 0, 0, 'beginner');
    pool.put(2000, 100, 0, 0, 'beginner');
    pool.put(0, 95, 0, 0, 'beginner');
    expect(pool.stats).toMatchObject({ dots: 1, figures: 1, dropped: 0 });
    for (let i = 0; i < capacity + 10; i++) pool.put(300, 100, 0, 0, 'intermediate');
    expect(pool.stats.dots).toBe(capacity);
    expect(pool.stats.dropped).toBeGreaterThan(0);
  });

  it('wächst mit begin, setzt die Zähler zurück und räumt beim Dispose die Szene auf', () => {
    const { scene, pool } = setup();
    pool.begin(10, 0);
    pool.put(0, 0, 0, 0, 'beginner');
    pool.begin(1000, 300);
    expect(pool.stats.capacity).toBe(1024);
    expect(pool.stats.seatedCapacity).toBe(512);
    expect(pool.stats).toMatchObject({ figures: 0, seated: 0, dots: 0, dropped: 0 });
    for (let i = 0; i < 1000; i++) pool.put(i % 100, 0, 0, 0, 'beginner');
    expect(pool.stats.figures).toBe(1000);
    expect(pool.stats.dropped).toBe(0);
    pool.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
