// Ereignis-Warteschlange der Gäste: Min-Heap nach Weckzeit, bei Gleichstand nach laufender Nummer der Id und
// zuletzt nach der Id selbst. Die Reihenfolge ist damit eine reine Funktion der Einträge (nicht der Einfügereihenfolge),
// so dass ein neu aufgebauter Heap (nach Laden oder Nachtsprung) genauso abarbeitet wie der fortlaufende.
// Kein Three.js, kein DOM.
import type { Guest } from '../core/state';

/** Ein Eintrag; gültig, solange `gen` der aktuellen Erzeugung des Gasts entspricht (sonst überholt). */
export interface QueueEntry {
  readonly wake: number;
  readonly num: number;
  readonly guest: Guest;
  readonly gen: number;
}

/** Laufende Nummer am Ende einer Id („guest-17“ → 17); 0 ohne Ziffern am Ende. */
export function idNumber(id: string): number {
  let end = id.length;
  let value = 0;
  let scale = 1;
  while (end > 0) {
    const c = id.charCodeAt(end - 1);
    if (c < 48 || c > 57) break;
    value += (c - 48) * scale;
    scale *= 10;
    end--;
  }
  return end === id.length ? 0 : value;
}

/** Reihenfolge zweier Gäste mit gleicher Zeit: laufende Nummer, dann Id-Text. */
export function compareGuestIds(a: Guest, b: Guest): number {
  const na = idNumber(a.id);
  const nb = idNumber(b.id);
  if (na !== nb) return na - nb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function before(a: QueueEntry, b: QueueEntry): boolean {
  if (a.wake !== b.wake) return a.wake < b.wake;
  if (a.num !== b.num) return a.num < b.num;
  return a.guest.id < b.guest.id;
}

export class EventQueue {
  private readonly items: QueueEntry[] = [];

  get size(): number {
    return this.items.length;
  }

  /** Früheste Weckzeit (Infinity, wenn leer). */
  get nextWake(): number {
    return this.items[0]?.wake ?? Infinity;
  }

  push(entry: QueueEntry): void {
    const items = this.items;
    let i = items.length;
    items.push(entry);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const p = items[parent];
      if (!p || !before(entry, p)) break;
      items[i] = p;
      i = parent;
    }
    items[i] = entry;
  }

  pop(): QueueEntry | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (top === undefined || last === undefined) return top;
    if (items.length === 0) return top;
    let i = 0;
    const n = items.length;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= n) break;
      const r = l + 1;
      let c = l;
      const cl = items[l];
      const cr = items[r];
      if (cl && cr && r < n && before(cr, cl)) c = r;
      const child = items[c];
      if (!child || !before(child, last)) break;
      items[i] = child;
      i = c;
    }
    items[i] = last;
    return top;
  }

  clear(): void {
    this.items.length = 0;
  }
}
