import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { Terrain } from '../core/terrain';
import { FakeElement, installFakeDom, type FakeDom } from '../testing/fake-dom';
import { createRiderMap, MINI_SIZE, structureKey, type RiderMap } from './map-render';
import type { GameState } from '../core/state';

let dom: FakeDom;
beforeEach(() => {
  dom = installFakeDom();
});
afterEach(() => dom.restore());

type Logs = Map<string, string[]>;

/** Schein-Zeichenfläche: zählt Aufrufe je Canvas-Klasse (Schein-DOM kennt kein Canvas 2D). */
function withRecordingCanvas(): Logs {
  const logs: Logs = new Map();
  dom.doc.createElement = (tag: string): FakeElement => {
    const element = new FakeElement(tag);
    if (tag === 'canvas') {
      const calls: string[] = [];
      const store: Record<string | symbol, unknown> = {};
      const context = new Proxy(store, {
        get(target, prop) {
          if (prop === 'measureText') return () => ({ width: 50 });
          if (prop === 'createImageData') {
            return (w: number, h: number) => {
              calls.push('createImageData');
              return { data: new Uint8ClampedArray(w * h * 4) };
            };
          }
          if (prop in target) return target[prop];
          return () => {
            calls.push(String(prop));
          };
        },
        set(target, prop, value) {
          target[prop] = value;
          return true;
        },
      });
      Object.assign(element, { getContext: () => context });
      logs.set(`canvas#${logs.size}`, calls);
      (element as unknown as { calls: string[] }).calls = calls;
    }
    return element;
  };
  return logs;
}

function callsOf(canvas: FakeElement): string[] {
  return (canvas as unknown as { calls: string[] }).calls;
}

interface Setup {
  map: RiderMap;
  parent: FakeElement;
  mini: FakeElement;
  miniCanvas: FakeElement;
  full: FakeElement;
  fullCanvas: FakeElement;
  infoBox: FakeElement;
  closeButton: FakeElement;
  infoClose: FakeElement;
  state: GameState;
  terrain: Terrain;
}

function setup(terrain: Terrain = createFixtureTerrain()): Setup {
  const parent = new FakeElement('div');
  const state = createFixtureState();
  const map = createRiderMap(parent as unknown as HTMLElement, { terrain, getState: () => state });
  const mini = parent.children[0] as FakeElement;
  const miniCanvas = mini.children[0] as FakeElement;
  const full = parent.children[1] as FakeElement;
  const panel = full.children[0] as FakeElement;
  const header = panel.children[0] as FakeElement;
  const body = panel.children[1] as FakeElement;
  return {
    map,
    parent,
    mini,
    miniCanvas,
    full,
    fullCanvas: body.children[0] as FakeElement,
    infoBox: body.children[1] as FakeElement,
    closeButton: header.children[2] as FakeElement,
    infoClose: (body.children[1] as FakeElement).children[0]?.children[1] as FakeElement,
    state,
    terrain,
  };
}

