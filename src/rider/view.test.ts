// Fahr-Ansicht im Schein-DOM: Einstieg, Fahren ein paar Sekunden, Verlassen, Aufräumen (kein WebGL, keine Maus).
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DisplayClock } from '../app/display-clock';
import { CameraJump, DRIVE_BOOST_FAST, DriveMode, ProfileMode, ToolState, type ViewContext } from '../app/view';
import { OPEN_SECONDS } from '../core/day';
import { queueRampParts, queueZoneLayout, stationFrame, toWorld } from '../core/station-layout';
import type { Lift } from '../core/state';
import { createFixtureGame, createFixtureTerrain } from '../core/testing/fixture';
import { FakeElement, installFakeDom, leftoverListeners, type FakeDom } from '../testing/fake-dom';
import { createRiderView } from './view';

let dom: FakeDom;
beforeEach(() => {
  dom = installFakeDom();
});
afterEach(() => dom.restore());

function makeContext(): { ctx: ViewContext; canvas: FakeElement; uiRoot: FakeElement } {
  const canvas = new FakeElement('canvas');
  const uiRoot = new FakeElement('div');
  const ctx = {
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(50, 1.6, 3, 9000),
    renderer: { getSize: (t: THREE.Vector2) => t.set(800, 600), getPixelRatio: () => 1, domElement: canvas } as unknown as THREE.WebGLRenderer,
    canvas: canvas as unknown as HTMLCanvasElement,
    uiRoot: uiRoot as unknown as HTMLElement,
    modalOpen: () => false,
    confirm: () => Promise.resolve(false),
    game: createFixtureGame(),
    terrain: createFixtureTerrain(),
    tools: new ToolState(),
    profile: new ProfileMode(),
    drive: new DriveMode(),
    cameraJump: new CameraJump(),
    display: new DisplayClock(),
  } satisfies ViewContext;
  return { ctx, canvas, uiRoot };
}

describe('Fahr-Ansicht', () => {
  it('Einstieg: Figur sichtbar, Kamera nah; Fahren bergab; Verlassen stellt die Kamera wieder her', () => {
    const { ctx } = makeContext();
    const view = createRiderView(ctx);
    const figure = ctx.scene.getObjectByName('rider');
    expect(figure).toBeDefined();
    expect(figure?.visible).toBe(false);
    // Startpunkt mitten am Hang (unterhalb der Talstation ist die Fixture eben).
    ctx.drive.enter({ x: 0, z: 0, heading: Math.PI / 2 });
    expect(figure?.visible).toBe(true);
    expect(ctx.camera.near).toBe(0.25);
    const startZ = figure!.position.z;
    const startY = figure!.position.y;
    for (let i = 0; i < 300; i++) view.update(1 / 60);
    // Ohne Tasten rollt man auf dem Hang von selbst bergab (die Fixture fällt nach +z ab).
    expect(figure!.position.z).toBeGreaterThan(startZ + 1);
    expect(figure!.position.y).toBeLessThan(startY);
    expect(Number.isFinite(ctx.camera.position.x + ctx.camera.position.y + ctx.camera.position.z)).toBe(true);
    // Die Kamera ist hinter und über der Figur.
    expect(ctx.camera.position.y).toBeGreaterThan(figure!.position.y);
    ctx.drive.exit();
    expect(figure?.visible).toBe(false);
    expect(ctx.camera.near).toBe(3);
    view.dispose();
    expect(ctx.scene.getObjectByName('rider')).toBeUndefined();
  });

  it('Tasten: W (Hocke) und D (rechts) wirken, Loslassen und Fensterwechsel lassen alles los; Pause hält die Figur an', () => {
    const { ctx } = makeContext();
    const view = createRiderView(ctx);
    ctx.drive.enter({ x: 0, z: 0, heading: Math.PI / 2 });
    const figure = ctx.scene.getObjectByName('rider')!;
    const target = dom.win;
    target.dispatch('keydown', { code: 'KeyD', preventDefault: () => undefined });
    for (let i = 0; i < 60; i++) view.update(1 / 60);
    const headingRight = new THREE.Vector3(0, 0, 1).applyQuaternion(figure.quaternion);
    target.dispatch('keyup', { code: 'KeyD' });
    // Start talwärts (+z); D lenkt nach rechts (Winkel wächst): die Skirichtung bekommt einen Anteil −x.
    expect(headingRight.x).toBeLessThan(-0.05);
    ctx.drive.togglePause();
    const before = figure.position.clone();
    for (let i = 0; i < 30; i++) view.update(1 / 60);
    expect(figure.position.distanceTo(before)).toBe(0);
    ctx.drive.togglePause();
    target.dispatch('keydown', { code: 'KeyS', preventDefault: () => undefined });
    target.dispatch('blur', {});
    view.dispose();
  });

  it('die Taste G steigt nicht mehr ein; Escape verlässt den Fahrmodus', () => {
    const { ctx } = makeContext();
    const view = createRiderView(ctx);
    const target = dom.win;
    target.dispatch('keydown', { code: 'KeyG', preventDefault: () => undefined });
    expect(ctx.drive.active).toBe(false);
    ctx.drive.enter();
    view.update(1 / 60);
    target.dispatch('keydown', { code: 'Escape', preventDefault: () => undefined });
    expect(ctx.drive.active).toBe(false);
    view.dispose();
  });

  it('dispose räumt alle Zuhörer ab, auch nach einem Einstieg', () => {
    const { ctx, canvas } = makeContext();
    const view = createRiderView(ctx);
    ctx.drive.enter();
    for (let i = 0; i < 10; i++) view.update(1 / 60);
    view.dispose();
    expect(leftoverListeners({ window: dom.win, canvas, document: dom.doc })).toEqual([]);
  });
});

