import { describe, expect, it } from 'vitest';
import type { Command, CommandResult, Quote } from '../core/commands';
import { CONNECTION_RADIUS, STATION_GAP } from '../core/connect';
import type { Vec2 } from '../core/state';
import { STATION_SPECS } from '../core/station-layout';
import { createFixtureState } from '../core/testing/fixture';
import { findDemolishTarget } from './picking';
import { EDIT_GRAB_RADIUS, nearestEditPoint } from './tool-preview';
import { connectionNote, PREVIEW_ID, ToolController, type ToolHost } from './tool-machine';

/** Scheinbarer Spielkern: merkt sich ausgeführte Kommandos, Prüfung lässt sich steuern. */
function createHost(quoteFor: (command: Command) => Quote = () => ({ ok: true, cost: 1000 })): ToolHost & { executed: Command[] } {
  const executed: Command[] = [];
  return {
    state: createFixtureState(),
    executed,
    quote: quoteFor,
    execute(command): CommandResult {
      const quote = quoteFor(command);
      if (!quote.ok) return { ok: false, reason: quote.reason ?? 'Nicht möglich' };
      executed.push(command);
      return { ok: true, id: 'neu-9' };
    },
  };
}

describe('Werkzeug Lift', () => {
  it('erzeugt nach zwei Klicks genau ein buildLift mit den richtigen Punkten', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('lift');
    expect(tools.click({ x: 10, z: 200 })).toEqual({ kind: 'progress' });
    expect(host.executed).toHaveLength(0);
    const outcome = tools.click({ x: 20, z: -100 });
    expect(outcome.kind).toBe('built');
    expect(host.executed).toEqual([{ type: 'buildLift', liftType: 'chair4', bottom: { x: 10, z: 200 }, top: { x: 20, z: -100 } }]);
    // Werkzeug bleibt aktiv, Eingabe ist zurückgesetzt
    expect(tools.tool).toBe('lift');
    expect(tools.points).toEqual([]);
  });

  it('baut bei Ablehnung nichts, behält die Talstation und nennt den Grund', () => {
    const host = createHost(() => ({ ok: false, cost: 0, reason: 'Zu steil' }));
    const tools = new ToolController(host);
    tools.setTool('lift');
    tools.click({ x: 0, z: 100 });
    expect(tools.click({ x: 0, z: -300 })).toEqual({ kind: 'rejected', reason: 'Zu steil' });
    expect(host.executed).toHaveLength(0);
    expect(tools.points).toEqual([{ x: 0, z: 100 }]);
  });

  it('zeigt Vorschau mit Kosten bzw. Ablehnungsgrund', () => {
    const tools = new ToolController(createHost());
    tools.setTool('lift');
    expect(tools.preview().status).toBe('neutral');
    tools.click({ x: 0, z: 100 });
    tools.hover({ x: 0, z: -100 });
    const ok = tools.preview();
    expect(ok.status).toBe('valid');
    expect(ok.text).toContain('1.000');
    expect(ok.command).toEqual({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 100 }, top: { x: 0, z: -100 } });

    const bad = new ToolController(createHost(() => ({ ok: false, cost: 0, reason: 'Noch nicht verfügbar' })));
    bad.setTool('lift');
    bad.click({ x: 0, z: 100 });
    bad.hover({ x: 0, z: -100 });
    expect(bad.preview().status).toBe('invalid');
    expect(bad.preview().text).toBe('Noch nicht verfügbar');
  });

  it('Abbrechen erzeugt nichts', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('lift');
    tools.click({ x: 0, z: 100 });
    expect(tools.cancel()).toBe(true);
    expect(tools.cancel()).toBe(false);
    expect(host.executed).toHaveLength(0);
    // Nach dem Abbruch beginnt ein Lift wieder mit der Talstation.
    expect(tools.click({ x: 5, z: 5 })).toEqual({ kind: 'progress' });
  });

  it('übernimmt den gewählten Lifttyp und zeigt ihn in der Vorschau', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('lift');
    tools.setLiftOptions({ type: 'drag', middle: false });
    tools.click({ x: 0, z: 100 });
    tools.hover({ x: 0, z: -100 });
    const preview = tools.preview();
    expect(preview.text).toContain('Schlepplift');
    expect(preview.liftType).toBe('drag');
    tools.click({ x: 0, z: -100 });
    expect(host.executed).toEqual([{ type: 'buildLift', liftType: 'drag', bottom: { x: 0, z: 100 }, top: { x: 0, z: -100 } }]);
  });

  it('Gondel mit Mittelstation: Klickfolge Tal → Mitte → Berg', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('lift');
    tools.setLiftOptions({ type: 'gondola', middle: true });
    expect(tools.click({ x: 0, z: 200 })).toEqual({ kind: 'progress' });
    tools.hover({ x: 0, z: 0 });
    expect(tools.preview().text).toContain('Mittelstation');
    expect(tools.click({ x: 0, z: 0 })).toEqual({ kind: 'progress' });
    // Rücktaste nimmt die Mitte zurück
    tools.undo();
    expect(tools.points).toEqual([{ x: 0, z: 200 }]);
    tools.click({ x: 0, z: 0 });
    expect(tools.click({ x: 0, z: -300 }).kind).toBe('built');
    expect(host.executed).toEqual([
      { type: 'buildLift', liftType: 'gondola', bottom: { x: 0, z: 200 }, middle: { x: 0, z: 0 }, top: { x: 0, z: -300 } },
    ]);
  });

  it('Mittelstation gibt es nur bei der Gondel', () => {
    const tools = new ToolController(createHost());
    tools.setLiftOptions({ type: 'chair4', middle: true });
    expect(tools.liftOptions.middle).toBe(false);
  });

  it('Werkzeugwechsel verwirft angefangene Eingaben', () => {
    const tools = new ToolController(createHost());
    tools.setTool('lift');
    tools.click({ x: 0, z: 100 });
    tools.setTool('piste');
    expect(tools.points).toEqual([]);
  });
});

