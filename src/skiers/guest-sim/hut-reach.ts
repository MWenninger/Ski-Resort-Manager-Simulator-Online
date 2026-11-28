// Hütten in Reichweite der Abfahrt: Hunger, Hütten-Fenster je Strecke, nächste Prüfzeit, nächste freie Hütte; aus sim.ts herausgelöst.
import type { SimContext } from '../../core/game';
import type { Guest, Hut } from '../../core/state';
import { distance } from '../../core/geometry';
import { HUT_REACH, hutIsFull } from '../../core/huts';
import type { PisteInfo } from '../network';
import type { SimData, Skiing } from './data';
import { surelyFartherThan } from './net-lookup';
import { alongPolyline } from './paths';
import { guestTraits } from './traits';
import { HUNGRY_AFTER, HUT_WINDOW_SPACING, LANE_HALF_WIDTH_SHARE } from './tuning';

/**
 * Hungrig (nach HUNGRY_AFTER im Gebiet), noch nicht eingekehrt; nur ein Teil der Gäste (feste Eigenschaft aus der Id).
 * Keine Prüfung der Uhrzeit: Gäste kehren auch nach Betriebsschluss (16:30) noch ein und zahlen (offen).
 */
export function wantsHut(ctx: SimContext, guest: Guest): boolean {
  const { state } = ctx;
  if (guest.ate || state.huts.length === 0) return false;
  if (state.time - guest.arrivedAt < HUNGRY_AFTER) return false;
  return guestTraits(guest).eatsAtHut;
}

/** Abschnitte (Meter ab Anfang der Strecke), in denen die Strecke in der Nähe einer Hütte verläuft; je Strecke und Hütten-Lage gemerkt. */
export const hutWindowCache = new WeakMap<PisteInfo, { key: string; windows: readonly (readonly [number, number])[] }>();

export function hutKeyOf(ctx: SimContext, data: SimData): string {
  if (data.hutKey === null) data.hutKey = ctx.state.huts.map((h) => `${h.position.x},${h.position.z}`).join('|');
  return data.hutKey;
}

export function hutWindows(ctx: SimContext, data: SimData, info: PisteInfo): readonly (readonly [number, number])[] {
  const key = hutKeyOf(ctx, data);
  const known = hutWindowCache.get(info);
  if (known && known.key === key) return known.windows;
  const huts = ctx.state.huts;
  // Mittellinie bis HUT_REACH plus größtem Seitenversatz (LANE_HALF_WIDTH_SHARE × Breite) und einem Messabstand Spielraum.
  const radius = HUT_REACH + info.piste.width * LANE_HALF_WIDTH_SHARE + HUT_WINDOW_SPACING;
  const n = Math.max(2, Math.ceil(info.length / HUT_WINDOW_SPACING));
  const step = info.length / n;
  const windows: [number, number][] = [];
  const out = { px: 0, pz: 0, dx: 0, dz: 1 };
  let open: [number, number] | null = null;
  for (let k = 0; k <= n; k++) {
    const s = k * step;
    alongPolyline(info, s, out);
    const at = { x: out.px, z: out.pz };
    const near = huts.some((hut) => !surelyFartherThan(hut.position, at, radius));
    if (near) {
      if (open) open[1] = Math.min(info.length, s + step);
      else {
        open = [Math.max(0, s - step), Math.min(info.length, s + step)];
        windows.push(open);
      }
    } else open = null;
  }
  hutWindowCache.set(info, { key, windows });
  return windows;
}

/**
 * Nächster Zeitpunkt (ab `from`), zu dem ein hungriger Gast auf dieser Abfahrt in Reichweite einer Hütte sein kann;
 * Infinity, wenn er nicht einkehren würde oder die Abfahrt vorher endet.
 */
export function nextHutCheck(ctx: SimContext, data: SimData, guest: Guest, a: Skiing, info: PisteInfo, from: number): number {
  const { state } = ctx;
  if (guest.ate || state.huts.length === 0 || !guestTraits(guest).eatsAtHut) return Infinity;
  if (a.since === undefined || a.until === undefined || a.until <= a.since) return Infinity;
  const earliest = Math.max(from, guest.arrivedAt + HUNGRY_AFTER);
  const since = a.since;
  const span = a.until - since;
  const rest = 1 - a.progress;
  if (rest <= 0) return Infinity;
  const timeAt = (along: number): number => since + ((along / info.length - a.progress) / rest) * span;
  for (const [start, end] of hutWindows(ctx, data, info)) {
    const t1 = timeAt(end);
    if (t1 < earliest) continue;
    const t = Math.max(timeAt(start), earliest);
    return t < a.until ? t : Infinity;
  }
  return Infinity;
}

/** Nächste Hütte in Reichweite, die noch einen freien Sitzplatz hat; eine volle Hütte zählt wie eine außer Reichweite. */
export function hutNear(ctx: SimContext, data: SimData, position: { x: number; z: number }): Hut | null {
  let best: Hut | null = null;
  let bestDistance = HUT_REACH;
  for (const hut of ctx.state.huts) {
    // Schnelle Vorprüfung ohne Math.hypot: sicher außer Reichweite.
    if (surelyFartherThan(hut.position, position, HUT_REACH)) continue;
    const d = distance(hut.position, position);
    // Alle Plätze belegt: der Gast fährt weiter. Die Fenster je Strecke bleiben davon unberührt (nur Geometrie).
    if (d <= bestDistance && !hutIsFull(hut, data.eaters.get(hut.id) ?? 0)) {
      best = hut;
      bestDistance = d;
    }
  }
  return best;
}
