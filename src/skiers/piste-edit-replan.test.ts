// Wird eine Piste bearbeitet, während Gäste darauf fahren, behalten sie ihre Stelle (kein
// Sprung) und fahren mit einer Restdauer weiter, die zur neuen Länge passt.
import { describe, expect, it } from 'vitest';
import { OPEN_SECONDS } from '../core/day';
import type { Command } from '../core/commands';
import type { Guest } from '../core/state';
import { buildTestResort } from '../testing/test-resort';
import { buildNetwork } from './network';
import { guestPosition } from './sim';
import { runUntil } from '../testing/helpers';

const T0 = OPEN_SECONDS + 2 * 3600 + 7;

describe('Piste bearbeiten während einer Abfahrt', () => {
  it('verlängerte Piste: Abfahrende springen nicht und fahren die neue Länge zu Ende', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxHuts: 2 });
    runUntil(game, T0);
    const now = game.state.time;

    // Piste mit den meisten Abfahrenden (nur einzelne Pisten, keine Ketten).
    const count = new Map<string, number>();
    for (const guest of game.state.guests) {
      if (guest.activity.kind === 'skiing') count.set(guest.activity.pisteId, (count.get(guest.activity.pisteId) ?? 0) + 1);
    }
    const piste = game.state.pistes.slice().sort((p, q) => (count.get(q.id) ?? 0) - (count.get(p.id) ?? 0))[0];
    if (!piste) throw new Error('keine Piste');
    const before = buildNetwork(game.state, game.terrain);
    const oldInfo = before.pisteById.get(piste.id);
    if (!oldInfo) throw new Error('Piste nicht im Netz');

    // Vorher: Stelle und Restdauer jedes Abfahrenden auf dieser Piste (Stand vor dem Kommando).
    const riders = game.state.guests.filter((g) => g.activity.kind === 'skiing' && g.activity.pisteId === piste.id);
    expect(riders.length).toBeGreaterThan(3);
    const was = new Map<Guest, { x: number; z: number; along: number; rest: number }>();
    for (const guest of riders) {
      const a = guest.activity;
      if (a.kind !== 'skiing' || a.since === undefined || a.until === undefined) continue;
      const p = guestPosition(game.terrain, before, guest, now);
      const progress = a.progress + ((1 - a.progress) * (now - a.since)) / (a.until - a.since);
      was.set(guest, { x: p.x, z: p.z, along: progress * oldInfo.length, rest: a.until - now });
    }

    // Piste am Ende verlängern; die Strecke muss im Netz bleiben (sonst entscheiden die Gäste neu, anderer Fall).
    const last = piste.points[piste.points.length - 1];
    if (!last) throw new Error('Piste ohne Punkte');
    let command: Command | null = null;
    for (const dz of [40, 60, 80, 30, 120]) {
      const candidate: Command = { type: 'editPiste', pisteId: piste.id, points: [...piste.points.map((p) => ({ ...p })), { x: last.x, z: last.z + dz }], snap: false };
      if (!game.quote(candidate).ok) continue;
      command = candidate;
      break;
    }
    if (!command) throw new Error('keine gültige Verlängerung gefunden');
    expect(game.execute(command).ok).toBe(true);
    const after = buildNetwork(game.state, game.terrain);
    const newInfo = after.pisteById.get(piste.id);
    if (!newInfo) throw new Error('verlängerte Piste fällt aus dem Netz');
    expect(newInfo.length).toBeGreaterThan(oldInfo.length + 20);

    let checked = 0;
    for (const [guest, old] of was) {
      const a = guest.activity;
      if (a.kind !== 'skiing' || a.pisteId !== piste.id || a.since === undefined || a.until === undefined) continue;
      checked++;
      const p = guestPosition(game.terrain, after, guest, now);
      // Kein Sprung: gleiche Stelle (der obere Teil der Piste ist unverändert).
      expect(Math.hypot(p.x - old.x, p.z - old.z)).toBeLessThan(0.5);
      expect(a.progress * newInfo.length).toBeCloseTo(old.along, 3);
      // Neu geplant ab jetzt: die Restdauer wächst mit der zusätzlichen Strecke.
      expect(a.since).toBe(now);
      expect(a.until - now).toBeGreaterThan(old.rest);
    }
    expect(checked).toBeGreaterThan(3);
  }, 60_000);

  it('Einkehrende setzen die Abfahrt an derselben Stelle der verlängerten Piste fort', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxHuts: 3 });
    // Bis genug Gäste mit unterbrochener Abfahrt in Hütten sitzen.
    let eaters: Guest[] = [];
    for (let t = T0; t < T0 + 4 * 3600 && eaters.length === 0; t += 600) {
      runUntil(game, t);
      eaters = game.state.guests.filter((g) => g.activity.kind === 'eating' && g.activity.resume !== null && !g.activity.resume.pisteId.includes('>') && g.activity.resume.progress > 0);
    }
    const first = eaters[0]?.activity;
    if (!first || first.kind !== 'eating' || !first.resume) throw new Error('kein Einkehrender mit unterbrochener Abfahrt');
    const pisteId = first.resume.pisteId;
    const piste = game.state.pistes.find((p) => p.id === pisteId);
    if (!piste) throw new Error('Piste fehlt');
    const oldLength = buildNetwork(game.state, game.terrain).pisteById.get(pisteId)?.length ?? 0;
    const along = new Map<Guest, number>();
    for (const guest of eaters) {
      const a = guest.activity;
      if (a.kind === 'eating' && a.resume?.pisteId === pisteId) along.set(guest, a.resume.progress * oldLength);
    }

    const last = piste.points[piste.points.length - 1];
    if (!last) throw new Error('Piste ohne Punkte');
    let command: Command | null = null;
    for (const dz of [40, 60, 80, 30, 120]) {
      const candidate: Command = { type: 'editPiste', pisteId, points: [...piste.points.map((p) => ({ ...p })), { x: last.x, z: last.z + dz }], snap: false };
      if (game.quote(candidate).ok) {
        command = candidate;
        break;
      }
    }
    if (!command) throw new Error('keine gültige Verlängerung gefunden');
    expect(game.execute(command).ok).toBe(true);
    const newLength = buildNetwork(game.state, game.terrain).pisteById.get(pisteId)?.length;
    if (newLength === undefined) throw new Error('verlängerte Piste fällt aus dem Netz');
    expect(newLength).toBeGreaterThan(oldLength + 20);

    for (const [guest, was] of along) {
      const a = guest.activity;
      if (a.kind !== 'eating' || !a.resume) continue;
      expect(a.resume.progress * newLength).toBeCloseTo(was, 3);
    }
  }, 60_000);
});