describe('Karten im Fahrmodus (Schein-DOM)', () => {
  it('baut Minikarte und große Karte auf, beide zunächst unsichtbar', () => {
    const s = setup();
    expect(s.parent.children).toHaveLength(2);
    expect(s.mini.hidden).toBe(true);
    expect(s.full.hidden).toBe(true);
    expect(s.map.isFullOpen()).toBe(false);
    s.map.setVisible(true);
    expect(s.mini.hidden).toBe(false);
    s.map.dispose();
  });

  it('ohne 2D-Zeichenfläche (null) wirft nichts, und dispose räumt alles ab', () => {
    const s = setup();
    s.map.setVisible(true);
    s.map.setRider(0, 100, Math.PI / 2);
    s.map.update();
    s.map.cycleZoom();
    s.map.update(0.1);
    s.map.dispose();
    expect(s.parent.children).toHaveLength(0);
    for (const e of [...s.mini.descendants(), ...s.full.descendants()]) expect(e.remaining(), e.tagName).toEqual([]);
    expect(s.mini.remaining()).toEqual([]);
    expect(s.full.remaining()).toEqual([]);
  });

  it('meldet das Mausrad an und beim Aufräumen wieder ab', () => {
    const s = setup();
    expect(s.mini.registrations.length).toBeGreaterThan(0);
    s.map.dispose();
    expect(s.mini.remaining()).toEqual([]);
  });

  it('Mausrad über der Karte zoomt und verhindert das Standardverhalten; unsichtbar nicht', () => {
    const s = setup();
    let prevented = 0;
    const wheel = (deltaY: number): void => s.mini.dispatch('wheel', { deltaY, deltaMode: 0, preventDefault: () => prevented++, stopPropagation: () => {} });
    wheel(-100);
    expect(prevented).toBe(0);
    expect(s.map.zoomRadius()).toBe(300);
    s.map.setVisible(true);
    wheel(-100);
    expect(prevented).toBe(1);
    expect(s.map.zoomRadius()).toBeLessThan(300);
    const closer = s.map.zoomRadius();
    wheel(300);
    expect(s.map.zoomRadius()).toBeGreaterThan(closer);
    s.map.dispose();
  });

  it('Tasten-Zoom und M-Stufen: 300 → 700 → 120 → 300, Grenzen 80 bis 1200 m', () => {
    const s = setup();
    s.map.setVisible(true);
    s.map.cycleZoom();
    expect(s.map.zoomRadius()).toBe(700);
    s.map.cycleZoom();
    expect(s.map.zoomRadius()).toBe(120);
    s.map.cycleZoom();
    expect(s.map.zoomRadius()).toBe(300);
    for (let i = 0; i < 40; i++) s.map.zoomStep(1);
    expect(s.map.zoomRadius()).toBe(80);
    for (let i = 0; i < 40; i++) s.map.zoomStep(-1);
    expect(s.map.zoomRadius()).toBe(1200);
    s.map.dispose();
  });

  it('die Struktur-Kennung ändert sich mit Pisten, Liften und Gelände-Revision', () => {
    const state = createFixtureState();
    const key = structureKey(state, 0);
    expect(structureKey(state, 0)).toBe(key);
    expect(structureKey(state, 1)).not.toBe(key);
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.top = { x: lift.top.x + 50, z: lift.top.z };
    expect(structureKey(state, 0)).not.toBe(key);
  });
});