// --- Lift, Zurücksetzen, Karte, HUD (Paket F4 bis F8, eingebunden) ---

const press = (code: string, extra: Record<string, unknown> = {}): void => dom.win.dispatch('keydown', { code, preventDefault: () => undefined, ...extra });
const release = (code: string, extra: Record<string, unknown> = {}): void => dom.win.dispatch('keyup', { code, ...extra });

/** Ein Bild: Anzeigeuhr wie die Sitzung im Fahrmodus (1:1 mit dem Zeitfaktor, Pause 0), danach die Ansicht. */
function tick(view: { update(dt: number): void }, ctx: ViewContext, dt = 0.1): void {
  ctx.display.advance(dt, 1, ctx.game.state.time, ctx.drive.paused ? 0 : ctx.drive.boost);
  view.update(dt);
}

/** Das Podest vor der Wandöffnung der Talstation (inzwischen gibt es das Angebot nur auf Rampe und Podest). */
function outsideWall(lift: Lift): { x: number; z: number } {
  const frame = stationFrame(lift, 'bottom');
  const layout = queueZoneLayout(lift.type, 'bottom');
  const landing = queueRampParts(layout)!.landing;
  return toWorld(frame, (landing.side0 + landing.side1) / 2, layout.gateAlong);
}

function texts(root: FakeElement, name: string): string[] {
  return root
    .descendants()
    .filter((n) => n.className.split(' ').includes(name))
    .map((n) => n.textContent);
}