describe('Lift-Vorschau: Umriss der Anstell-Zone (nur Anzeige)', () => {
  it('ohne Fahrtrichtung kein Umriss, danach ein geschlossenes Rechteck hinter der Talstation', () => {
    const tools = new ToolController(createHost());
    tools.setTool('lift');
    tools.hover({ x: 0, z: 200 });
    expect(tools.preview().zones).toEqual([]);
    tools.click({ x: 0, z: 200 });
    tools.hover({ x: 0, z: -100 });
    const preview = tools.preview();
    expect(preview.zones).toHaveLength(1);
    const outline = preview.zones[0]!;
    expect(outline).toHaveLength(5);
    expect(outline[4]).toEqual(outline[0]);
    // Fahrtrichtung −z: inzwischen liegt die Zone als Reihe quer rechts neben der Halle (x > 0, rund 12 m über Rampe
    // und Podest hinaus); nichts reicht vor die Station (z > 200 − halbe Stationslänge).
    for (const p of outline) expect(p.z).toBeGreaterThan(200 - STATION_SPECS.chair4.length / 2);
    expect(Math.max(...outline.map((p) => p.x))).toBeGreaterThan(STATION_SPECS.chair4.width / 2 + 12);
    // Reine Anzeige: das Kommando bleibt unverändert.
    expect(preview.command).toEqual({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 200 }, top: { x: 0, z: -100 } });
  });

  it('Gondel mit Mittelstation: Umrisse an Tal- und Mittelstation, beide rechts neben der Halle', () => {
    const tools = new ToolController(createHost());
    tools.setTool('lift');
    tools.setLiftOptions({ type: 'gondola', middle: true });
    tools.click({ x: 0, z: 200 });
    tools.hover({ x: 0, z: 0 });
    // Beim Setzen der Mittelstation steht die Richtung der Talstation schon fest.
    expect(tools.preview().zones).toHaveLength(1);
    tools.click({ x: 0, z: 0 });
    tools.hover({ x: 0, z: -300 });
    const zones = tools.preview().zones;
    expect(zones).toHaveLength(2);
    const [bottom, middle] = zones as [Vec2[], Vec2[]];
    // Fahrtrichtung −z: rechts = +x; beide Zonen sind gleich aufgebaut (inzwischen nicht mehr gespiegelt).
    expect(Math.max(...middle.map((p) => p.x))).toBeCloseTo(Math.max(...bottom.map((p) => p.x)), 6);
    for (const p of middle) expect(p.z).toBeGreaterThan(-STATION_SPECS.gondola.length / 2);
  });

  it('andere Werkzeuge haben keine Zonen', () => {
    const tools = new ToolController(createHost());
    tools.setTool('piste');
    tools.click({ x: 0, z: 100 });
    tools.hover({ x: 0, z: -100 });
    expect(tools.preview().zones).toEqual([]);
  });
});

describe('Werkzeug Piste', () => {
  it('erzeugt buildPiste mit den Punkten in Klickreihenfolge', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('piste');
    for (const p of [{ x: 0, z: -100 }, { x: 40, z: 0 }, { x: 10, z: 150 }]) {
      expect(tools.click(p)).toEqual({ kind: 'progress' });
    }
    const outcome = tools.finish();
    expect(outcome.kind).toBe('built');
    expect(host.executed).toEqual([
      { type: 'buildPiste', points: [{ x: 0, z: -100 }, { x: 40, z: 0 }, { x: 10, z: 150 }] },
    ]);
    expect(tools.points).toEqual([]);
  });

  it('Enter baut genau die Trasse der Vorschau (gesetzte Punkte plus Mauszeiger)', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('piste');
    tools.click({ x: 0, z: -100 });
    tools.click({ x: 0, z: 0 });
    tools.hover({ x: 40, z: 150 });
    const shown = tools.preview().command;
    tools.finish();
    expect(host.executed).toEqual([shown]);
    expect(host.executed[0]).toEqual({ type: 'buildPiste', points: [{ x: 0, z: -100 }, { x: 0, z: 0 }, { x: 40, z: 150 }] });
  });

  it('Doppelklick zählt den Mauszeiger auf dem letzten Punkt nicht doppelt', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('piste');
    tools.click({ x: 0, z: -100 });
    tools.click({ x: 0, z: 0 });
    tools.hover({ x: 0.2, z: 0 });
    tools.finish();
    expect(host.executed).toEqual([{ type: 'buildPiste', points: [{ x: 0, z: -100 }, { x: 0, z: 0 }] }]);
  });

  it('braucht mindestens 2 Punkte', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('piste');
    tools.click({ x: 0, z: 0 });
    expect(tools.finish().kind).toBe('rejected');
    expect(host.executed).toHaveLength(0);
  });

  it('Rücktaste entfernt den letzten Punkt, Abbrechen alle', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('piste');
    tools.click({ x: 0, z: -100 });
    tools.click({ x: 0, z: 0 });
    tools.undo();
    expect(tools.points).toEqual([{ x: 0, z: -100 }]);
    tools.click({ x: 0, z: 50 });
    expect(tools.cancel()).toBe(true);
    expect(tools.finish().kind).toBe('rejected');
    expect(host.executed).toHaveLength(0);
  });

  it('Vorschau enthält gesetzte Punkte plus Mauspunkt', () => {
    const tools = new ToolController(createHost());
    tools.setTool('piste');
    // abseits der Stationen (Verbindungsradius 80 m): nichts rastet ein
    tools.click({ x: -200, z: -100 });
    tools.hover({ x: -200, z: 100 });
    const preview = tools.preview();
    expect(preview.path).toEqual([{ x: -200, z: -100 }, { x: -200, z: 100 }]);
    expect(preview.command).toEqual({ type: 'buildPiste', points: preview.path });
  });
});

