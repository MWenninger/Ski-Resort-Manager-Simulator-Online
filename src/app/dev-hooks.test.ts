import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixtureGame, createFixtureTerrain } from '../core/testing/fixture';
import { collectRenderStats, describeObject, installDevHooks } from './dev-hooks';
import { CameraJump, DriveMode, ProfileMode, ToolState, type CameraGoal, type ViewContext } from './view';
import { DisplayClock } from './display-clock';

function frustumLookingDown(): THREE.Frustum {
  const camera = new THREE.PerspectiveCamera(45, 1.6, 1, 500);
  camera.position.set(0, 100, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const frustum = new THREE.Frustum();
  frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  return frustum;
}

describe('describeObject (three.js → Objektbeschreibung)', () => {
  it('liest Dreiecke, Instanzen, Punkte und Sichtbarkeit', () => {
    const scene = new THREE.Scene();
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    box.name = 'terrain-ground';
    const instanced = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 10);
    instanced.count = 4;
    instanced.frustumCulled = false;
    instanced.castShadow = true;
    instanced.name = 'terrain-trees';
    const pointGeometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(30), 3));
    const points = new THREE.Points(pointGeometry, new THREE.PointsMaterial());
    points.frustumCulled = false;
    points.name = 'guests-dots';
    const hidden = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    hidden.visible = false;
    const far = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    far.position.set(5000, 0, 0);
    far.updateMatrixWorld();
    scene.add(box, instanced, points, hidden, far, new THREE.DirectionalLight());

    const root = describeObject(scene, frustumLookingDown());
    const byName = (name: string) => root.children.find((child) => child.name === name);
    expect(byName('terrain-ground')).toMatchObject({ kind: 'mesh', triangles: 12, instances: 1, draws: 1, inFrustum: true, visible: true });
    expect(byName('terrain-trees')).toMatchObject({ kind: 'instanced', triangles: 12, instances: 4, castShadow: true });
    expect(byName('guests-dots')).toMatchObject({ kind: 'points', vertices: 10 });
    expect(root.children.filter((child) => child.kind === 'other')).toHaveLength(1);
    expect(root.children.find((child) => !child.visible)).toBeDefined();
    expect(root.children.filter((child) => child.kind === 'mesh' && !child.inFrustum)).toHaveLength(1);
  });

  it('beachtet den Zeichenbereich (drawRange) und mehrere Materialgruppen', () => {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    geometry.setDrawRange(0, 6);
    const mesh = new THREE.Mesh(geometry, [new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial()]);
    const info = describeObject(mesh, frustumLookingDown());
    expect(info.triangles).toBe(2);
    expect(info.draws).toBe(geometry.groups.length);
  });
});

function makeContext(): ViewContext {
  const frame = { value: 7 };
  const renderer = {
    info: { render: { frame: frame.value, calls: 12, triangles: 3456, points: 8, lines: 2 }, memory: { geometries: 5, textures: 3 }, programs: [{}, {}] },
    getSize: (target: THREE.Vector2) => target.set(800, 600),
    getPixelRatio: () => 1,
  } as unknown as THREE.WebGLRenderer;
  const scene = new THREE.Scene();
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial());
  ground.name = 'terrain-ground';
  ground.frustumCulled = false;
  scene.add(ground);
  return {
    scene,
    camera: new THREE.PerspectiveCamera(45, 1.6, 1, 1000),
    renderer,
    canvas: {} as HTMLCanvasElement,
    uiRoot: {} as HTMLElement,
    modalOpen: () => false,
    confirm: () => Promise.resolve(false),
    game: createFixtureGame(),
    terrain: createFixtureTerrain(),
    tools: new ToolState(),
    profile: new ProfileMode(),
    drive: new DriveMode(),
    cameraJump: new CameraJump(),
    display: new DisplayClock(),
  };
}

describe('Entwicklungs-Haken', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('collectRenderStats liest renderer.info und schlüsselt die Szene auf', () => {
    const stats = collectRenderStats(makeContext());
    expect(stats.frame).toBe(7);
    expect(stats.render).toEqual({ calls: 12, triangles: 3456, points: 8, lines: 2 });
    expect(stats.memory).toEqual({ geometries: 5, textures: 3 });
    expect(stats.programs).toBe(2);
    expect(stats.viewport).toEqual({ width: 800, height: 600, pixelRatio: 1 });
    expect(stats.scene.groups['gelaende']?.triangles).toBe(2);
    expect(stats.drive).toBe(false);
  });

  it('installDevHooks meldet __renderStats und __grafik an und beim Abbau wieder ab', () => {
    const fakeWindow: Record<string, unknown> = {};
    vi.stubGlobal('window', fakeWindow);
    const off = installDevHooks(makeContext());
    expect(typeof fakeWindow['__renderStats']).toBe('function');
    expect(Object.keys(fakeWindow['__grafik'] as object).sort()).toEqual(['checkBudget', 'driveAt', 'go', 'goSettled', 'look', 'measureAll', 'names', 'objects', 'points', 'ramp', 'scene', 'waitFrames']);
    off();
    expect(fakeWindow['__renderStats']).toBeUndefined();
    expect(fakeWindow['__grafik']).toBeUndefined();
  });

  it('go stellt Fahrpunkte über drive.enter und Strategiepunkte über die Kamera ein, ohne die Spieluhr anzufassen', () => {
    const fakeWindow: Record<string, unknown> = {};
    vi.stubGlobal('window', fakeWindow);
    const ctx = makeContext();
    const jumps: CameraGoal[] = [];
    ctx.cameraJump.register((goal) => jumps.push(goal));
    installDevHooks(ctx);
    const grafik = fakeWindow['__grafik'] as { go(name: string): { ok: boolean; reason?: string }; points(): { name: string; ok: boolean }[] };
    const time = ctx.game.state.time;
    const speed = ctx.game.state.speed;

    expect(grafik.go('drive-red').ok).toBe(true);
    expect(ctx.drive.active).toBe(true);
    expect(ctx.drive.start).not.toBeNull();

    expect(grafik.go('strategy-mid').ok).toBe(true);
    expect(ctx.drive.active).toBe(false);
    expect(jumps).toHaveLength(1);
    expect(jumps[0]?.distance).toBe(400);

    expect(grafik.go('drive-blue').ok).toBe(false);
    expect(grafik.go('gibt-es-nicht').reason).toContain('unbekannt');
    expect(ctx.game.state.time).toBe(time);
    expect(ctx.game.state.speed).toBe(speed);
    expect(grafik.points().map((p) => p.name)).toHaveLength(11);
    // Ich-Sicht-Punkte starten an derselben Stelle wie ihr Verfolger-Punkt.
    expect(grafik.go('drive-red-eye').ok).toBe(true);
    expect(ctx.drive.active).toBe(true);
    expect(grafik.go('drive-blue-eye').ok).toBe(false);
  });

  it('go meldet fehlende Bau-Kamera, statt still nichts zu tun', () => {
    const fakeWindow: Record<string, unknown> = {};
    vi.stubGlobal('window', fakeWindow);
    installDevHooks(makeContext());
    const grafik = fakeWindow['__grafik'] as { go(name: string): { ok: boolean; reason?: string } };
    expect(grafik.go('strategy-near')).toMatchObject({ ok: false, reason: 'keine Bau-Kamera angemeldet' });
  });
});