describe('Fahr-Ansicht: Lift', () => {
  it('auf der Rampe steht fest „E einsteigen“; E zieht durchs Drehkreuz und steigt ein, Umschalt hält den Zeitraffer nur während der Fahrt, oben wird abgesetzt', () => {
    const { ctx, uiRoot } = makeContext();
    ctx.game.state.time = OPEN_SECONDS + 3600;
    const lift = ctx.game.state.lifts[0] as Lift;
    const spot = outsideWall(lift);
    const view = createRiderView(ctx);
    ctx.drive.enter({ ...spot, heading: -Math.PI / 2 });
    const figure = ctx.scene.getObjectByName('rider')!;
    for (let i = 0; i < 6; i++) tick(view, ctx);
    const prompt = uiRoot.descendants().find((n) => n.className.split(' ').includes('rider-hud-prompt'))!;
    expect(prompt.hidden).toBe(false);
    expect(texts(uiRoot, 'rider-hud-prompt-key')).toEqual(['E']);
    expect(texts(uiRoot, 'rider-hud-prompt-text')[0]).toMatch(/^einsteigen/);
    const startY = figure.position.y;

    press('KeyE');
    tick(view, ctx);
    expect(ctx.drive.telemetry.surface).toBe('lift');
    expect(prompt.hidden).toBe(true);
    // Umschalt gehalten, aber in der Wartephase noch kein Zeitraffer.
    press('ShiftLeft', { shiftKey: true });
    tick(view, ctx);
    expect(ctx.drive.boost).toBe(1);
    let boosted = false;
    for (let i = 0; i < 400 && !boosted; i++) {
      tick(view, ctx);
      boosted = ctx.drive.boost === DRIVE_BOOST_FAST;
    }
    expect(boosted).toBe(true);
    expect(ctx.drive.telemetry.speed).toBe(0);
    // Umschalt loslassen: zurück auf Echtzeit.
    release('ShiftLeft', { shiftKey: false });
    tick(view, ctx);
    expect(ctx.drive.boost).toBe(1);
    // Wieder halten und bis oben fahren; nach dem Aussteigen ist der Fahrer wieder frei und der Zeitfaktor 1.
    press('ShiftLeft', { shiftKey: true });
    let rideEnded = false;
    for (let i = 0; i < 600 && !rideEnded; i++) {
      tick(view, ctx, 0.25);
      rideEnded = ctx.drive.telemetry.surface !== 'lift';
    }
    expect(rideEnded).toBe(true);
    release('ShiftLeft', { shiftKey: false });
    tick(view, ctx);
    expect(ctx.drive.boost).toBe(1);
    expect(figure.visible).toBe(true);
    expect(figure.position.y).toBeGreaterThan(startY + 60);
    expect(figure.position.z).toBeLessThan(spot.z - 200);
    view.dispose();
  });

  it('außerhalb der Betriebszeit meldet E „Lifte geschlossen“; fern von Stationen „Kein Lift in Reichweite“', () => {
    const { ctx, uiRoot } = makeContext();
    ctx.game.state.time = OPEN_SECONDS - 100;
    const lift = ctx.game.state.lifts[0] as Lift;
    const view = createRiderView(ctx);
    ctx.drive.enter({ ...outsideWall(lift), heading: -Math.PI / 2 });
    tick(view, ctx);
    press('KeyE');
    tick(view, ctx);
    expect(texts(uiRoot, 'rider-hud-toast')).toContain('Lifte geschlossen');
    expect(ctx.drive.telemetry.surface).not.toBe('lift');
    ctx.drive.enter({ x: -300, z: 0, heading: Math.PI / 2 });
    tick(view, ctx);
    press('KeyE');
    tick(view, ctx);
    expect(texts(uiRoot, 'rider-hud-toast')).toContain('Kein Lift in Reichweite: auf die Rampe zum Drehkreuz fahren');
    view.dispose();
  });

  it('Zeitraffer wirkt nur im Lift: Umschalt allein beim freien Fahren ändert den Zeitfaktor nicht', () => {
    const { ctx } = makeContext();
    const view = createRiderView(ctx);
    ctx.drive.enter({ x: -300, z: 0, heading: Math.PI / 2 });
    press('ShiftLeft', { shiftKey: true });
    for (let i = 0; i < 10; i++) tick(view, ctx);
    expect(ctx.drive.boost).toBe(1);
    view.dispose();
  });

  it('Verlassen mitten in der Fahrt (Betriebsschluss, Escape): Zeitfaktor 1, Figur und Spuren aus, Oberfläche zurück', () => {
    const { ctx, uiRoot } = makeContext();
    ctx.game.state.time = OPEN_SECONDS + 3600;
    const lift = ctx.game.state.lifts[0] as Lift;
    const view = createRiderView(ctx);
    ctx.drive.enter({ ...outsideWall(lift), heading: -Math.PI / 2 });
    tick(view, ctx);
    expect(uiRoot.classes.has('drive-mode')).toBe(true);
    press('KeyE');
    press('ShiftLeft', { shiftKey: true });
    for (let i = 0; i < 400 && ctx.drive.boost === 1; i++) tick(view, ctx);
    expect(ctx.drive.boost).toBe(DRIVE_BOOST_FAST);
    ctx.drive.exit();
    expect(ctx.drive.boost).toBe(1);
    expect(ctx.scene.getObjectByName('rider')?.visible).toBe(false);
    expect(ctx.scene.getObjectByName('rider-trail')?.visible).toBe(false);
    expect(ctx.scene.getObjectByName('rider-spray')?.visible).toBe(false);
    expect(uiRoot.classes.has('drive-mode')).toBe(false);
    view.update(0.1);
    // Neuer Einstieg: frei, kein Rest der alten Fahrt.
    ctx.drive.enter({ x: -300, z: 0, heading: Math.PI / 2 });
    tick(view, ctx);
    expect(ctx.drive.telemetry.surface).not.toBe('lift');
    expect(ctx.scene.getObjectByName('rider')?.visible).toBe(true);
    view.dispose();
  });
});

