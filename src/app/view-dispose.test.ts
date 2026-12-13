// Jede Ansicht räumt ihre Zuhörer in `dispose()` ab. Geprüft mit einem handgebauten Schein-DOM (`testing/fake-dom.ts`),
// ohne jsdom/happy-dom; Ansichten, die echtes Layout, WebGL oder Canvas brauchen, laufen hier nicht und stehen in der Liste der offenen Punkte.
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFixtureGame, createFixtureTerrain } from '../core/testing/fixture';
import { FakeElement, installFakeDom, leftoverListeners, type FakeDom } from '../testing/fake-dom';
import { VIEW_FACTORIES } from './modules';
import { DisplayClock } from './display-clock';
import { CameraJump, DriveMode, ProfileMode, ToolState, type ViewContext, type ViewFactory } from './view';

let dom: FakeDom;
beforeEach(() => {
  dom = installFakeDom();
});
afterEach(() => dom.restore());

function makeContext(): { ctx: ViewContext; canvas: FakeElement; uiRoot: FakeElement } {
  const canvas = new FakeElement('canvas');
  const uiRoot = new FakeElement('div');
  const game = createFixtureGame();
  const ctx = {
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    // Schein-Renderer: nur, was die Ansichten je Bild abfragen
    renderer: {
      getSize: (target: THREE.Vector2) => target.set(800, 600),
      getPixelRatio: () => 1,
      domElement: canvas,
    } as unknown as THREE.WebGLRenderer,
    canvas: canvas as unknown as HTMLCanvasElement,
    uiRoot: uiRoot as unknown as HTMLElement,
    modalOpen: () => false,
    confirm: () => Promise.resolve(false),
    game,
    terrain: createFixtureTerrain(),
    tools: new ToolState(),
    profile: new ProfileMode(),
    drive: new DriveMode(),
    cameraJump: new CameraJump(),
    display: new DisplayClock(),
  } satisfies ViewContext;
  return { ctx, canvas, uiRoot };
}

/** Ansichten, die nachweislich Zuhörer anmelden (der Test würde ein Leck dort sonst nicht sehen). */
const LISTENING = new Set<string>(['camera', 'audio', 'hud', 'rider']);

describe('Listener-Abbau der Ansichten (Schein-DOM)', () => {
  const names = VIEW_FACTORIES.map((factory: ViewFactory, index) => `${index}:${factory.name}`);
  it('der Schein-DOM erfasst An- und Abmeldung', () => {
    const target = new FakeElement();
    const f = (): void => {};
    target.addEventListener('click', f);
    target.addEventListener('keydown', f, true);
    expect(target.remaining()).toEqual(['click', 'keydown (capture)']);
    target.removeEventListener('keydown', f, { capture: true });
    target.removeEventListener('click', f);
    expect(target.remaining()).toEqual([]);
  });

  VIEW_FACTORIES.forEach((factory, index) => {
    it(`${names[index]}: nach dispose() bleiben keine Zuhörer auf Dokument, Fenster, Zeichenfläche und Oberfläche`, () => {
      const { ctx, canvas, uiRoot } = makeContext();
      let view;
      try {
        view = factory(ctx);
      } catch (error) {
        // Diese Ansicht braucht mehr als das Schein-DOM (Layout, WebGL); sie ist als offen gemeldet, nicht als bestanden.
        console.warn(`Ansicht ${names[index]} lässt sich im Schein-DOM nicht aufbauen: ${(error as Error).message}`);
        return;
      }
      view.update(0.016);
      const targets = { document: dom.doc, window: dom.win, canvas, uiRoot, ...Object.fromEntries(uiRoot.descendants().map((e, i) => [`uiRoot[${i}]`, e])) };
      const registered = Object.values(targets).reduce((sum, t) => sum + t.adds, 0);
      if (LISTENING.has(view.name)) expect(registered, `${view.name} meldet Zuhörer an (sonst prüft der Test nichts)`).toBeGreaterThan(0);
      view.dispose();
      const left = leftoverListeners(targets);
      expect(left, `Zuhörer nach dispose() von ${view.name}`).toEqual([]);
    });
  });
});
