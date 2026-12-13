// Fahr-HUD im Schein-DOM: Ein-/Ausschalten, Anzeigen, Pause, Meldungen, Inspektion, Aufräumen.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OPEN_SECONDS } from '../core/day';
import { createFixtureGame } from '../core/testing/fixture';
import { FakeElement, installFakeDom, leftoverListeners, type FakeDom } from '../testing/fake-dom';
import { createRiderHud, DRIVE_MODE_CLASS, MAX_TOASTS, TOAST_SECONDS, type RiderHudInfo } from './hud-render';

let dom: FakeDom;
beforeEach(() => {
  dom = installFakeDom();
});
afterEach(() => dom.restore());

function setup() {
  const uiRoot = new FakeElement('div');
  const game = createFixtureGame();
  game.state.time = OPEN_SECONDS;
  const hud = createRiderHud(uiRoot as unknown as HTMLElement, { game });
  return { uiRoot, game, hud };
}

function byClass(root: FakeElement, name: string): FakeElement {
  const found = [root, ...root.descendants()].find((n) => n.className.split(' ').includes(name));
  if (!found) throw new Error(`Klasse fehlt: ${name}`);
  return found;
}

function all(root: FakeElement, name: string): FakeElement[] {
  return [root, ...root.descendants()].filter((n) => n.className.split(' ').includes(name));
}

const BASE: RiderHudInfo = { speed: 0, paused: false, boost: 1, surface: 'powder', x: 500, z: 500 };