describe('Werkzeug Fahren', () => {
  const terrain = {
    heightAt: (_x: number, z: number) => 200 - 0.3 * z,
    contains: (x: number) => Math.abs(x) <= 3000,
    zoneAt: (x: number) => (x > 2000 ? 'highAlpine' : 'meadow'),
  };

  it('Klick ins Gelände liefert den Startpunkt, ohne Kommando', () => {
    const host = createHost();
    const tools = new ToolController({ ...host, terrain: terrain as never });
    tools.setTool('drive');
    expect(tools.click({ x: 120, z: 340 })).toEqual({ kind: 'drive', x: 120, z: 340 });
    expect(host.executed).toEqual([]);
  });

  it('Fels und außerhalb der Karte werden abgelehnt', () => {
    const tools = new ToolController({ ...createHost(), terrain: terrain as never });
    tools.setTool('drive');
    expect(tools.click({ x: 2500, z: 0 })).toMatchObject({ kind: 'rejected' });
    expect(tools.click({ x: 3500, z: 0 })).toMatchObject({ kind: 'rejected' });
  });
});

describe('Werkzeug Abreißen', () => {
  it('findet im Fixture den Lift und die Piste unter der Maus', () => {
    const state = createFixtureState();
    expect(findDemolishTarget(state, { x: 5, z: 50 })?.id).toBe('lift-1');
    expect(findDemolishTarget(state, { x: 60, z: 0 })?.id).toBe('piste-2');
    expect(findDemolishTarget(state, { x: -300, z: 0 })).toBeNull();
    // 25 m neben der Lift-Linie: noch innerhalb der 30 m; 35 m: nicht mehr
    expect(findDemolishTarget(state, { x: -25, z: 100 })?.id).toBe('lift-1');
    expect(findDemolishTarget(state, { x: -35, z: 100 })).toBeNull();
  });

  it('wählt bei zwei Kandidaten den näheren', () => {
    const state = createFixtureState();
    // Lift bei x = 0, Piste um x = 30–60: Punkt x = 20, z = -100 liegt näher an der Piste
    expect(findDemolishTarget(state, { x: 20, z: -140 })?.id).toBe('piste-2');
    expect(findDemolishTarget(state, { x: 4, z: -140 })?.id).toBe('lift-1');
  });

  it('klick führt demolish aus und meldet die Erstattung', () => {
    const host = createHost((command) => (command.type === 'demolish' ? { ok: true, cost: -500 } : { ok: true, cost: 0 }));
    const tools = new ToolController(host);
    tools.setTool('demolish');
    tools.hover({ x: 3, z: 50 });
    const preview = tools.preview();
    expect(preview.target?.id).toBe('lift-1');
    expect(preview.text).toContain('Sessellift 1');
    expect(preview.text).toContain('500');
    const outcome = tools.click({ x: 3, z: 50 });
    expect(outcome.kind).toBe('demolished');
    if (outcome.kind === 'demolished') expect(outcome.refund).toBe(500);
    expect(host.executed).toEqual([{ type: 'demolish', targetId: 'lift-1' }]);
  });

  it('Pick-Radius folgt dem Zoom: nah trifft nur dicht an der Anlage, weit weg großzügiger', () => {
    const host = createHost();
    // Lift 1 steht bei x = 0 (Linie z-parallel); Abstand 15 m zur Linie.
    const point = { x: 15, z: 50 };
    const near = new ToolController({ ...host, state: host.state, metersPerPixelAt: () => 0.2 });
    near.setTool('demolish');
    expect(near.click(point).kind).toBe('rejected');
    const far = new ToolController({ ...host, state: host.state, metersPerPixelAt: () => 2 });
    far.setTool('demolish');
    far.hover(point);
    expect(far.preview().target?.id).toBe('lift-1');
    expect(far.click(point).kind).toBe('demolished');
  });

  it('Greif-Radius der Pistenpunkte ist ein Parameter, Standard ist EDIT_GRAB_RADIUS', () => {
    const points = [{ x: 0, z: 0 }];
    const probe = { x: EDIT_GRAB_RADIUS - 1, z: 0 };
    expect(nearestEditPoint(points, probe)).toBe(0);
    expect(nearestEditPoint(points, probe, 5)).toBeNull();
    expect(nearestEditPoint(points, { x: 4, z: 0 }, 5)).toBe(0);
  });

  it('klick ins Leere reißt nichts ab', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('demolish');
    expect(tools.click({ x: -400, z: 0 }).kind).toBe('rejected');
    expect(host.executed).toHaveLength(0);
  });
});

