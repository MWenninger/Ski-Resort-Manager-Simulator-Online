// Instanzpool der Gäste-Ansicht: Die Zahl der gesetzten Instanzen übersteigt nie die Kapazität, überzählige Figuren
// werden verworfen und gezählt; der Pool wächst mit `begin`.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FIGURE_SCALE, SEAT_CUSHION_HEIGHT } from '../core/station-layout';
import { GUEST_HEIGHT_M, GUEST_K_MAX, GUEST_MIN_PX, referenceDistance } from '../render/scale-by-distance';
import { createFigurePool, injectMinPointSize, EYE_MIN_DOT_PX, MIN_DOT_PX, nextCapacity, START_CAPACITY } from './figures-render';

const RANGES = { figure: 1000, dot: 3000 };

function setup(ranges = RANGES) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 100, 0);
  const pool = createFigurePool(scene, camera, () => ranges);
  const meshes = (): THREE.InstancedMesh[] => scene.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
  const named = (name: string): THREE.InstancedMesh => meshes().find((m) => m.name === name)!;
  return { scene, camera, pool, meshes, named };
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
    const { pool } = setup({ figure: 100, dot: 500 });
    pool.begin(10, 0);
    const capacity = pool.stats.capacity;
    // Kamera bei (0, 100, 0): 300 m entfernt = Punkt, 2000 m = aus, direkt darunter = Figur.
    pool.put(300, 100, 0, 0, 'beginner');
    pool.put(2000, 100, 0, 0, 'beginner');
    pool.put(0, 95, 0, 0, 'beginner');
    expect(pool.stats).toMatchObject({ dots: 1, figures: 1, simple: 0, dropped: 0 });
    for (let i = 0; i < capacity + 10; i++) pool.put(300, 100, 0, 0, 'intermediate');
    expect(pool.stats.dots).toBe(capacity);
    expect(pool.stats.dropped).toBeGreaterThan(0);
  });

  it('Stufen: nah volle Figur, dahinter einfache Figur (stehend und sitzend), jede Gruppe mit eigener Grenze', () => {
    // Figurenreichweite 1000: volle Figur bis 300 m, einfache bis 1000 m; Kamera bei (0, 100, 0).
    const { pool, meshes, named } = setup();
    pool.begin(10, 10);
    pool.put(100, 100, 0, 0, 'beginner');
    pool.put(600, 100, 0, 0, 'beginner');
    pool.put(600, 100, 0, 0, 'beginner');
    pool.put(100, 100, 0, 0, 'beginner', true);
    pool.put(900, 100, 0, 0, 'beginner', true);
    pool.put(900, 100, 0, 0, 'beginner', true);
    pool.put(900, 100, 0, 0, 'beginner', true);
    expect(pool.stats).toMatchObject({ figures: 1, simple: 2, seated: 1, seatedSimple: 3, dots: 0, dropped: 0 });
    pool.end();
    expect(named('guests-standing-body').count).toBe(1);
    expect(named('guests-standing-simple-body').count).toBe(2);
    expect(named('guests-seated-ski').count).toBe(1);
    expect(named('guests-seated-simple-head').count).toBe(3);
    // Die Figuren werfen keinen Schatten.
    for (const mesh of meshes()) expect(mesh.castShadow).toBe(false);
    // Überlauf der einfachen Stufe wird gezählt, die volle bleibt unberührt.
    pool.begin(10, 0);
    for (let i = 0; i < pool.stats.capacity + 7; i++) pool.put(600, 100, 0, 0, 'expert');
    expect(pool.stats).toMatchObject({ figures: 0, simple: pool.stats.capacity, dropped: 7 });
  });

  it('wächst mit begin, setzt die Zähler zurück und räumt beim Dispose die Szene auf', () => {
    const { scene, pool } = setup();
    pool.begin(10, 0);
    pool.put(0, 0, 0, 0, 'beginner');
    pool.begin(1000, 300);
    expect(pool.stats.capacity).toBe(1024);
    expect(pool.stats.seatedCapacity).toBe(512);
    expect(pool.stats).toMatchObject({ figures: 0, seated: 0, simple: 0, seatedSimple: 0, dots: 0, dropped: 0 });
    for (let i = 0; i < 1000; i++) pool.put(i % 100, 0, 0, 0, 'beginner');
    expect(pool.stats.figures).toBe(1000);
    expect(pool.stats.dropped).toBe(0);
    pool.dispose();
    expect(scene.children).toHaveLength(0);
  });
});