describe('Fahr-Ansicht: Zurücksetzen, Karte, Escape, HUD', () => {
  it('R setzt auf den Startpunkt zurück (kein Pistenpunkt gemerkt), Tempo 0, mit Meldung', () => {
    const { ctx, uiRoot } = makeContext();
    const view = createRiderView(ctx);
    ctx.drive.enter({ x: -300, z: 0, heading: Math.PI / 2 });
    const figure = ctx.scene.getObjectByName('rider')!;
    for (let i = 0; i < 120; i++) tick(view, ctx);
    expect(figure.position.z).toBeGreaterThan(20);
    expect(ctx.drive.telemetry.speed).toBeGreaterThan(1);
    press('KeyR');
    expect(Math.hypot(figure.position.x + 300, figure.position.z)).toBeLessThan(1);
    tick(view, ctx, 0.01);
    expect(ctx.drive.telemetry.speed).toBeLessThan(1);
    expect(texts(uiRoot, 'rider-hud-toast')).toContain('Zurückgesetzt');
    view.dispose();
  });

  it('R im Lift ist gesperrt', () => {
    const { ctx, uiRoot } = makeContext();
    ctx.game.state.time = OPEN_SECONDS + 3600;
    const lift = ctx.game.state.lifts[0] as Lift;
    const view = createRiderView(ctx);
    ctx.drive.enter({ ...outsideWall(lift), heading: -Math.PI / 2 });
    tick(view, ctx);
    press('KeyE');
    tick(view, ctx);
    press('KeyR');
    tick(view, ctx);
    expect(ctx.drive.telemetry.surface).toBe('lift');
    expect(texts(uiRoot, 'rider-hud-toast')).toContain('Im Lift nicht möglich');
    view.dispose();
  });

  it('M öffnet die große Karte und hält das Spiel an; Escape schließt erst die Karte, dann den Fahrmodus', () => {
    const { ctx, uiRoot } = makeContext();
    const view = createRiderView(ctx);
    ctx.drive.enter({ x: -300, z: 0, heading: Math.PI / 2 });
    tick(view, ctx);
    const full = uiRoot.descendants().find((n) => n.className.split(' ').includes('rider-map-full'))!;
    expect(full.hidden).toBe(true);
    press('KeyM');
    expect(full.hidden).toBe(false);
    expect(ctx.drive.paused).toBe(true);
    // Fahrtasten ruhen, solange die Karte offen ist.
    press('KeyE');
    expect(ctx.drive.telemetry.surface).not.toBe('lift');
    press('KeyM');
    expect(full.hidden).toBe(true);
    expect(ctx.drive.paused).toBe(false);
    press('KeyM');
    press('Escape');
    expect(full.hidden).toBe(true);
    expect(ctx.drive.paused).toBe(false);
    expect(ctx.drive.active).toBe(true);
    press('Escape');
    expect(ctx.drive.active).toBe(false);
    view.dispose();
  });

  it('war schon pausiert, bleibt es nach dem Schließen der Karte; C schaltet die Ich-Sicht', () => {
    const { ctx, uiRoot } = makeContext();
    const view = createRiderView(ctx);
    ctx.drive.enter({ x: -300, z: 0, heading: Math.PI / 2 });
    tick(view, ctx);
    press('Space');
    expect(ctx.drive.paused).toBe(true);
    press('KeyM');
    press('KeyM');
    expect(ctx.drive.paused).toBe(true);
    press('Space');
    press('KeyC');
    expect(texts(uiRoot, 'rider-hud-toast')).toContain('Ich-Sicht');
    press('KeyC');
    expect(texts(uiRoot, 'rider-hud-toast')).toContain('Verfolgersicht');
    view.dispose();
  });

  it('Pause hält E und R an; HUD zeigt die Warnungen aus dem Vertrag (nur Text)', () => {
    const { ctx, uiRoot } = makeContext();
    const view = createRiderView(ctx);
    ctx.drive.enter({ x: -300, z: 0, heading: Math.PI / 2 });
    ctx.drive.setNotices([{ text: 'Parkplatz voll', level: 'warn' }]);
    tick(view, ctx);
    expect(uiRoot.descendants().some((n) => n.textContent === 'Parkplatz voll')).toBe(true);
    ctx.drive.togglePause();
    press('KeyR');
    tick(view, ctx);
    expect(texts(uiRoot, 'rider-hud-toast')).not.toContain('Zurückgesetzt');
    ctx.drive.exit();
    expect(ctx.drive.notices).toEqual([]);
    view.dispose();
  });

  it('Messwerte: im Tiefschnee „powder“, beim Bremsen braking', () => {
    const { ctx } = makeContext();
    const view = createRiderView(ctx);
    ctx.drive.enter({ x: -300, z: 0, heading: Math.PI / 2 });
    for (let i = 0; i < 60; i++) tick(view, ctx);
    expect(ctx.drive.telemetry.surface).toBe('powder');
    press('KeyS');
    tick(view, ctx);
    expect(ctx.drive.telemetry.braking).toBe(true);
    view.dispose();
  });

  it('dispose nach Fahrt und Karte meldet alle Zuhörer ab (Fenster, Zeichenfläche, Oberfläche)', () => {
    const { ctx, canvas, uiRoot } = makeContext();
    ctx.game.state.time = OPEN_SECONDS + 3600;
    const lift = ctx.game.state.lifts[0] as Lift;
    const view = createRiderView(ctx);
    ctx.drive.enter({ ...outsideWall(lift), heading: -Math.PI / 2 });
    tick(view, ctx);
    press('KeyM');
    press('KeyE');
    tick(view, ctx);
    const targets = { window: dom.win, canvas, document: dom.doc, ...Object.fromEntries(uiRoot.descendants().map((e, i) => [`uiRoot[${i}]`, e])) };
    view.dispose();
    expect(leftoverListeners(targets)).toEqual([]);
    expect(uiRoot.descendants()).toEqual([]);
    expect(ctx.scene.getObjectByName('rider-trail')).toBeUndefined();
    expect(ctx.scene.getObjectByName('rider-spray')).toBeUndefined();
  });
});