describe('Pisten-Werkzeug: Breite, Vorschau je Abschnitt', () => {
  it('Standardbreite bleibt im Kommando weg, eine andere Breite steht drin', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('piste');
    tools.click({ x: 0, z: -100 });
    tools.click({ x: 0, z: 100 });
    tools.setPisteOptions({ width: 45 });
    tools.finish();
    tools.click({ x: 0, z: 300 });
    tools.click({ x: 50, z: 300 });
    tools.setPisteOptions({ width: 30 });
    tools.finish();
    expect(host.executed).toEqual([
      { type: 'buildPiste', points: [{ x: 0, z: -100 }, { x: 0, z: 100 }], width: 45 },
      { type: 'buildPiste', points: [{ x: 0, z: 300 }, { x: 50, z: 300 }] },
    ]);
  });

  it('die Vorschau gibt die Prüfung je Abschnitt und eine Zusammenfassung weiter', () => {
    const segments = [{ from: { x: 0, z: 0 }, to: { x: 0, z: 100 }, ok: true, slope: 0.3, difficulty: 'red' as const }];
    const host = createHost(() => ({ ok: true, cost: 12000, difficulty: 'red', length: 640, segments }));
    const tools = new ToolController(host);
    tools.setTool('piste');
    tools.setPisteOptions({ width: 45 });
    tools.click({ x: 0, z: 0 });
    tools.hover({ x: 0, z: 100 });
    const preview = tools.preview();
    expect(preview.segments).toBe(segments);
    expect(preview.status).toBe('valid');
    expect(preview.text).toContain('45 m');
    expect(preview.text).toContain('rot');
    expect(preview.text).toContain('640 m');
  });
});

describe('Werkzeug Piste bearbeiten', () => {
  it('wählt eine Piste, verschiebt einen Punkt und schickt editPiste', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('edit');
    expect(tools.click({ x: 500, z: 0 }).kind).toBe('rejected');
    // Piste 2 verläuft (30,-150) → (60,0) → (30,240)
    expect(tools.click({ x: 60, z: 0 }).kind).toBe('progress');
    expect(tools.editing).toBe('piste-2');
    tools.setPisteOptions({ width: 45 });
    expect(tools.click({ x: 60, z: 5 }).kind).toBe('progress'); // greift den mittleren Punkt
    tools.click({ x: 120, z: 0 }); // setzt ihn um
    const outcome = tools.finish();
    expect(outcome.kind).toBe('built');
    expect(host.executed).toEqual([
      {
        type: 'editPiste',
        pisteId: 'piste-2',
        points: [{ x: 30, z: -150 }, { x: 120, z: 0 }, { x: 30, z: 240 }],
        width: 45,
      },
    ]);
    expect(tools.editing).toBeNull();
  });

  it('hängt bei einem Klick abseits der Punkte einen neuen Punkt an; Rücktaste nimmt ihn zurück', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('edit');
    tools.click({ x: 60, z: 0 });
    tools.click({ x: 300, z: 300 });
    const preview = tools.preview();
    expect(preview.command).toMatchObject({ type: 'editPiste', points: expect.arrayContaining([{ x: 300, z: 300 }]) });
    tools.undo();
    const again = tools.preview();
    expect(again.command).toMatchObject({ type: 'editPiste' });
    expect(again.command?.type === 'editPiste' ? again.command.points : []).toHaveLength(3);
  });

  it('Esc verwirft die Auswahl', () => {
    const tools = new ToolController(createHost());
    tools.setTool('edit');
    tools.click({ x: 60, z: 0 });
    expect(tools.cancel()).toBe(true);
    expect(tools.editing).toBeNull();
  });
});