// Matrizen und Punktpositionen liegen als Float32 vor: Vergleiche auf 4 Stellen.
describe('Abstandsvergrößerung der Figuren', () => {
  const VIEWPORT = { heightPx: 900, pixelRatio: 1 };

  /** Referenzabstand der Testkamera (fov 50°, Bildhöhe 900 px). */
  function d0(camera: THREE.PerspectiveCamera): number {
    return referenceDistance({ heightM: GUEST_HEIGHT_M, viewportHeightPx: VIEWPORT.heightPx, fovDeg: camera.fov, minPx: GUEST_MIN_PX });
  }

  /** Maßstab (Spaltenlänge der Matrix) und Position der ersten Instanz des Körper-Meshes. */
  function firstInstance(mesh: THREE.InstancedMesh): { scale: number; y: number } {
    const m = new THREE.Matrix4();
    mesh.getMatrixAt(0, m);
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    m.decompose(position, new THREE.Quaternion(), scale);
    return { scale: scale.x, y: position.y };
  }

  it('nah (unter d0) hat die Figur genau FIGURE_SCALE', () => {
    const { pool, named } = setup();
    pool.begin(10, 0, VIEWPORT);
    pool.put(50, 100, 0, 0, 'beginner');
    pool.end();
    expect(firstInstance(named('guests-standing-body')).scale).toBeCloseTo(FIGURE_SCALE, 4);
  });

  it('fern wächst die Figur linear mit dem Abstand, gedeckelt bei GUEST_K_MAX', () => {
    const { pool, camera, named } = setup({ figure: 20000, dot: 25000 });
    const base = d0(camera);
    pool.begin(10, 0, VIEWPORT);
    pool.put(2 * base, 100, 0, 0, 'beginner');
    pool.end();
    expect(firstInstance(named('guests-standing-body')).scale).toBeCloseTo(FIGURE_SCALE * 2, 4);
    pool.begin(10, 0, VIEWPORT);
    pool.put(20 * base, 100, 0, 0, 'beginner');
    pool.end();
    expect(firstInstance(named('guests-standing-body')).scale).toBeCloseTo(FIGURE_SCALE * GUEST_K_MAX, 4);
  });

  it('stehende Figur wächst um die Füße: Ursprung bleibt am Boden', () => {
    const { pool, camera, named } = setup({ figure: 20000, dot: 25000 });
    pool.begin(10, 0, VIEWPORT);
    pool.put(3 * d0(camera), 40, 0, 0, 'beginner');
    pool.end();
    expect(firstInstance(named('guests-standing-body')).y).toBeCloseTo(40, 4);
  });

  it('sitzende Figur wächst um das Gesäß: Polsterhöhe (Ursprung + Hüfte) bleibt, nah und fern', () => {
    const { pool, camera, named } = setup({ figure: 20000, dot: 25000 });
    const seatedBody = (): THREE.InstancedMesh => named('guests-seated-body');
    for (const factor of [0.5, 2, 3]) {
      pool.begin(10, 10, VIEWPORT);
      pool.put(factor * d0(camera), 100, 0, 0, 'expert', true);
      pool.end();
      const { scale, y } = firstInstance(seatedBody());
      // Hüfte der Figur liegt SEAT_CUSHION_HEIGHT · (scale / FIGURE_SCALE) über dem Ursprung.
      const hipY = y + SEAT_CUSHION_HEIGHT * (scale / FIGURE_SCALE);
      expect(hipY).toBeCloseTo(100 + SEAT_CUSHION_HEIGHT, 4);
    }
  });

  it('Punkte: Höhe über den Füßen wächst mit k, Mindestgröße in Bildpunkten wird je Bild gesetzt', () => {
    const { scene, pool, camera } = setup({ figure: 10, dot: 50000 });
    const base = d0(camera);
    pool.begin(10, 0, { heightPx: 900, pixelRatio: 2 });
    pool.put(2 * base, 100, 0, 0, 'beginner');
    pool.put(base * 0.5 + 20, 100, 0, 0, 'beginner');
    pool.end();
    const points = scene.children.find((c): c is THREE.Points => c instanceof THREE.Points)!;
    const positions = points.geometry.getAttribute('position');
    // Zweiter Punkt liegt unter d0 (k = 1), erster darüber (k = 2) – Höhe über dem Gast: 0,9 m · k.
    expect(positions.getY(0)).toBeCloseTo(100 + (GUEST_HEIGHT_M / 2) * 2, 4);
    expect(positions.getY(1)).toBeCloseTo(100 + GUEST_HEIGHT_M / 2, 4);
    // Der echte Punkt-Shader von three.js durchläuft die Kette Mindestgröße, dann Nebel.
    const shader = { ...THREE.ShaderLib.points, uniforms: {} as Record<string, THREE.IUniform> };
    const material = points.material as THREE.PointsMaterial;
    material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    expect((shader.uniforms.uMinPointPx as THREE.IUniform<number>).value).toBe(MIN_DOT_PX * 2);
    expect(shader.vertexShader).toContain('uMinPointPx');
    expect(shader.vertexShader).toContain('vAtmoRay');
  });

  it('Ich-Sicht (realScale): ferne Gäste in echter Größe und als kleine Punkte', () => {
    const { scene, pool, camera } = setup({ figure: 10, dot: 50000 });
    const base = d0(camera);
    pool.begin(10, 0, { heightPx: 900, pixelRatio: 2, realScale: true });
    pool.put(3 * base, 100, 0, 0, 'beginner');
    pool.end();
    const points = scene.children.find((c): c is THREE.Points => c instanceof THREE.Points)!;
    expect(points.geometry.getAttribute('position').getY(0)).toBeCloseTo(100 + GUEST_HEIGHT_M / 2, 4);
    const shader = { ...THREE.ShaderLib.points, uniforms: {} as Record<string, THREE.IUniform> };
    (points.material as THREE.PointsMaterial).onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    expect((shader.uniforms.uMinPointPx as THREE.IUniform<number>).value).toBe(EYE_MIN_DOT_PX * 2);
  });

  it('Shader-Einschub setzt die Mindestgröße nach der Größendämpfung und meldet fehlenden Anker', () => {
    const shader = THREE.ShaderLib.points;
    const patch = { vertexShader: shader.vertexShader, uniforms: {} as Record<string, THREE.IUniform> };
    const uniform = { value: 4 };
    expect(injectMinPointSize(patch, uniform)).toBe(true);
    const text = patch.vertexShader;
    expect(text).toContain('uniform float uMinPointPx;');
    expect(text.indexOf('gl_PointSize = max( gl_PointSize, uMinPointPx );')).toBeGreaterThan(text.indexOf('gl_PointSize *='));
    expect(patch.uniforms.uMinPointPx).toBe(uniform);
    expect(injectMinPointSize({ vertexShader: 'void main(){}', uniforms: {} }, uniform)).toBe(false);
  });

  it('Kurvenlage: positive Lage neigt die Figur nach rechts der Blickrichtung, ohne Lage bleibt sie aufrecht', () => {
    const { pool, named } = setup();
    pool.begin(10, 0);
    // Blick nach +z (Winkel 0): rechts davon ist −x.
    pool.put(0, 0, 10, 0, 'beginner');
    pool.put(0, 0, 10, 0, 'beginner', false, undefined, 0.4);
    pool.put(0, 0, 10, Math.PI / 2, 'beginner', false, undefined, 0.4);
    pool.end();
    const body = named('guests-standing-body');
    const matrix = new THREE.Matrix4();
    const upAxis = new THREE.Vector3();
    body.getMatrixAt(0, matrix);
    upAxis.setFromMatrixColumn(matrix, 1).normalize();
    expect(upAxis.x).toBeCloseTo(0, 9);
    body.getMatrixAt(1, matrix);
    upAxis.setFromMatrixColumn(matrix, 1).normalize();
    expect(upAxis.x).toBeCloseTo(-Math.sin(0.4), 6);
    expect(upAxis.y).toBeCloseTo(Math.cos(0.4), 6);
    // Blick nach +x (Winkel π/2): rechts ist +z.
    body.getMatrixAt(2, matrix);
    upAxis.setFromMatrixColumn(matrix, 1).normalize();
    expect(upAxis.z).toBeCloseTo(Math.sin(0.4), 6);
  });
});
