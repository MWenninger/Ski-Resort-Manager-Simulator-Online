// Steuerung der Kamera (aus camera/index.ts herausgelöst): Ziel- und Ist-Gestell, Pose auf die Kamera, Strahlen
// aufs Gelände (Maus und Zoom-Ziel) und die Tasten- und Zieh-Bewegungen. Reine Rechnung steht in rig.ts, die Eingaben liefert
// input.ts; hier wird nur beides verbunden.
import * as THREE from 'three';
import type { Terrain } from '../core/terrain';
import { intersectTerrain } from './ray';
import { cameraPose, clampRig, dragPanRig, panRig, panSpeed, smoothRig, startRig, zoomRig, type RigState } from './rig';

const ROTATE_KEY_SPEED = 1.5; // rad/s
const TILT_KEY_SPEED = 0.8; // rad/s
const ZOOM_KEY_SPEED = 1.6; // e-Faltung pro Sekunde
const ROTATE_DRAG = 0.005; // rad pro Pixel
const TILT_DRAG = 0.004; // rad pro Pixel
const WHEEL_ZOOM = 0.0012; // Zoomfaktor-Exponent pro Pixel Mausrad
const FAST_KEY_FACTOR = 2.5;

/** Achse aus zwei Tastengruppen: +1 (nur `plus` gedrückt), −1 (nur `minus`) oder 0. */
export function keyAxis(isDown: (key: string) => boolean, plus: readonly string[], minus: readonly string[]): number {
  return (plus.some(isDown) ? 1 : 0) - (minus.some(isDown) ? 1 : 0);
}

export class RigController {
  private goal: RigState;
  private current: RigState;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  /** Kamera für Strahlen gegen die Ziel-Ansicht (Zoom zum Mauszeiger), unabhängig von der Glättung. */
  private readonly goalCamera = new THREE.PerspectiveCamera();

  /** `focus`: Punkt, der in der Startansicht im unteren Bilddrittel liegt (Parkplatz bzw. Ankunftsort). */
  constructor(
    private readonly terrain: Terrain,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly canvas: HTMLCanvasElement,
    focus: { x: number; z: number },
  ) {
    this.goal = startRig(terrain, focus, camera.fov);
    this.current = { ...this.goal };
    this.applyPose(this.current);
  }

  private applyPose(rig: RigState): void {
    const pose = cameraPose(this.terrain, rig);
    this.camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    this.camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
    this.camera.updateMatrixWorld();
  }

  /** Geländepunkt unter einem Canvas-Pixel, gesehen von `cam` (Standard: die Bildschirm-Kamera). */
  groundAt(x: number, y: number, cam: THREE.PerspectiveCamera = this.camera): { x: number; y: number; z: number } | null {
    const width = this.canvas.clientWidth || 1;
    const height = this.canvas.clientHeight || 1;
    this.ndc.set((x / width) * 2 - 1, -(y / height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, cam);
    const { origin, direction } = this.raycaster.ray;
    return intersectTerrain(this.terrain, {
      origin: { x: origin.x, y: origin.y, z: origin.z },
      direction: { x: direction.x, y: direction.y, z: direction.z },
    });
  }

  private goalGroundAt(x: number, y: number): { x: number; y: number; z: number } | null {
    const { goalCamera, camera } = this;
    goalCamera.fov = camera.fov;
    goalCamera.aspect = camera.aspect;
    goalCamera.near = camera.near;
    goalCamera.far = camera.far;
    goalCamera.updateProjectionMatrix();
    const pose = cameraPose(this.terrain, this.goal);
    goalCamera.position.set(pose.position.x, pose.position.y, pose.position.z);
    goalCamera.lookAt(pose.target.x, pose.target.y, pose.target.z);
    goalCamera.updateMatrixWorld();
    return this.groundAt(x, y, goalCamera);
  }

  /** Gestell sofort setzen (Ziel und Ist, ohne Gleiten); nur für die Entwicklungs-Haken (`app/dev-hooks.ts`). */
  jumpTo(goal: RigState): void {
    this.goal = clampRig(this.terrain, goal);
    this.current = { ...this.goal };
    this.applyPose(this.current);
  }

  /** Ziehen mit der Maus: Karte verschieben. */
  drag(dx: number, dy: number): void {
    this.goal = clampRig(this.terrain, dragPanRig(this.terrain, this.goal, dx, dy, this.canvas.clientHeight, this.camera.fov));
  }

  /** Ziehen mit der Dreh-Taste: drehen und neigen. */
  rotateDrag(dx: number, dy: number): void {
    this.goal = clampRig(this.terrain, { ...this.goal, yaw: this.goal.yaw - dx * ROTATE_DRAG, pitchBias: this.goal.pitchBias + dy * TILT_DRAG });
  }

  /** Mausrad: zum Mauszeiger zoomen. */
  wheel(delta: number, x: number, y: number): void {
    const factor = Math.exp(Math.max(-300, Math.min(300, delta)) * WHEEL_ZOOM);
    this.goal = zoomRig(this.terrain, this.goal, factor, this.goalGroundAt(x, y));
  }

  /** Tasten und Bewegung für dieses Bild auf das Ziel-Gestell anwenden. */
  applyKeys(dt: number, isDown: (key: string) => boolean, shiftHeld: boolean): void {
    const forward = keyAxis(isDown, ['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']);
    const right = keyAxis(isDown, ['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']);
    const turn = keyAxis(isDown, ['KeyE'], ['KeyQ']);
    const tilt = keyAxis(isDown, ['KeyT'], ['KeyF']);
    const zoom = keyAxis(isDown, ['PageDown'], ['PageUp']);
    if (forward !== 0 || right !== 0) {
      const speed = panSpeed(this.goal) * dt * (shiftHeld ? FAST_KEY_FACTOR : 1);
      const length = Math.hypot(forward, right);
      this.goal = panRig(this.goal, (right / length) * speed, (forward / length) * speed);
    }
    if (turn !== 0) this.goal = { ...this.goal, yaw: this.goal.yaw + turn * ROTATE_KEY_SPEED * dt };
    if (tilt !== 0) this.goal = { ...this.goal, pitchBias: this.goal.pitchBias + tilt * TILT_KEY_SPEED * dt };
    if (zoom !== 0) this.goal = zoomRig(this.terrain, this.goal, Math.exp(zoom * ZOOM_KEY_SPEED * dt), null);
    this.goal = clampRig(this.terrain, this.goal);
  }

  /** Ist-Gestell glätten und die Kamera setzen. */
  smooth(dt: number): void {
    this.current = smoothRig(this.current, this.goal, dt);
    this.applyPose(this.current);
  }
}