describe('Werkzeuge Hütte und Info', () => {
  it('Hütte: ein Klick erzeugt buildHut an dieser Stelle', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('hut');
    const outcome = tools.click({ x: 100, z: 0 });
    expect(outcome.kind).toBe('built');
    expect(host.executed).toEqual([{ type: 'buildHut', position: { x: 100, z: 0 }, rotation: 0, hutType: 'lodge' }]);
  });

  it('Hütte: die Drehung geht in Vorschau und Befehl ein und bleibt erhalten', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('hut');
    tools.hover({ x: 100, z: 0 });
    tools.rotateBuilding(Math.PI / 2);
    expect(tools.preview().rotation).toBeCloseTo(Math.PI / 2, 9);
    tools.click({ x: 100, z: 0 });
    expect(host.executed[0]).toMatchObject({ type: 'buildHut', rotation: expect.closeTo(Math.PI / 2, 9) });
    tools.rotateBuilding(Math.PI * 1.5);
    expect(Math.abs(tools.preview().rotation)).toBeLessThan(1e-9);
  });

  it('Info: Klick wählt Lift, Piste oder Hütte, sonst nichts', () => {
    const host = createHost();
    host.state.huts = [{ id: 'hut-7', type: 'lodge', level: 1, position: { x: 150, z: 100 }, builtAt: 0 }];
    const tools = new ToolController(host);
    tools.setTool('info');
    const lift = tools.click({ x: 2, z: 100 });
    expect(lift.kind === 'selected' && lift.target?.id).toBe('lift-1');
    const hut = tools.click({ x: 152, z: 100 });
    expect(hut.kind === 'selected' && hut.target?.kind).toBe('hut');
    const nothing = tools.click({ x: -400, z: 100 });
    expect(nothing).toEqual({ kind: 'selected', target: null });
    expect(host.executed).toHaveLength(0);
  });

  it('Info-Vorschau: „Klick: Info-Fenster“ nur über einer Anlage, nicht über leerem Gelände', () => {
    const host = createHost();
    host.state.huts = [{ id: 'hut-7', type: 'lodge', level: 1, position: { x: 150, z: 100 }, builtAt: 0 }];
    const tools = new ToolController(host);
    tools.setTool('info');
    tools.hover({ x: 152, z: 100 });
    expect(tools.preview()).toMatchObject({ text: 'Berghütte 7', hint: 'Klick: Info-Fenster' });
    tools.hover({ x: -1500, z: 100 });
    // Leeres Gelände: kein Label (der Bedienhinweis steht im Werkzeug-Hinweis über der Leiste).
    expect(tools.preview().text).toBe('');
  });

  it('Bau-Vorschau: zweite Zeile nur bei gültigem Bau (nächster Schritt), bei Ablehnung steht der Grund oben', () => {
    const bad = new ToolController(createHost(() => ({ ok: false, cost: 0, reason: 'Zu steil' })));
    bad.setTool('hut');
    bad.hover({ x: 100, z: 0 });
    expect(bad.preview()).toMatchObject({ text: 'Zu steil', hint: null });
    const good = new ToolController(createHost());
    good.setTool('hut');
    good.hover({ x: 100, z: 0 });
    expect(good.preview().hint).toBe('Klick baut');
  });

  it('Abreißen trifft auch Hütten', () => {
    const host = createHost();
    host.state.huts = [{ id: 'hut-7', type: 'lodge', level: 1, position: { x: 150, z: 100 }, builtAt: 0 }];
    expect(findDemolishTarget(host.state, { x: 150, z: 100 })?.id).toBe('hut-7');
  });
});

describe('Verbindungs-Vorschau (grün verbunden, rot knapp zu weit)', () => {
  it('Pistenanfang 75 m neben der Bergstation: rastet schon vor dem zweiten Punkt ein, grüne Verbindung', () => {
    const tools = new ToolController(createHost());
    tools.setTool('piste');
    // lift-1: Berg (0, -150); der Mausstrahl trifft das Gelände neben der Station
    tools.hover({ x: 75, z: -150 });
    const preview = tools.preview();
    expect(preview.path).toEqual([{ x: 0, z: -150 }]);
    expect(preview.connections).toEqual([
      expect.objectContaining({ kind: 'exit', fromId: 'lift-1', toId: PREVIEW_ID, connected: true }),
    ]);
    expect(connectionNote(preview.connections)).toBeNull();
    expect(preview.text).toBe('Pistenanfang setzen (oben)');
  });

  it('Pistenanfang 100 m neben der Bergstation: rote Linie und Hinweis, ab 120 m keine Linie', () => {
    const tools = new ToolController(createHost());
    tools.setTool('piste');
    tools.hover({ x: -100, z: -150 });
    const near = tools.preview();
    expect(near.path).toEqual([{ x: -100, z: -150 }]);
    expect(near.connections).toEqual([expect.objectContaining({ kind: 'exit', fromId: 'lift-1', connected: false, distance: 100 })]);
    expect(near.text).toBe(`Pistenanfang setzen (oben) · Anschluss zu weit: 100 m (max. ${CONNECTION_RADIUS} m)`);
    tools.hover({ x: -121, z: -150 });
    expect(tools.preview().connections).toEqual([]);
  });

  it('Piste mit Ende nahe der Talstation: Anfang und Ende rasten ein, beide Verbindungen grün', () => {
    const tools = new ToolController(createHost());
    tools.setTool('piste');
    tools.click({ x: 70, z: -150 });
    tools.hover({ x: -20, z: 200 });
    const preview = tools.preview();
    // Anfang und Ende liegen STATION_GAP vor den Stationen (0, -150) und (0, 250), nicht auf ihnen.
    expect(preview.path).toHaveLength(2);
    expect(Math.hypot(preview.path[0]!.x - 0, preview.path[0]!.z + 150)).toBeCloseTo(STATION_GAP, 5);
    expect(Math.hypot(preview.path[1]!.x - 0, preview.path[1]!.z - 250)).toBeCloseTo(STATION_GAP, 5);
    expect(preview.connections.map((l) => [l.kind, l.connected])).toEqual([
      ['exit', true],
      ['entry', true],
    ]);
  });

  it('Lift: neue Bergstation nahe an einem Pistenanfang zeigt die Verbindung grün', () => {
    const tools = new ToolController(createHost());
    tools.setTool('lift');
    tools.click({ x: -200, z: 250 });
    // „Rot 1“ beginnt bei (30, -150), 50 m von der geplanten Bergstation
    tools.hover({ x: -20, z: -150 });
    const preview = tools.preview();
    expect(preview.connections).toContainEqual(expect.objectContaining({ kind: 'exit', fromId: PREVIEW_ID, toId: 'piste-2', connected: true }));
  });

  it('Piste ändern: verschobener Anfang 110 m neben der Bergstation wird rot', () => {
    const tools = new ToolController(createHost());
    tools.setTool('edit');
    tools.click({ x: 45, z: -75 });
    expect(tools.editing).toBe('piste-2');
    tools.click({ x: 30, z: -150 });
    tools.hover({ x: 110, z: -150 });
    const preview = tools.preview();
    expect(preview.connections).toContainEqual(expect.objectContaining({ kind: 'exit', fromId: 'lift-1', toId: 'piste-2', connected: false }));
    expect(preview.text).toContain('Anschluss zu weit: 110 m');
  });

  it('Abreißen wählt nie den Parkplatz', () => {
    const host = createHost();
    host.state.parking = { position: { x: 0, z: 400 }, capacity: 100 };
    const tools = new ToolController(host);
    tools.setTool('demolish');
    expect(tools.click({ x: 0, z: -100 }).kind).toBe('demolished');
    expect(host.executed.at(-1)).toEqual({ type: 'demolish', targetId: 'lift-1' });
    // Parkplatz lässt sich nicht abreißen (nur ausbauen): das Werkzeug wählt ihn nicht aus.
    expect(tools.click({ x: 0, z: 400 }).kind).toBe('rejected');
    expect(host.executed).toHaveLength(1);
  });
});

