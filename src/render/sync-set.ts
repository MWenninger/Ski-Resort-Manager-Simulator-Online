// Gemeinsamer Abgleich einer Menge von Darstellungsobjekten mit dem Zustand: neue Anlagen
// bekommen ein Darstellungsobjekt, überholte (anderer Typ, andere Form, andere Stufe) werden ersetzt, abgerissene
// entfernt, und jedes entfernte Objekt wird genau einmal mit `dispose()` freigegeben. Rein, kennt weder Three.js
// noch das DOM: was „anhängen“ heißt, entscheidet der Aufrufer.
import type { Id } from '../core/state';

/** Einfache Punktliste eines Umrisses (für `redrawTouched`). */
export interface PlanPoint {
  readonly x: number;
  readonly z: number;
}

/** Rechteck eines Änderungsbereichs im Gelände (wie `terrainChanged.bounds`). */
export interface PlanBounds {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

export interface SyncSetOptions<I extends { id: Id }, V extends { dispose(): void }> {
  /** Legt das Darstellungsobjekt zu einer neuen Anlage an. */
  create(item: I): V;
  /** Hängt ein frisch angelegtes Objekt in die Szene (Standard: nichts). */
  attach?(visual: V, item: I): void;
  /** Wahr, wenn das vorhandene Objekt nicht mehr zur Anlage passt (z. B. anderer Typ): es wird ersetzt. */
  isStale?(item: I, visual: V): boolean;
}

export class SyncSet<I extends { id: Id }, V extends { dispose(): void }> {
  /** Die aktuellen Darstellungsobjekte je Id (nur lesen). */
  readonly visuals = new Map<Id, V>();
  /** Wie oft ein entferntes Objekt freigegeben wurde (für Tests und Messungen). */
  disposed = 0;

  constructor(private readonly options: SyncSetOptions<I, V>) {}

  get(id: Id): V | undefined {
    return this.visuals.get(id);
  }

  get size(): number {
    return this.visuals.size;
  }

  values(): IterableIterator<V> {
    return this.visuals.values();
  }

  /**
   * Gleicht mit dem Zustand ab: überholte Objekte ersetzen, fehlende anlegen und anhängen, verschwundene freigeben.
   * Läuft in jedem Bild; ohne Änderung kostet es nur Id-Vergleiche (und `isStale`).
   */
  sync(items: readonly I[]): void {
    const { create, attach, isStale } = this.options;
    if (isStale) {
      for (const item of items) {
        const visual = this.visuals.get(item.id);
        if (visual && isStale(item, visual)) this.remove(item.id);
      }
    }
    for (const item of items) {
      if (this.visuals.has(item.id)) continue;
      const visual = create(item);
      this.visuals.set(item.id, visual);
      attach?.(visual, item);
    }
    if (this.visuals.size !== items.length) {
      const alive = new Set(items.map((item) => item.id));
      for (const id of [...this.visuals.keys()]) {
        if (!alive.has(id)) this.remove(id);
      }
    }
  }

  /**
   * Terraforming: gibt jede Anlage frei, deren Umriss (Punkte plus Rand in Metern) einen Änderungsbereich
   * berührt; `sync` legt sie danach neu an.
   */
  redrawTouched(
    items: readonly I[],
    bounds: readonly PlanBounds[],
    points: (item: I) => readonly PlanPoint[],
    margin: (item: I) => number,
  ): void {
    for (const item of items) {
      if (!this.visuals.has(item.id)) continue;
      const pts = points(item);
      const m = margin(item);
      const touched = bounds.some((b) => pts.some((p) => p.x >= b.x0 - m && p.x <= b.x1 + m && p.z >= b.z0 - m && p.z <= b.z1 + m));
      if (touched) this.remove(item.id);
    }
  }

  /** Gibt ein einzelnes Objekt frei (und vergisst es). */
  remove(id: Id): void {
    const visual = this.visuals.get(id);
    if (!visual) return;
    visual.dispose();
    this.disposed++;
    this.visuals.delete(id);
  }

  /** Gibt alle Objekte frei (Terraforming ohne Bereich, Laden, Ende der Sitzung). */
  disposeAll(): void {
    for (const id of [...this.visuals.keys()]) this.remove(id);
  }
}
