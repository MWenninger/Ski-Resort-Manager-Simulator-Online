// Entwicklungs-Haken für die Grafik-Messungen. Nur im Entwicklungsserver verdrahtet
// (`import.meta.env.DEV` in `app/session.ts`); im Produktions-Build fällt der Aufruf samt dieser Datei weg.
//
// In der Browser-Konsole:
//   __renderStats()                  Zeichenaufrufe, Dreiecke, Speicher des LETZTEN Bildes plus Aufschlüsselung der Szene nach Gruppen
//   __grafik.points()                die elf festen Kamerapunkte (aus dem aktuellen Spielstand): vier Fahrmodus-Punkte in Verfolgersicht,
//                                    dieselben vier mit Suffix `-eye` in Ich-Sicht, drei Strategie-Punkte
//   __grafik.go('drive-blue')        Punkt einstellen (Fahrmodus über `drive.enter`, Strategie über die Bau-Kamera); die Sicht der Fahrmodus-Punkte
//                                    (Ich-Sicht bei `-eye`) stellt erst `await __grafik.goSettled(name)` ein: es wartet Bilder ab und sendet
//                                    dafür die Taste C (der Fahrmodus merkt sich die Sicht über das Aussteigen hinweg)
//   __grafik.look({ x, z, distance, yaw, pitchBias })  Bau-Kamera frei setzen
//   __grafik.driveAt(x, z, heading)  Fahrmodus an beliebiger Stelle starten (z. B. über der Baumgrenze: Felsen ansehen)
//   __grafik.ramp()                  Fahrmodus mitten auf der Rampe der Talstation des ersten Sessellifts (Einsteigen mit E prüfen)
//   __grafik.objects('gebaeude', 40) gezeichnete Einzelobjekte einer Gruppe (Pfad, Instanzen, Dreiecke), um Aufrufe zuzuordnen
//   await __grafik.waitFrames(2)     auf neue Bilder warten (die Software-Darstellung der Agenten liefert nur 1 bis 4 Bilder/s)
//   await __grafik.measureAll()      alle Punkte nacheinander: einstellen, 2 Bilder warten, Statistik lesen
//   await __grafik.checkBudget()     Budget-Wächter: misst alle Punkte, gibt eine Tabelle (Punkt, Dreiecke, Aufrufe, Urteil) zurück
//                                    und meldet Überschreitungen der Budgets aus `app/render-budget.ts` per console.warn
//   __frameStats()                   Bildzeit der letzten 120 Bilder: Bildrate, CPU-Zeit je Abschnitt (Simulation, Ansichten,
//                                    Licht, Rendern) mit Mittel/95 %/Max in ms; `__frameStats.reset()` leert das Fenster (W1L-a)
// Die Haken verstellen nie die Spieluhr, Pause oder Tempo.
import * as THREE from 'three';
import type { FrameProfile, FrameSummary } from './frame-profile';
import { getSettings } from './settings';
import { queueZoneLayout } from '../core/queue-zone';
import { stationFrame, toWorld } from '../core/station-frame';
import { firstChairLift, grafikPoints, GRAFIK_POINT_NAMES, type GrafikPoint, type GrafikPointName } from './grafik-points';
import { checkBudget as evaluateBudget, describeViolation, RENDER_BUDGETS, budgetModeOf, type BudgetViolation } from './render-budget';
import { summarizeScene, type NodeInfo, type NodeKind, type ObjectStat, type SceneBreakdown } from './render-stats';
import type { CameraGoal, ViewContext } from './view';

/** Standardzahl der Bilder, die nach dem Einstellen eines Punkts abgewartet werden; im Fahrmodus mehr (Auflösungsregler, Kamera- und Lichtglättung laufen erst ein). */
const SETTLE_FRAMES = 2;
const SETTLE_FRAMES_DRIVE = 4;
/** Abfrage-Takt beim Warten auf neue Bilder (ms) und größte Zahl der Abfragen (Uhr ist in dieser Datei nicht erlaubt: Architekturregel R5). */
const WAIT_POLL_MS = 40;
const WAIT_MAX_POLLS = 1500;