describe('Hütten-Werkzeug: Hinweise', () => {
  it('Hütte: Vorschau enthält die erlaubte Reichweite am Boden', () => {
    const tools = new ToolController(createHost());
    tools.setTool('hut');
    expect(tools.preview().reach).toEqual([]);
    tools.hover({ x: 100, z: 0 });
    expect(tools.preview().reach.length).toBeGreaterThan(0);
  });
});

describe('Werkzeug Piste: Freihand', () => {
  /** Quote wie in den Regeln: unter 30 m waagerechter Länge abgelehnt. */
  const quoteByLength = (command: Command): Quote => {
    if (command.type !== 'buildPiste') return { ok: true, cost: 0 };
    let length = 0;
    for (let i = 1; i < command.points.length; i++) {
      length += Math.hypot(command.points[i]!.x - command.points[i - 1]!.x, command.points[i]!.z - command.points[i - 1]!.z);
    }
    return length < 30 ? { ok: false, cost: 0, reason: 'Piste zu kurz (mind. 30 m)' } : { ok: true, cost: 1000, length };
  };
  const freehandTools = (host = createHost(quoteByLength)): { host: ReturnType<typeof createHost>; tools: ToolController } => {
    const tools = new ToolController(host);
    tools.setTool('piste');
    tools.setPisteOptions({ drawMode: 'freehand' });
    return { host, tools };
  };
  /** Mausspur von oben (z = -200) nach unten, jede 4 m, leicht verrauscht. */
  const drag = (tools: ToolController, from: { x: number; z: number }, to: { x: number; z: number }, step = 4): void => {
    const n = Math.round(Math.hypot(to.x - from.x, to.z - from.z) / step);
    tools.strokeStart(from);
    for (let i = 1; i <= n; i++) {
      tools.strokeMove({ x: from.x + ((to.x - from.x) * i) / n + (i % 2) * 2, z: from.z + ((to.z - from.z) * i) / n });
    }
  };

  it('Standard ist Klicken; Umschalten ändert den Modus, Breite bleibt', () => {
    const tools = new ToolController(createHost());
    expect(tools.pisteOptions.drawMode).toBe('click');
    tools.setPisteOptions({ drawMode: 'freehand' });
    expect(tools.pisteOptions).toEqual({ width: 30, drawMode: 'freehand', snap: true });
    tools.setPisteOptions({ width: 45 });
    expect(tools.pisteOptions).toEqual({ width: 45, drawMode: 'freehand', snap: true });
  });

  it('Ziehen und Loslassen baut genau eine Piste mit vereinfachter Linie (Anfang und Ende erhalten)', () => {
    const { host, tools } = freehandTools();
    drag(tools, { x: 0, z: -200 }, { x: 40, z: 200 });
    const outcome = tools.strokeEnd({ x: 40, z: 200 });
    expect(outcome.kind).toBe('built');
    expect(host.executed).toHaveLength(1);
    const command = host.executed[0];
    expect(command?.type).toBe('buildPiste');
    if (command?.type !== 'buildPiste') return;
    expect(command.points.length).toBeLessThanOrEqual(3);
    expect(command.points[0]).toEqual({ x: 0, z: -200 });
    expect(command.points[command.points.length - 1]).toEqual({ x: 40, z: 200 });
    expect(tools.strokePoints).toEqual([]);
  });

  it('nimmt nur Punkte mit mindestens 6 m Abstand auf', () => {
    const { tools } = freehandTools();
    tools.strokeStart({ x: 0, z: 0 });
    tools.strokeMove({ x: 0, z: 3 });
    tools.strokeMove({ x: 0, z: 5.9 });
    tools.strokeMove({ x: 0, z: 100 });
    // Anfang plus ein Zwischenpunkt, nicht mehr: vereinfacht zu Anfang und Ende
    expect(tools.strokePoints).toEqual([{ x: 0, z: 0 }, { x: 0, z: 100 }]);
  });

  it('Vorschau läuft live aus der vereinfachten Spur mit Kosten', () => {
    const { tools } = freehandTools();
    drag(tools, { x: 0, z: -200 }, { x: 0, z: 100 });
    tools.hover({ x: 0, z: 100 });
    const preview = tools.preview();
    expect(preview.status).toBe('valid');
    // Die Vorschau-Linie enthält die vereinfachte Spur (Anfang/Ende der Spur im Kommando), eingerastete Punkte erlaubt.
    expect(preview.path.length).toBeGreaterThanOrEqual(2);
    expect(preview.command).toEqual({ type: 'buildPiste', points: [{ x: 0, z: -200 }, { x: 0, z: 100 }] });
    expect(preview.text).toContain('1.000');
  });

  it('zu kurzer Strich: keine Piste, Meldung, Spur verworfen, kein Absturz', () => {
    const { host, tools } = freehandTools();
    drag(tools, { x: 0, z: 0 }, { x: 0, z: 20 });
    const outcome = tools.strokeEnd({ x: 0, z: 20 });
    expect(outcome).toEqual({ kind: 'rejected', reason: 'Piste zu kurz (mind. 30 m)' });
    expect(host.executed).toHaveLength(0);
    expect(tools.strokePoints).toEqual([]);
    expect(tools.cancel()).toBe(false);
  });

  it('bloßer Druck ohne Bewegung wird abgelehnt', () => {
    const { host, tools } = freehandTools();
    tools.strokeStart({ x: 10, z: 10 });
    expect(tools.strokeEnd({ x: 10, z: 10 }).kind).toBe('rejected');
    expect(host.executed).toHaveLength(0);
  });

  it('Ablehnung durch die Regeln verwirft die Spur und nennt den Grund', () => {
    const { host, tools } = freehandTools(createHost(() => ({ ok: false, cost: 0, reason: 'Zu steil' })));
    drag(tools, { x: 0, z: -200 }, { x: 0, z: 200 });
    expect(tools.strokeEnd({ x: 0, z: 200 })).toEqual({ kind: 'rejected', reason: 'Zu steil' });
    expect(host.executed).toHaveLength(0);
    expect(tools.strokePoints).toEqual([]);
  });

  it('Escape (cancel) bricht den Strich ab; späteres Loslassen baut nichts', () => {
    const { host, tools } = freehandTools();
    drag(tools, { x: 0, z: -200 }, { x: 0, z: 100 });
    expect(tools.cancel()).toBe(true);
    tools.strokeMove({ x: 0, z: 150 });
    expect(tools.strokeEnd({ x: 0, z: 200 })).toEqual({ kind: 'none' });
    expect(host.executed).toHaveLength(0);
  });

  it('Werkzeug- oder Moduswechsel verwirft den Strich', () => {
    const { tools } = freehandTools();
    drag(tools, { x: 0, z: -200 }, { x: 0, z: 100 });
    tools.setPisteOptions({ drawMode: 'click' });
    expect(tools.strokePoints).toEqual([]);
    tools.setPisteOptions({ drawMode: 'freehand' });
    drag(tools, { x: 0, z: -200 }, { x: 0, z: 100 });
    tools.setTool('hut');
    expect(tools.strokePoints).toEqual([]);
  });

  it('im Klick-Modus startet kein Strich; Klicken funktioniert unverändert', () => {
    const host = createHost();
    const tools = new ToolController(host);
    tools.setTool('piste');
    tools.strokeStart({ x: 0, z: -100 });
    tools.strokeMove({ x: 0, z: 0 });
    expect(tools.strokeEnd({ x: 0, z: 100 })).toEqual({ kind: 'none' });
    tools.click({ x: 0, z: -100 });
    tools.click({ x: 40, z: 0 });
    expect(tools.finish().kind).toBe('built');
    expect(host.executed).toEqual([{ type: 'buildPiste', points: [{ x: 0, z: -100 }, { x: 40, z: 0 }] }]);
  });

  it('begrenzt die Punktzahl auf 40', () => {
    const { host, tools } = freehandTools();
    tools.strokeStart({ x: 0, z: 0 });
    for (let i = 1; i <= 120; i++) tools.strokeMove({ x: i % 2 === 0 ? 0 : 30, z: i * 8 });
    expect(tools.strokePoints.length).toBeLessThanOrEqual(40);
    expect(tools.strokeEnd({ x: 0, z: 960 }).kind).toBe('built');
    const command = host.executed[0];
    expect(command?.type === 'buildPiste' && command.points.length <= 40).toBe(true);
  });
});