describe('Karten: Neuzeichnen nur bei Änderung (Schein-Zeichenfläche)', () => {
  it('zeichnet das Relief einmal und die Minikarte nur bei merklicher Bewegung neu', () => {
    withRecordingCanvas();
    const s = setup();
    s.map.setVisible(true);
    s.map.setRider(0, 100, Math.PI / 2);
    s.map.update();
    const mini = callsOf(s.miniCanvas);
    const drawsAfterFirst = mini.filter((c) => c === 'fillRect').length;
    expect(drawsAfterFirst).toBe(1);

    s.map.setRider(0.3, 100.3, Math.PI / 2 + 0.001);
    s.map.update();
    expect(mini.filter((c) => c === 'fillRect')).toHaveLength(1);

    s.map.setRider(0, 120, Math.PI / 2);
    s.map.update();
    expect(mini.filter((c) => c === 'fillRect')).toHaveLength(2);

    s.map.setRider(0, 120, Math.PI / 2 + 0.5);
    s.map.update();
    expect(mini.filter((c) => c === 'fillRect')).toHaveLength(3);
    s.map.dispose();
  });

  it('das Relief wird nicht je Bild neu gerechnet, aber bei neuer Gelände-Revision', () => {
    const logs = withRecordingCanvas();
    const base = createFixtureTerrain();
    let revision = 0;
    const terrain: Terrain = new Proxy(base, {
      get(target, prop, receiver) {
        if (prop === 'revision') return revision;
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const s = setup(terrain);
    s.map.setVisible(true);
    s.map.setRider(0, 0, 0);
    s.map.update();
    const reliefBuilds = (): number => [...logs.values()].reduce((n, calls) => n + calls.filter((c) => c === 'createImageData').length, 0);
    expect(reliefBuilds()).toBe(1);
    s.map.setRider(100, 100, 1);
    s.map.update();
    s.map.setRider(200, 200, 2);
    s.map.update();
    expect(reliefBuilds()).toBe(1);
    revision = 1;
    s.map.setRider(300, 300, 2);
    s.map.update();
    expect(reliefBuilds()).toBe(2);
    s.map.dispose();
  });

  it('Zoomen zeichnet neu, bis die Glättung das Ziel erreicht; danach ruht die Karte', () => {
    withRecordingCanvas();
    const s = setup();
    s.map.setVisible(true);
    s.map.setRider(0, 0, 0);
    s.map.update();
    const mini = callsOf(s.miniCanvas);
    const draws = (): number => mini.filter((c) => c === 'fillRect').length;
    expect(draws()).toBe(1);
    s.map.update();
    expect(draws()).toBe(1);
    s.map.cycleZoom();
    s.map.update(1 / 60);
    expect(draws()).toBe(2);
    for (let i = 0; i < 300; i++) s.map.update(1 / 60);
    const settled = draws();
    s.map.update(1 / 60);
    expect(draws()).toBe(settled);
    s.map.dispose();
  });

  it('die Minikarte hat die feste Kantenlänge', () => {
    const s = setup();
    expect(s.miniCanvas.style.width).toBe(`${MINI_SIZE}px`);
    s.map.dispose();
  });

  it('unsichtbar zeichnet nichts', () => {
    withRecordingCanvas();
    const s = setup();
    s.map.setRider(0, 0, 0);
    s.map.update();
    expect(callsOf(s.miniCanvas).filter((c) => c === 'fillRect')).toHaveLength(0);
    s.map.dispose();
  });
});

/** Gelände wie die Fixture, aber so groß wie die echte Karte: der 1.500-m-Ausschnitt passt hinein, die Fahrermitte bleibt in der Bildmitte. */
function wideTerrain(): Terrain {
  return new Proxy(createFixtureTerrain(), {
    get(target, prop, receiver) {
      if (prop === 'width') return 6000;
      if (prop === 'depth') return 4000;
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
}

describe('Große Karte (Schein-DOM)', () => {
  /** Öffnet die große Karte mit dem Fahrer mitten auf dem Lift (Weltpunkt 0 | 50): Bildmitte = (400, 300) der Schein-Fläche. */
  function openAtLift(): Setup {
    const s = setup(wideTerrain());
    s.map.setVisible(true);
    s.map.setRider(0, 50, Math.PI / 2);
    s.map.openFull();
    s.map.update();
    return s;
  }
  const down = (s: Setup, x: number, y: number): void => s.fullCanvas.dispatch('pointerdown', { clientX: x, clientY: y, button: 0, pointerId: 1 });
  const move = (s: Setup, x: number, y: number): void => s.fullCanvas.dispatch('pointermove', { clientX: x, clientY: y, pointerId: 1 });
  const up = (s: Setup, x: number, y: number): void => s.fullCanvas.dispatch('pointerup', { clientX: x, clientY: y, button: 0, pointerId: 1 });
  const click = (s: Setup, x: number, y: number): void => {
    down(s, x, y);
    up(s, x, y);
  };
  const infoText = (s: Setup): string => s.infoBox.descendants().map((e) => e.textContent).join('|');

  it('öffnet und schließt, meldet jede Änderung und lässt sich abmelden', () => {
    const s = setup();
    const seen: boolean[] = [];
    const off = s.map.onFullChange((open) => seen.push(open));
    s.map.openFull(); // Minikarte unsichtbar: nichts
    expect(s.map.isFullOpen()).toBe(false);
    s.map.setVisible(true);
    s.map.openFull();
    expect(s.map.isFullOpen()).toBe(true);
    expect(s.full.hidden).toBe(false);
    s.map.openFull(); // schon offen: keine zweite Meldung
    s.map.closeFull();
    expect(s.full.hidden).toBe(true);
    expect(seen).toEqual([true, false]);
    off();
    s.map.openFull();
    expect(seen).toEqual([true, false]);
    s.map.dispose();
  });

  it('ein Klick auf die Minikarte öffnet die große Karte (nur sichtbar)', () => {
    const s = setup();
    const seen: boolean[] = [];
    s.map.onFullChange((open) => seen.push(open));
    s.mini.dispatch('click');
    expect(s.map.isFullOpen()).toBe(false);
    s.map.setVisible(true);
    s.mini.dispatch('click');
    expect(s.map.isFullOpen()).toBe(true);
    expect(seen).toEqual([true]);
    s.map.dispose();
  });

  it('der Schließen-Knopf, setVisible(false) und handleEscape schließen die Karte', () => {
    const s = setup();
    const seen: boolean[] = [];
    s.map.onFullChange((open) => seen.push(open));
    s.map.setVisible(true);
    expect(s.map.handleEscape()).toBe(false);
    s.map.openFull();
    s.closeButton.dispatch('click');
    expect(s.map.isFullOpen()).toBe(false);
    s.map.openFull();
    expect(s.map.handleEscape()).toBe(true);
    expect(s.map.isFullOpen()).toBe(false);
    s.map.openFull();
    s.map.setVisible(false);
    expect(s.map.isFullOpen()).toBe(false);
    expect(seen).toEqual([true, false, true, false, true, false]);
    s.map.dispose();
  });

  it('Klick auf den Lift zeigt den Info-Kasten; Escape schließt erst ihn, dann die Karte', () => {
    const s = openAtLift();
    expect(s.infoBox.hidden).toBe(true);
    click(s, 400, 300);
    expect(s.infoBox.hidden).toBe(false);
    const text = infoText(s);
    expect(text).toContain('Sessellift 1');
    expect(text).toContain('Förderleistung');
    expect(text).toContain('Schlange');
    expect(s.map.handleEscape()).toBe(true);
    expect(s.infoBox.hidden).toBe(true);
    expect(s.map.isFullOpen()).toBe(true);
    expect(s.map.handleEscape()).toBe(true);
    expect(s.map.isFullOpen()).toBe(false);
    s.map.dispose();
  });

  it('Klick auf die Piste zeigt ihre Werte, Klick ins Leere und das × schließen den Kasten', () => {
    const s = setup(wideTerrain());
    s.map.setVisible(true);
    s.map.setRider(60, 0, 0); // Piste bei z = 0 liegt bei x = 60: Mitte der Schein-Fläche
    s.map.openFull();
    s.map.update();
    click(s, 400, 300);
    expect(infoText(s)).toContain('Rot 2');
    expect(infoText(s)).toContain('Pistenzustand');
    expect(infoText(s)).toContain('Schwierigkeit');
    click(s, 790, 590); // leere Ecke
    expect(s.infoBox.hidden).toBe(true);
    click(s, 400, 300);
    expect(s.infoBox.hidden).toBe(false);
    s.infoClose.dispatch('click');
    expect(s.infoBox.hidden).toBe(true);
    s.map.dispose();
  });

  it('Ziehen verschiebt die Karte und wählt nichts aus; danach trifft der Klick die neue Lage', () => {
    const s = openAtLift();
    down(s, 400, 300);
    move(s, 460, 340);
    move(s, 500, 350);
    up(s, 500, 350);
    expect(s.infoBox.hidden).toBe(true);
    click(s, 500, 350); // der Lift ist mit der Karte mitgewandert
    expect(infoText(s)).toContain('Sessellift 1');
    s.map.dispose();
  });

  it('Zeigen über einer Linie setzt den Handzeiger, daneben nicht', () => {
    const s = openAtLift();
    move(s, 400, 300);
    expect(s.fullCanvas.style.cursor).toBe('pointer');
    move(s, 790, 590);
    expect(s.fullCanvas.style.cursor).toBe('');
    s.map.dispose();
  });

  it('Mausrad über der Karte zoomt nur sie (Minikarte bleibt) und verhindert das Standardverhalten', () => {
    const s = openAtLift();
    let prevented = 0;
    let stopped = 0;
    const before = s.map.zoomRadius();
    s.full.dispatch('wheel', { deltaY: -200, deltaMode: 0, clientX: 400, clientY: 300, preventDefault: () => prevented++, stopPropagation: () => stopped++ });
    expect(prevented).toBe(1);
    expect(stopped).toBe(1);
    expect(s.map.zoomRadius()).toBe(before);
    click(s, 400, 300); // der Punkt unter dem Zeiger blieb stehen
    expect(infoText(s)).toContain('Sessellift 1');
    s.map.dispose();
  });

  it('Zeigerereignisse enden an der Karte und erreichen die 3D-Fläche nicht', () => {
    const s = openAtLift();
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'click', 'contextmenu']) {
      let stopped = 0;
      s.full.dispatch(type, { stopPropagation: () => stopped++ });
      expect(stopped, type).toBe(1);
    }
    s.map.dispose();
  });

  it('dispose räumt Zuhörer von Karte, Fenster und Elementen ab', () => {
    const s = openAtLift();
    expect(dom.win.remaining()).toContain('resize');
    s.map.dispose();
    expect(dom.win.remaining()).toEqual([]);
    for (const e of [s.full, ...s.full.descendants(), s.mini, ...s.mini.descendants()]) expect(e.remaining(), e.tagName).toEqual([]);
    expect(s.parent.children).toHaveLength(0);
    // nach dem Aufräumen meldet sich niemand mehr
    s.map.dispose();
  });
});

describe('Große Karte: Neuzeichnen nur bei Änderung', () => {
  it('zeichnet beim Öffnen einmal, ruht danach und zeichnet bei Hover, Ziehen und neuem Aufbau neu', () => {
    withRecordingCanvas();
    const s = setup();
    s.map.setVisible(true);
    s.map.setRider(0, 50, Math.PI / 2);
    s.map.openFull();
    const calls = callsOf(s.fullCanvas);
    const draws = (): number => calls.filter((c) => c === 'fillRect').length;
    s.map.update();
    expect(draws()).toBe(1);
    s.map.update();
    s.map.update();
    expect(draws()).toBe(1);
    s.fullCanvas.dispatch('pointermove', { clientX: 400, clientY: 300 });
    s.map.update();
    expect(draws()).toBe(2);
    s.fullCanvas.dispatch('pointermove', { clientX: 401, clientY: 300 }); // gleiche Linie
    s.map.update();
    expect(draws()).toBe(2);
    s.fullCanvas.dispatch('pointerdown', { clientX: 400, clientY: 300, button: 0 });
    s.fullCanvas.dispatch('pointermove', { clientX: 450, clientY: 320 });
    s.map.update();
    expect(draws()).toBe(3);
    s.fullCanvas.dispatch('pointerup', { clientX: 450, clientY: 320, button: 0 });
    s.map.setRider(0, 80, Math.PI / 2); // Fahrer bewegt sich merklich
    s.map.update();
    expect(draws()).toBe(4);
    s.state.pistes[0]?.points.push({ x: 20, z: 250 });
    s.map.update();
    expect(draws()).toBe(5);
    s.map.dispose();
  });

  it('geschlossen zeichnet die große Karte nichts; das Relief wird dabei nicht doppelt gerechnet', () => {
    const logs = withRecordingCanvas();
    const s = setup();
    s.map.setVisible(true);
    s.map.setRider(0, 0, 0);
    s.map.update();
    expect(callsOf(s.fullCanvas).filter((c) => c === 'fillRect')).toHaveLength(0);
    s.map.openFull();
    s.map.update();
    s.map.update();
    const builds = [...logs.values()].reduce((n, calls) => n + calls.filter((c) => c === 'createImageData').length, 0);
    expect(builds).toBe(1);
    s.map.dispose();
  });
});