export interface RenderStats {
  /** Laufende Bildnummer des Zeichners (`renderer.info.render.frame`); steigt je `render`-Aufruf. */
  readonly frame: number;
  readonly render: { readonly calls: number; readonly triangles: number; readonly points: number; readonly lines: number };
  readonly memory: { readonly geometries: number; readonly textures: number };
  readonly programs: number;
  readonly scene: SceneBreakdown;
  readonly viewport: { readonly width: number; readonly height: number; readonly pixelRatio: number };
  readonly quality: string;
  readonly drive: boolean;
  readonly camera: { readonly x: number; readonly y: number; readonly z: number };
  /** Spielzeit in Sekunden (nur gelesen). */
  readonly time: number;
}

export interface GrafikMeasurement {
  readonly point: GrafikPoint;
  /** null, wenn der Punkt im Spielstand nicht verfügbar ist (`point.ok` falsch). */
  readonly stats: RenderStats | null;
}

/** Übersetzt ein three.js-Objekt (samt Kindern) in die einfache Beschreibung; `frustum` bestimmt, was im Sichtkegel liegt. */
export function describeObject(object: THREE.Object3D, frustum: THREE.Frustum): NodeInfo {
  const mesh = object as THREE.Mesh;
  const geometry: THREE.BufferGeometry | undefined = (object as { geometry?: THREE.BufferGeometry }).geometry;
  let kind: NodeKind = 'group';
  let triangles = 0;
  let vertices = 0;
  let instances = 1;
  let draws = 0;
  let inFrustum = true;

  if (geometry && (mesh.isMesh || (object as THREE.Points).isPoints || (object as THREE.Line).isLine)) {
    const position = geometry.getAttribute('position');
    const count = geometry.index ? geometry.index.count : (position?.count ?? 0);
    const range = Math.min(count - geometry.drawRange.start, geometry.drawRange.count);
    const drawn = Math.max(0, Number.isFinite(range) ? range : count);
    const geometryInstances = (geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry ? (geometry as THREE.InstancedBufferGeometry).instanceCount : 1;
    if (mesh.isMesh) {
      const instanced = (mesh as THREE.InstancedMesh).isInstancedMesh === true;
      kind = instanced ? 'instanced' : 'mesh';
      triangles = drawn / 3;
      instances = instanced ? (mesh as THREE.InstancedMesh).count : Number.isFinite(geometryInstances) ? geometryInstances : 1;
    } else {
      kind = (object as THREE.Points).isPoints ? 'points' : 'lines';
      vertices = drawn;
      instances = Number.isFinite(geometryInstances) ? geometryInstances : 1;
    }
    draws = Array.isArray(mesh.material) ? Math.max(1, geometry.groups.length) : 1;
    if (object.frustumCulled) {
      try {
        inFrustum = frustum.intersectsObject(object as THREE.Mesh);
      } catch {
        inFrustum = true;
      }
    }
  } else if ((object as THREE.Light).isLight) kind = 'other';

  return {
    name: object.name,
    kind,
    visible: object.visible,
    inFrustum,
    castShadow: object.castShadow,
    triangles,
    vertices,
    instances,
    draws,
    children: object.children.map((child) => describeObject(child, frustum)),
  };
}

/** Sichtkegel der Kamera (für `describeObject`). */
function cameraFrustum(camera: THREE.Camera): THREE.Frustum {
  const frustum = new THREE.Frustum();
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  return frustum;
}

/** Liest `renderer.info` des zuletzt gezeichneten Bildes (Standard `autoReset`: gelesen wird zwischen zwei Bildern) und schlüsselt die Szene auf. */
export function collectRenderStats(ctx: ViewContext): RenderStats {
  const { renderer, scene, camera, drive, game } = ctx;
  const info = renderer.info;
  const frustum = cameraFrustum(camera);
  const size = renderer.getSize(new THREE.Vector2());
  return {
    frame: info.render.frame,
    render: { calls: info.render.calls, triangles: info.render.triangles, points: info.render.points, lines: info.render.lines },
    memory: { geometries: info.memory.geometries, textures: info.memory.textures },
    programs: info.programs?.length ?? 0,
    scene: summarizeScene(describeObject(scene, frustum)),
    viewport: { width: size.x, height: size.y, pixelRatio: renderer.getPixelRatio() },
    quality: getSettings().quality,
    drive: drive.active,
    camera: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
    time: game.state.time,
  };
}

interface GoResult {
  ok: boolean;
  reason?: string;
  point?: GrafikPoint;
}

interface GrafikApi {
  points(): GrafikPoint[];
  names: readonly GrafikPointName[];
  go(name: string): GoResult;
  /** Wie `go`, stellt bei Fahrmodus-Punkten zusätzlich die Sicht ein (Ich-Sicht für `-eye`, sonst Verfolgersicht) und wartet dafür einige Bilder. */
  goSettled(name: string): Promise<GoResult>;
  /** Bau-Kamera frei setzen (Prüfen beliebiger Stellen, z. B. einer Mittelstation). */
  look(goal: CameraGoal): boolean;
  /** Fahrmodus an beliebiger Stelle starten (Blickrichtung `heading` im Bogenmaß). */
  driveAt(x: number, z: number, heading?: number): void;
  /** Fahrmodus mitten auf der Rampe der Talstation des ersten Sessellifts, Blick zur Wand (Einsteigen mit E prüfen). */
  ramp(): boolean;
  /** Gezeichnete Einzelobjekte (nach Dreiecken), optional nur einer Gruppe (`'gebaeude'`, `'parkplatz'` …): Pfad, Instanzen, Dreiecke, gezeichnet. */
  objects(group?: string, count?: number): readonly ObjectStat[];
  /** Die Szene selbst (zum Nachsehen in der Konsole, z. B. welche Objekte einer Gruppe im Bild liegen). */
  scene(): THREE.Scene;
  waitFrames(count?: number): Promise<number>;
  measureAll(names?: readonly string[], frames?: number): Promise<GrafikMeasurement[]>;
  checkBudget(names?: readonly string[], frames?: number): Promise<BudgetReport>;
}

/** Ergebnis von `checkBudget`: eine Tabellenzeile je Punkt und die Überschreitungen. */
export interface BudgetReport {
  readonly rows: readonly { readonly point: string; readonly triangles: number | null; readonly calls: number | null; readonly ok: boolean | null; readonly note: string }[];
  readonly violations: readonly BudgetViolation[];
}

type FrameStatsFn = (() => FrameSummary) & { reset: () => void };
type DevWindow = Window & { __renderStats?: () => RenderStats; __grafik?: GrafikApi; __frameStats?: FrameStatsFn };

/** Meldet die Haken an `window` an; die Rückgabe entfernt sie wieder (nur, wenn es noch die eigenen sind). */
export function installDevHooks(ctx: ViewContext, frames?: FrameProfile, imageFrame?: () => number): () => void {
  const win = window as DevWindow;
  // Bildweg W1a: Mit Composer steigt `renderer.info.render.frame` je Vollbild-Pass; die Sitzung reicht dann die Bildzahl des Bildwegs herein.
  const currentFrame = imageFrame ?? ((): number => ctx.renderer.info.render.frame);
  const stats = (): RenderStats => collectRenderStats(ctx);

  /**
   * Ich-Sicht an oder aus stellen, ohne `rider/` anzufassen: Die Sicht merkt sich der Fahrmodus über das Aus- und Einsteigen hinweg
   * (`lastChase`), darum wird nach dem Einstieg das echte Ergebnis gelesen (`drive.eyeView`, vom Fahrmodus je Bild gesetzt) und bei
   * Abweichung die Taste C gesendet (dieselbe Eingabe wie vom Spieler).
   */
  const ensureEyeView = async (on: boolean): Promise<boolean> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      await waitFrames(1);
      if (ctx.drive.eyeView === on) return true;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC', bubbles: true }));
    }
    await waitFrames(1);
    return ctx.drive.eyeView === on;
  };

  const go: GrafikApi['go'] = (name) => {
    const point = grafikPoints(ctx.game.state, ctx.terrain).find((p) => p.name === name);
    if (!point) return { ok: false, reason: `unbekannter Punkt „${name}“ (gültig: ${GRAFIK_POINT_NAMES.join(', ')})` };
    if (!point.ok) return { ok: false, reason: point.reason ?? 'nicht verfügbar', point };
    // Immer erst raus aus dem Fahrmodus: setzt Kamera und Liftfahrt sauber zurück, `enter` startet danach frisch.
    ctx.drive.exit();
    ctx.tools.set('none');
    if (point.mode === 'drive' && point.drive) ctx.drive.enter(point.drive);
    else if (point.rig && !ctx.cameraJump.jump(point.rig)) return { ok: false, reason: 'keine Bau-Kamera angemeldet', point };
    return { ok: true, point };
  };

  const goSettled: GrafikApi['goSettled'] = async (name) => {
    const result = go(name);
    const point = result.point;
    if (!result.ok || !point || point.mode !== 'drive') return result;
    if (!(await ensureEyeView(point.eye === true))) return { ok: false, reason: `Sicht (${point.eye ? 'Ich-Sicht' : 'Verfolgersicht'}) ließ sich nicht einstellen`, point };
    return result;
  };

  const look: GrafikApi['look'] = (goal) => {
    ctx.drive.exit();
    ctx.tools.set('none');
    return ctx.cameraJump.jump(goal);
  };

  const ramp: GrafikApi['ramp'] = () => {
    const lift = firstChairLift(ctx.game.state);
    if (!lift) return false;
    const layout = queueZoneLayout(lift.type, 'bottom');
    const frame = stationFrame(lift, 'bottom');
    const at = toWorld(frame, (layout.rampTopSide + layout.columnSide) / 2, layout.gateAlong);
    ctx.drive.exit();
    ctx.tools.set('none');
    ctx.drive.enter({ x: at.x, z: at.z, heading: Math.atan2(-frame.right.z, -frame.right.x) });
    return true;
  };

  const waitFrames: GrafikApi['waitFrames'] = (count = SETTLE_FRAMES) =>
    new Promise((resolve, reject) => {
      const target = currentFrame() + Math.max(1, count);
      let polls = 0;
      const poll = (): void => {
        const frame = currentFrame();
        if (frame >= target) resolve(frame);
        else if (++polls > WAIT_MAX_POLLS) reject(new Error(`keine ${count} neuen Bilder in ${(WAIT_MAX_POLLS * WAIT_POLL_MS) / 1000} s (Seite im Hintergrund?)`));
        else setTimeout(poll, WAIT_POLL_MS);
      };
      poll();
    });

  const measureAll: GrafikApi['measureAll'] = async (names, frames) => {
    const out: GrafikMeasurement[] = [];
    for (const name of names ?? GRAFIK_POINT_NAMES) {
      const result = await goSettled(name);
      if (!result.ok || !result.point) {
        if (result.point) out.push({ point: result.point, stats: null });
        continue;
      }
      await waitFrames(frames ?? (result.point.mode === 'drive' ? SETTLE_FRAMES_DRIVE : SETTLE_FRAMES));
      out.push({ point: result.point, stats: stats() });
    }
    return out;
  };

  const checkBudget: GrafikApi['checkBudget'] = async (names, frames) => {
    const measurements = await measureAll(names, frames);
    const violations = evaluateBudget(measurements);
    const rows = measurements.map(({ point, stats }) => {
      const budget = RENDER_BUDGETS[budgetModeOf(point.name)];
      if (!stats) return { point: point.name, triangles: null, calls: null, ok: null, note: point.reason ?? 'nicht verfügbar' };
      const over = violations.filter((v) => v.point === point.name).map((v) => (v.metric === 'triangles' ? 'Dreiecke' : 'Aufrufe'));
      return {
        point: point.name,
        triangles: stats.render.triangles,
        calls: stats.render.calls,
        ok: over.length === 0,
        note: over.length === 0 ? '' : `über Budget (${over.join(', ')}; Grenze ${budget.triangles.toLocaleString('de-DE')} / ${budget.calls})`,
      };
    });
    if (violations.length > 0) console.warn(`Budget überschritten:\n${violations.map(describeViolation).join('\n')}`);
    console.table(rows);
    return { rows, violations };
  };

  const objects: GrafikApi['objects'] = (group, count = 60) =>
    summarizeScene(describeObject(ctx.scene, cameraFrustum(ctx.camera)), Number.MAX_SAFE_INTEGER)
      .top.filter((object) => object.drawn && (group === undefined || object.group === group))
      .slice(0, count);

  const driveAt: GrafikApi['driveAt'] = (x, z, heading = 0) => {
    ctx.drive.exit();
    ctx.tools.set('none');
    ctx.drive.enter({ x, z, heading });
  };
  const api: GrafikApi = { points: () => grafikPoints(ctx.game.state, ctx.terrain), names: GRAFIK_POINT_NAMES, go, goSettled, look, driveAt, ramp, scene: () => ctx.scene, objects, waitFrames, measureAll, checkBudget };
  win.__renderStats = stats;
  win.__grafik = api;
  const frameStats: FrameStatsFn | undefined = frames ? Object.assign(() => frames.summary(), { reset: () => frames.reset() }) : undefined;
  if (frameStats) win.__frameStats = frameStats;
  return () => {
    if (frameStats && win.__frameStats === frameStats) delete win.__frameStats;
    if (win.__renderStats === stats) delete win.__renderStats;
    if (win.__grafik === api) delete win.__grafik;
  };
}