describe('Werkzeug Gelände', () => {
  const quoteTerraform = (command: Command): Quote =>
    command.type === 'terraform'
      ? command.radius > 60
        ? { ok: false, cost: 0, reason: 'Pinselradius zu groß für den Test' }
        : { ok: true, cost: 12_000, volume: 3000 }
      : { ok: true, cost: 0 };

  const setup = (): { host: ReturnType<typeof createHost>; tools: ToolController } => {
    const host = createHost(quoteTerraform);
    const tools = new ToolController(host);
    tools.setTool('terraform');
    return { host, tools };
  };

  it('Strich mit der Maus sendet ein einziges terraform-Kommando mit Modus, Radius und vereinfachter Spur', () => {
    const { host, tools } = setup();
    tools.setTerraformOptions({ mode: 'raise', radius: 30, startHeight: true });
    tools.strokeStart({ x: 0, z: 0 });
    for (let i = 1; i <= 20; i++) tools.strokeMove({ x: i * 7, z: 0 });
    expect(host.executed).toHaveLength(0);
    const outcome = tools.strokeEnd({ x: 140, z: 0 });
    expect(outcome.kind).toBe('built');
    expect(host.executed).toHaveLength(1);
    const command = host.executed[0]!;
    expect(command.type).toBe('terraform');
    if (command.type !== 'terraform') return;
    expect(command.mode).toBe('raise');
    expect(command.radius).toBe(30);
    // gerade Spur wird auf Anfang und Ende vereinfacht
    expect(command.points).toEqual([{ x: 0, z: 0 }, { x: 140, z: 0 }]);
    expect(tools.tool).toBe('terraform');
  });

  it('ein einzelner Klick (Taste runter und hoch) ist ein Strich mit einem Punkt', () => {
    const { host, tools } = setup();
    tools.strokeStart({ x: 50, z: 60 });
    expect(tools.strokeEnd({ x: 50, z: 60 }).kind).toBe('built');
    const command = host.executed[0];
    expect(command?.type === 'terraform' ? command.points : null).toEqual([{ x: 50, z: 60 }]);
  });

  it('Einebnen ohne „Zielhöhe = Anfangspunkt“ nimmt die Höhe am Strichende (mit Gelände)', () => {
    const host = createHost(quoteTerraform);
    const terrain = { heightAt: (x: number) => 100 + x };
    const tools = new ToolController({ ...host, terrain: terrain as never });
    tools.setTool('terraform');
    tools.setTerraformOptions({ mode: 'level', radius: 40, startHeight: false });
    tools.strokeStart({ x: 0, z: 0 });
    tools.strokeMove({ x: 20, z: 0 });
    tools.strokeEnd({ x: 40, z: 0 });
    const command = host.executed[0];
    expect(command?.type === 'terraform' ? command.targetHeight : null).toBe(140);
    // Standard: kein targetHeight (Anfang gilt)
    tools.setTerraformOptions({ mode: 'level', radius: 40, startHeight: true });
    tools.strokeStart({ x: 0, z: 0 });
    tools.strokeEnd({ x: 40, z: 0 });
    const second = host.executed[1];
    expect(second && second.type === 'terraform' && second.targetHeight === undefined).toBe(true);
  });

  it('Vorschau: ohne Strich Kreis am Mauszeiger, mit Strich Kosten; bei Ablehnung der Grund', () => {
    const { tools } = setup();
    tools.hover({ x: 10, z: 10 });
    const idle = tools.preview();
    expect(idle.tool).toBe('terraform');
    expect(idle.quote).toBeNull();
    expect(idle.reach).toHaveLength(1);
    expect(idle.reach[0]!.length).toBeGreaterThan(8);
    tools.strokeStart({ x: 0, z: 0 });
    tools.strokeMove({ x: 20, z: 0 });
    tools.hover({ x: 40, z: 0 });
    const live = tools.preview();
    expect(live.status).toBe('valid');
    expect(live.text).toContain('12.000');
    expect(live.reach).toHaveLength(2);
    tools.setTerraformOptions({ mode: 'level', radius: 70, startHeight: true });
    tools.hover({ x: 45, z: 0 });
    const bad = tools.preview();
    expect(bad.status).toBe('invalid');
    expect(bad.text).toBe('Pinselradius zu groß für den Test');
  });

  it('Escape (cancel) verwirft den Strich, danach geht ein Strich ohne Wirkung', () => {
    const { host, tools } = setup();
    tools.strokeStart({ x: 0, z: 0 });
    tools.strokeMove({ x: 30, z: 0 });
    expect(tools.cancel()).toBe(true);
    expect(tools.strokeEnd({ x: 60, z: 0 }).kind).toBe('none');
    expect(host.executed).toHaveLength(0);
    expect(tools.cancel()).toBe(false);
  });

  it('ein abgelehnter Strich meldet den Grund und baut nichts', () => {
    const { host, tools } = setup();
    tools.setTerraformOptions({ mode: 'level', radius: 70, startHeight: true });
    tools.strokeStart({ x: 0, z: 0 });
    expect(tools.strokeEnd({ x: 80, z: 0 })).toEqual({ kind: 'rejected', reason: 'Pinselradius zu groß für den Test' });
    expect(host.executed).toHaveLength(0);
  });
});