describe('Fahr-HUD', () => {
  it('ist nach dem Aufbau aus; setActive schaltet Klasse und Sichtbarkeit', () => {
    const { uiRoot, hud } = setup();
    const root = byClass(uiRoot, 'rider-hud');
    expect(root.hidden).toBe(true);
    expect(uiRoot.classes.has(DRIVE_MODE_CLASS)).toBe(false);
    hud.setActive(true);
    expect(root.hidden).toBe(false);
    expect(uiRoot.classes.has(DRIVE_MODE_CLASS)).toBe(true);
    hud.setActive(false);
    expect(root.hidden).toBe(true);
    expect(uiRoot.classes.has(DRIVE_MODE_CLASS)).toBe(false);
  });

  it('zeigt Konto, Uhr und Tempo in km/h', () => {
    const { uiRoot, hud, game } = setup();
    hud.setActive(true);
    hud.update({ ...BASE, speed: 25 });
    expect(byClass(uiRoot, 'rider-hud-balance').textContent).toContain('100.000');
    expect(byClass(uiRoot, 'rider-hud-clock').textContent).toContain('08:30');
    expect(byClass(uiRoot, 'rider-hud-kmh').textContent).toBe('90');
    game.state.economy.balance = -50;
    hud.update({ ...BASE, speed: 0 });
    expect(byClass(uiRoot, 'rider-hud-balance').classes.has('rider-hud-negative')).toBe(true);
    expect(byClass(uiRoot, 'rider-hud-kmh').textContent).toBe('0');
  });

  it('Pause und Zeitraffer sind nur bei Bedarf sichtbar', () => {
    const { uiRoot, hud } = setup();
    hud.setActive(true);
    const pause = byClass(uiRoot, 'rider-hud-pause');
    const boost = byClass(uiRoot, 'rider-hud-boost');
    hud.update(BASE);
    expect(pause.hidden).toBe(true);
    expect(boost.hidden).toBe(true);
    hud.update({ ...BASE, paused: true, boost: 20 });
    expect(pause.hidden).toBe(false);
    expect(byClass(uiRoot, 'rider-hud-pause-title').textContent).toBe('Pause');
    expect(boost.hidden).toBe(false);
    expect(boost.textContent).toBe('Zeitraffer ×20');
    hud.update(BASE);
    expect(pause.hidden).toBe(true);
    expect(boost.hidden).toBe(true);
  });

  it('Inspektionszeile: Piste mit Auslastung, abseits, Fels, Lift; in der Luft bleibt die letzte Zeile', () => {
    const { uiRoot, hud, game } = setup();
    hud.setActive(true);
    const line = byClass(uiRoot, 'rider-hud-inspect');
    // Fixture: rote Piste 'piste-2' (Mittellinie bei x ≈ 60, z = 0), Breite 30
    hud.update({ ...BASE, surface: 'piste', x: 60, z: 0, slope: 0.3 });
    expect(line.textContent).toBe('Rot 2 · Steigung 30 % · Auslastung 0 %');
    hud.update({ ...BASE, frameSeconds: 1, surface: 'powder', x: 400, z: 0 });
    expect(line.textContent).toBe('Abseits · Tiefschnee');
    hud.update({ ...BASE, frameSeconds: 1, surface: 'rock' });
    expect(line.textContent).toBe('Fels');
    hud.update({ ...BASE, frameSeconds: 1, surface: 'air' });
    expect(line.textContent).toBe('Fels');
    hud.update({ ...BASE, frameSeconds: 1, surface: 'lift', liftId: 'lift-1' });
    expect(line.textContent).toBe('Sessellift 1 · keine Schlange · Auslastung 0 %');
    // Mittelstation und Talfahrt zählen zum echten Lift
    hud.update({ ...BASE, frameSeconds: 1, surface: 'lift', liftId: 'lift-1:down' });
    expect(line.textContent).toContain('Sessellift 1');
    // Wartende: 3 Gäste in der Schlange, 20 Personen/Min. -> (3+1)*60/20 = 12 s -> keine Schlange; mit 12 -> 39 s -> 1 Min.
    const lift = game.state.lifts[0]!;
    lift.capacityPerMinute = 2;
    for (let i = 0; i < 5; i++) {
      game.state.guests.push({ id: `g${i}`, activity: { kind: 'queueing', liftId: 'lift-1', since: 0 } } as never);
    }
    hud.update({ ...BASE, frameSeconds: 1, surface: 'lift', liftId: 'lift-1' });
    expect(line.textContent).toContain('Schlange 3 Min.');
  });

  it('Meldungen: erscheinen, altern, verschwinden, höchstens MAX_TOASTS; ohne aktives HUD keine', () => {
    const { uiRoot, hud } = setup();
    hud.toast('Zu früh');
    hud.setActive(true);
    hud.update(BASE);
    expect(all(uiRoot, 'rider-hud-toast')).toHaveLength(0);
    hud.toast('Lift schließt gleich');
    expect(all(uiRoot, 'rider-hud-toast').map((n) => n.textContent)).toEqual(['Lift schließt gleich']);
    hud.toast('Lift schließt gleich');
    expect(all(uiRoot, 'rider-hud-toast')).toHaveLength(1);
    for (let i = 0; i < MAX_TOASTS + 2; i++) hud.toast(`Meldung ${i}`);
    expect(all(uiRoot, 'rider-hud-toast')).toHaveLength(MAX_TOASTS);
    // Ausblenden kurz vor dem Ende, dann weg
    hud.update({ ...BASE, frameSeconds: TOAST_SECONDS - 0.3 });
    expect(all(uiRoot, 'rider-hud-toast-fading').length).toBeGreaterThan(0);
    hud.update({ ...BASE, frameSeconds: 0.5 });
    expect(all(uiRoot, 'rider-hud-toast')).toHaveLength(0);
  });

  it('Meldungen einer Gruppe ersetzen einander (Mausrad: Sichtfeld)', () => {
    const { uiRoot, hud } = setup();
    hud.setActive(true);
    hud.toast('Sichtfeld 125°', 'fov');
    hud.toast('Zurückgesetzt');
    hud.toast('Sichtfeld 130°', 'fov');
    expect(all(uiRoot, 'rider-hud-toast').map((n) => n.textContent)).toEqual(['Sichtfeld 130°', 'Zurückgesetzt']);
  });

  it('Warnungen: dringende zuerst, höchstens zwei; ändern sich mit dem Takt', () => {
    const { uiRoot, hud } = setup();
    hud.setActive(true);
    hud.update({
      ...BASE,
      warnings: [
        { text: 'Parkplatz voll', level: 'warn' },
        { text: 'Lange Schlange an Sessellift 1', level: 'bad' },
        { text: 'Pisten ungepflegt', level: 'warn' },
      ],
    });
    const notices = all(uiRoot, 'rider-hud-notice');
    expect(notices.map((n) => n.children[0]?.textContent)).toEqual(['Lange Schlange an Sessellift 1', 'Parkplatz voll']);
    expect(notices[0]!.className).toContain('notice-bad');
    hud.update({ ...BASE, frameSeconds: 1, warnings: [] });
    expect(all(uiRoot, 'rider-hud-notice')).toHaveLength(0);
  });

  it('Tastenzeile zeigt die wesentlichen Tasten, auch Ich-Sicht und Karte', () => {
    const { uiRoot } = setup();
    const keys = byClass(uiRoot, 'rider-hud-keys');
    const text = keys.descendants().map((n) => n.textContent).join(' ');
    for (const word of ['Esc', 'zurück', 'Lift', 'zurücksetzen', 'Hocke/Stöcke', 'bremsen', 'Pause', 'Ich-Sicht', 'Karte']) {
      expect(text).toContain(word);
    }
  });

  it('Tastenzeile blendet nach 10 s Fahrzeit aus (Pause zählt nicht) und kommt per showKeys für 6 s wieder', () => {
    const { uiRoot, hud } = setup();
    hud.setActive(true);
    const keys = byClass(uiRoot, 'rider-hud-keys');
    const hidden = (): boolean => keys.classList.contains('rider-hud-keys-hidden');
    hud.update({ ...BASE, frameSeconds: 5 });
    expect(hidden()).toBe(false);
    hud.update({ ...BASE, frameSeconds: 100, paused: true });
    expect(hidden()).toBe(false);
    hud.update({ ...BASE, frameSeconds: 5.5 });
    expect(hidden()).toBe(true);
    hud.showKeys();
    expect(hidden()).toBe(false);
    hud.update({ ...BASE, frameSeconds: 5 });
    expect(hidden()).toBe(false);
    hud.update({ ...BASE, frameSeconds: 1.5 });
    expect(hidden()).toBe(true);
  });

  it('ohne setActive(true) ändert update nichts', () => {
    const { uiRoot, hud } = setup();
    hud.update({ ...BASE, speed: 20, paused: true });
    expect(byClass(uiRoot, 'rider-hud-kmh').textContent).toBe('0');
    expect(byClass(uiRoot, 'rider-hud-pause').hidden).toBe(true);
  });

  it('dispose entfernt alles, stellt die Klasse zurück und lässt keinen Zuhörer übrig', () => {
    const { uiRoot, hud } = setup();
    hud.setActive(true);
    hud.update(BASE);
    hud.dispose();
    expect(uiRoot.children).toHaveLength(0);
    expect(uiRoot.classes.has(DRIVE_MODE_CLASS)).toBe(false);
    expect(leftoverListeners({ uiRoot, doc: dom.doc, win: dom.win })).toEqual([]);
    // nach dispose harmlos
    hud.update(BASE);
    hud.toast('x');
  });
});
