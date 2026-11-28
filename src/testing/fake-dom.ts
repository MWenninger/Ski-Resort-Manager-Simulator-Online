// Handgebautes Schein-DOM für Tests in Node (keine neue Abhängigkeit wie jsdom/happy-dom).
// Es kann nur eines: Zuhörer zählen. Elemente nehmen Kinder, Klassen, Eigenschaften und Aufrufe beliebiger Methoden
// entgegen (unbekannte Methoden tun nichts) und merken sich jedes `addEventListener`/`removeEventListener`. Damit lässt sich
// prüfen, dass eine Ansicht nach `dispose()` keinen Zuhörer zurücklässt. Es rechnet kein Layout und führt kein CSS aus.
// Kein `three`.

type Listener = (event: unknown) => void;

/** Ein Zuhörer-Eintrag eines Ziels: Ereignisart, Funktion und Aufnahmephase. */
interface Registration {
  readonly type: string;
  readonly listener: Listener;
  readonly capture: boolean;
}

/** Ziel für Zuhörer (Dokument, Fenster, Element). */
export class FakeTarget {
  readonly registrations: Registration[] = [];
  /** Wie oft `addEventListener` aufgerufen wurde (auch für Doppelte). */
  adds = 0;
  removes = 0;

  addEventListener(type: string, listener: Listener, options?: boolean | { capture?: boolean }): void {
    this.adds++;
    const capture = typeof options === 'boolean' ? options : (options?.capture ?? false);
    if (this.registrations.some((r) => r.type === type && r.listener === listener && r.capture === capture)) return;
    this.registrations.push({ type, listener, capture });
  }

  removeEventListener(type: string, listener: Listener, options?: boolean | { capture?: boolean }): void {
    this.removes++;
    const capture = typeof options === 'boolean' ? options : (options?.capture ?? false);
    const index = this.registrations.findIndex((r) => r.type === type && r.listener === listener && r.capture === capture);
    if (index >= 0) this.registrations.splice(index, 1);
  }

  /** Löst alle Zuhörer einer Art aus. */
  dispatch(type: string, event: unknown = {}): void {
    for (const r of [...this.registrations]) if (r.type === type) r.listener(event);
  }

  /** Übrig gebliebene Zuhörer als lesbare Liste („pointerdown“, „keydown (capture)“). */
  remaining(): string[] {
    return this.registrations.map((r) => (r.capture ? `${r.type} (capture)` : r.type));
  }
}

export class FakeElement extends FakeTarget {
  readonly tagName: string;
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  readonly style: Record<string, string> = {};
  readonly dataset: Record<string, string> = {};
  readonly classes = new Set<string>();
  readonly attributes = new Map<string, string>();
  className = '';
  textContent = '';
  innerHTML = '';
  hidden = false;
  disabled = false;
  value = '';
  width = 800;
  height = 600;
  clientWidth = 800;
  clientHeight = 600;
  readonly classList = {
    add: (...names: string[]): void => names.forEach((n) => this.classes.add(n)),
    remove: (...names: string[]): void => names.forEach((n) => this.classes.delete(n)),
    toggle: (name: string, force?: boolean): boolean => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name);
      else this.classes.delete(name);
      return on;
    },
    contains: (name: string): boolean => this.classes.has(name),
  };

  constructor(tagName = 'div') {
    super();
    this.tagName = tagName.toUpperCase();
  }

  append(...nodes: unknown[]): void {
    for (const node of nodes) if (node instanceof FakeElement) this.appendChild(node);
  }
  prepend(...nodes: unknown[]): void {
    for (const node of nodes) {
      if (!(node instanceof FakeElement)) continue;
      node.remove();
      node.parent = this;
      this.children.unshift(node);
    }
  }
  appendChild<T>(node: T): T {
    if (node instanceof FakeElement) {
      node.remove();
      node.parent = this;
      this.children.push(node);
    }
    return node;
  }
  insertBefore<T>(node: T, before: unknown): T {
    if (!(node instanceof FakeElement)) return node;
    node.remove();
    node.parent = this;
    const at = before instanceof FakeElement ? this.children.indexOf(before) : -1;
    if (at >= 0) this.children.splice(at, 0, node);
    else this.children.push(node);
    return node;
  }
  remove(): void {
    if (!this.parent) return;
    const at = this.parent.children.indexOf(this);
    if (at >= 0) this.parent.children.splice(at, 1);
    this.parent = null;
  }
  replaceChildren(...nodes: unknown[]): void {
    for (const child of [...this.children]) child.remove();
    this.append(...nodes);
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  contains(node: unknown): boolean {
    return node === this || this.children.some((c) => c.contains(node));
  }
  closest(): null {
    return null;
  }
  querySelector(): null {
    return null;
  }
  querySelectorAll(): FakeElement[] {
    return [];
  }
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number; x: number; y: number } {
    return { left: 0, top: 0, right: this.width, bottom: this.height, width: this.width, height: this.height, x: 0, y: 0 };
  }
  focus(): void {}
  blur(): void {}
  click(): void {}
  setPointerCapture(): void {}
  releasePointerCapture(): void {}
  getContext(): null {
    return null;
  }

  /** Alle Nachfahren (ohne sich selbst). */
  descendants(): FakeElement[] {
    return this.children.flatMap((c) => [c, ...c.descendants()]);
  }
}

/** Alle Ziele mit noch angemeldeten Zuhörern, für die Fehlermeldung eines Tests. */
export function leftoverListeners(targets: Readonly<Record<string, FakeTarget>>): string[] {
  return Object.entries(targets).flatMap(([name, target]) => target.remaining().map((r) => `${name}: ${r}`));
}

export interface FakeDom {
  /** Schein-`document` (zugleich Zuhörer-Ziel). */
  readonly doc: FakeTarget & { createElement(tag: string): FakeElement; body: FakeElement; documentElement: FakeElement; hidden: boolean; activeElement: FakeElement | null };
  /** Schein-`window` (zugleich Zuhörer-Ziel). */
  readonly win: FakeTarget & { localStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } };
  /** Entfernt die Schein-Globalen wieder. */
  restore(): void;
}

/** Legt Schein-`document` und -`window` als Globale an; mit `restore()` wieder entfernen (in `afterEach`). */
export function installFakeDom(): FakeDom {
  const g = globalThis as Record<string, unknown>;
  const saved = { document: g.document, window: g.window };
  const body = new FakeElement('body');
  const documentElement = new FakeElement('html');
  const doc = Object.assign(new FakeTarget(), {
    createElement: (tag: string) => new FakeElement(tag),
    body,
    documentElement,
    hidden: false,
    activeElement: null as FakeElement | null,
  });
  const storage = new Map<string, string>();
  const win = Object.assign(new FakeTarget(), {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
  });
  g.document = doc;
  g.window = win;
  return {
    doc,
    win,
    restore() {
      if (saved.document === undefined) delete g.document;
      else g.document = saved.document;
      if (saved.window === undefined) delete g.window;
      else g.window = saved.window;
    },
  };
}
