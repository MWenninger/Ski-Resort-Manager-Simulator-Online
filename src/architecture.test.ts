// Architekturtest: Schichtmodell je Datei, keine Laufzeit-Zyklen, kein three/DOM in der Simulation,
// kein Math.random, Zeit nur in erlaubten Dateien. Liest den Quelltext als Text (kein Compiler, keine neue Abhängigkeit).
//
// Schichten (die Schicht ergibt sich aus dem Pfad, nie aus dem Inhalt; R4 prüft danach den Inhalt gegen die Schicht):
//   core     core/** (ohne core/testing)       darf: core
//   rein     reine Dateien der Fachmodule       darf: core, reine Dateien des eigenen Moduls
//   vertrag  app/{view,format,settings,display-clock,bench-plan}.ts   darf: core, vertrag
//   render   render/** (gemeinsame Zeichenbausteine)   darf: core, render, vertrag
//   draw     camera/**, ui/**, *-render, view.ts, Labels   darf: core, reine Dateien jedes Moduls, render, vertrag, eigenes Modul
//   shell    übrige app/**, main.ts                darf: alles
//   testing  core/testing/**, testing/**           darf: alles
import { describe, expect, it } from 'vitest';
import { listFiles, nodeFs } from './testing/node';

type Layer = 'core' | 'rein' | 'vertrag' | 'render' | 'draw' | 'shell' | 'testing';
interface Cls {
  layer: Layer;
  mod: string;
}
interface Edge {
  spec: string;
  kind: 'runtime' | 'type';
  /** Pfad ab src/ des aufgelösten Ziels, `undefined` für Pakete (three, vitest, …) und Nicht-TS-Dateien. */
  to: string | undefined;
}
interface FileInfo {
  path: string;
  text: string;
  edges: Edge[];
}

/** Dateien des Vertrags der Darstellung (Pfade ab src/): liegen in app, dürfen aber von allen gelesen werden. */
const CONTRACT = new Set(['app/view.ts', 'app/format.ts', 'app/settings.ts', 'app/display-clock.ts', 'app/bench-plan.ts']);

/** Zeichnende Dateien in den Fachmodulen, die das Namensmuster nicht erfasst (Pfade ab src/). */
const DRAWING_FILES = new Set([
  'resort/label-layout.ts',
  'resort/lift-stations.ts',
  'resort/lift-vehicles.ts',
  'resort/hut-models.ts',
  'skiers/figure.ts',
  'terrain/backdrop.ts',
  'terrain/billboard.ts',
  'terrain/tree-fade.ts',
]);
const DRAWING_NAME = /(^|\/)view\.ts$|-render\.ts$|-labels?\.ts$/;

/** Heute noch verbotene Kanten „von -> nach“ (Pfade ab src/), mit dem Schritt, der sie beseitigt. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
};

/** Dauerhaft erlaubte Kanten zwischen zeichnenden Dateien verschiedener Module. */
const ALLOWED_PEER_EDGES: Readonly<Record<string, string>> = {
  'camera/ghost.ts -> resort/garage-render.ts': 'Bau-Geist nutzt die Modellfabrik der Garage',
  'camera/ghost.ts -> resort/hotel-render.ts': 'Bau-Geist nutzt die Modellfabrik des Hotels',
  'camera/ghost.ts -> resort/hut-render.ts': 'Bau-Geist nutzt die Modellfabrik der Hütte',
  'camera/index.ts -> ui/panel-manager.ts': 'Kamera schließt offene Fenster beim Bauen',
  'camera/overlay.ts -> ui/icons.ts': 'Bau-Label nutzt die Linien-Symbole',
};

/** Simulations-Einstiege (R3): ihre Laufzeit-Hülle darf nur core und reine Dateien enthalten. */
const SIM_ENTRIES = ['core/game.ts', 'core/save.ts', 'economy/index.ts', 'resort/index.ts', 'skiers/index.ts', 'terrain/index.ts'];
/** Einstiege, die heute noch zeichnende Dateien nachziehen (inzwischen keine mehr). */
const ENTRY_EXCEPTIONS: Readonly<Record<string, string>> = {};

/** Dateien, die die Uhr lesen dürfen (R5). `app/format.ts` nur für `new Date` (Formatierung von Zeitstempeln). */
const CLOCK_FILES = new Set(['main.ts', 'app/session.ts', 'camera/index.ts']);
const CLOCK_FORMAT_FILES = new Set(['app/format.ts']);

const DOM_RE = /\b(?:document|window|navigator|localStorage|sessionStorage)\s*\.|\bHTML\w*Element\b|\brequestAnimationFrame\s*\(|\bAudioContext\b/;

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function listSources(dir: string): string[] {
  return listFiles(dir, (name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts'));
}

/** Löst `spec` relativ zu `from` (beide ab src/) auf; Kandidaten `.ts` und `/index.ts`. */
function resolveSpec(from: string, spec: string, known: ReadonlySet<string>): string | undefined {
  const parts = from.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  const base = parts.join('/');
  for (const candidate of [`${base}.ts`, `${base}/index.ts`]) if (known.has(candidate)) return candidate;
  return undefined;
}

function parseEdges(path: string, code: string, known: ReadonlySet<string>): { edges: Edge[]; unresolved: string[] } {
  const edges: Edge[] = [];
  const unresolved: string[] = [];
  const add = (spec: string, kind: Edge['kind']): void => {
    if (!spec.startsWith('.')) {
      edges.push({ spec, kind, to: undefined });
      return;
    }
    const to = resolveSpec(path, spec, known);
    if (!to && !/\.\w+$/.test(spec)) unresolved.push(`${path}: ${spec}`);
    edges.push({ spec, kind, to });
  };
  // `import type …` / `export type …` zählen nicht als Laufzeitkante; `import { type A } …` schon (verbatimModuleSyntax lässt es stehen).
  for (const m of code.matchAll(/^\s*(?:import|export)\s+(type\s+)?[^;'"]*?\s+from\s+'([^']+)'/gm)) add(m[2] ?? '', m[1] ? 'type' : 'runtime');
  for (const m of code.matchAll(/^\s*import\s+'([^']+)'/gm)) add(m[1] ?? '', 'runtime');
  for (const m of code.matchAll(/\bimport\(\s*'([^']+)'\s*\)/g)) add(m[1] ?? '', 'runtime');
  return { edges, unresolved };
}

function classify(path: string): Cls {
  const seg = path.split('/');
  const mod = seg.length === 1 ? 'root' : (seg[0] ?? 'root');
  if (path.startsWith('core/testing/') || path.startsWith('testing/')) return { layer: 'testing', mod };
  if (mod === 'core') return { layer: 'core', mod };
  if (mod === 'render') return { layer: 'render', mod };
  if (mod === 'app') return { layer: CONTRACT.has(path) ? 'vertrag' : 'shell', mod };
  if (mod === 'root') return { layer: 'shell', mod };
  if (mod === 'camera' || mod === 'ui') return { layer: 'draw', mod };
  return { layer: DRAWING_NAME.test(path) || DRAWING_FILES.has(path) ? 'draw' : 'rein', mod };
}

function allowedEdge(a: Cls, b: Cls): boolean {
  switch (a.layer) {
    case 'shell':
    case 'testing':
      return true;
    case 'core':
      return b.layer === 'core';
    case 'rein':
      return b.layer === 'core' || (b.layer === 'rein' && b.mod === a.mod);
    case 'vertrag':
      return b.layer === 'core' || b.layer === 'vertrag';
    case 'render':
      return b.layer === 'core' || b.layer === 'vertrag' || b.layer === 'render';
    case 'draw':
      return (
        b.layer === 'core' || b.layer === 'rein' || b.layer === 'vertrag' || b.layer === 'render' || (b.layer === 'draw' && b.mod === a.mod)
      );
  }
}

function load(): { infos: FileInfo[]; byPath: Map<string, FileInfo>; unresolved: string[] } {
  const files = nodeFs();
  expect(files, 'Dateizugriff (node:fs) nicht verfügbar, der Architekturtest kann nicht prüfen').toBeDefined();
  if (!files) return { infos: [], byPath: new Map(), unresolved: [] };
  const paths = listSources('src').map((p) => p.slice('src/'.length));
  const known = new Set(paths);
  const infos: FileInfo[] = [];
  const unresolved: string[] = [];
  for (const path of paths) {
    const text = stripComments(files.readFileSync(`src/${path}`, 'utf8'));
    const parsed = parseEdges(path, text, known);
    unresolved.push(...parsed.unresolved);
    infos.push({ path, text, edges: parsed.edges });
  }
  return { infos, byPath: new Map(infos.map((i) => [i.path, i])), unresolved };
}

function runtimeTargets(info: FileInfo): string[] {
  return info.edges.filter((e) => e.kind === 'runtime' && e.to).map((e) => e.to as string);
}

function runtimeClosure(entry: string, byPath: ReadonlyMap<string, FileInfo>): string[] {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const v = stack.pop() as string;
    if (seen.has(v)) continue;
    seen.add(v);
    const info = byPath.get(v);
    if (info) stack.push(...runtimeTargets(info));
  }
  return [...seen];
}

/** Tarjan: Komponenten mit mehr als einer Datei (oder Selbstkante) über Laufzeitkanten. */
function runtimeCycles(infos: readonly FileInfo[]): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let counter = 0;
  const adj = new Map(infos.map((i) => [i.path, runtimeTargets(i)]));
  const visit = (v: string): void => {
    index.set(v, counter);
    low.set(v, counter);
    counter += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v) as number, low.get(w) as number));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v) as number, index.get(w) as number));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop() as string;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 || (adj.get(v) ?? []).includes(v)) out.push(comp.sort());
    }
  };
  for (const i of infos) if (!index.has(i.path)) visit(i.path);
  return out;
}

function importsThree(info: FileInfo): boolean {
  return info.edges.some((e) => e.kind === 'runtime' && (/^three(\/|$)/.test(e.spec) || e.spec.endsWith('.css')));
}

describe('Architektur: Schichten und Regeln', () => {
  const { infos, byPath, unresolved } = load();

  it('findet den Quelltext und löst alle relativen Importe auf', () => {
    expect(infos.length).toBeGreaterThan(100);
    expect(byPath.has('core/state.ts')).toBe(true);
    expect(unresolved).toEqual([]);
  });

  it('R1: nur erlaubte Schichtkanten (Ausnahmen mit Schritt, dauerhafte Peer-Kanten)', () => {
    const violations = new Set<string>();
    const usedPeer = new Set<string>();
    for (const info of infos) {
      const a = classify(info.path);
      for (const e of info.edges) {
        if (!e.to) continue;
        const key = `${info.path} -> ${e.to}`;
        if (allowedEdge(a, classify(e.to))) continue;
        if (key in ALLOWED_PEER_EDGES) usedPeer.add(key);
        else violations.add(key);
      }
    }
    const unlisted = [...violations].filter((k) => !(k in EXCEPTIONS)).sort();
    expect(unlisted, 'verbotene Schichtkante (nicht in EXCEPTIONS)').toEqual([]);
    const stale = Object.keys(EXCEPTIONS).filter((k) => !violations.has(k));
    expect(stale, 'Ausnahme erledigt, bitte aus EXCEPTIONS löschen').toEqual([]);
    const gonePeer = Object.keys(ALLOWED_PEER_EDGES).filter((k) => !usedPeer.has(k));
    expect(gonePeer, 'Peer-Kante existiert nicht mehr, bitte aus ALLOWED_PEER_EDGES löschen').toEqual([]);
  });

  it('R2: keine Laufzeit-Zyklen zwischen Dateien', () => {
    expect(runtimeCycles(infos)).toEqual([]);
  });

  it('R3: Laufzeit-Hülle der Simulations-Einstiege enthält nur core und reine Dateien', () => {
    const dirty = new Set<string>();
    for (const entry of SIM_ENTRIES) {
      expect(byPath.has(entry), `Einstieg fehlt: ${entry}`).toBe(true);
      const bad = runtimeClosure(entry, byPath).filter((p) => {
        const layer = classify(p).layer;
        const info = byPath.get(p);
        return (layer !== 'core' && layer !== 'rein' && layer !== 'testing') || (info !== undefined && importsThree(info));
      });
      if (bad.length > 0) dirty.add(entry);
    }
    const unlisted = [...dirty].filter((e) => !(e in ENTRY_EXCEPTIONS)).sort();
    expect(unlisted, 'Einstieg zieht zeichnende Dateien nach').toEqual([]);
    const stale = Object.keys(ENTRY_EXCEPTIONS).filter((e) => !dirty.has(e));
    expect(stale, 'Einstiegs-Ausnahme erledigt, bitte aus ENTRY_EXCEPTIONS löschen').toEqual([]);
  });

  it('R4: three, CSS und DOM nur in Darstellung, Bausteinen, Vertrag und Shell', () => {
    const bad: string[] = [];
    for (const info of infos) {
      const layer = classify(info.path).layer;
      if (layer !== 'core' && layer !== 'rein') continue;
      if (importsThree(info)) bad.push(`${info.path}: three/CSS (als zeichnend einordnen: Name -render.ts oder DRAWING_FILES)`);
      if (DOM_RE.test(info.text)) bad.push(`${info.path}: DOM`);
    }
    expect(bad).toEqual([]);
  });

  it('R5: kein Math.random, Uhr nur in erlaubten Dateien, keine Timer in core und reinen Dateien', () => {
    const bad: string[] = [];
    for (const info of infos) {
      const layer = classify(info.path).layer;
      if (/\bMath\.random\b/.test(info.text)) bad.push(`${info.path}: Math.random`);
      if (/\b(?:Date\.now|performance\.now)\b/.test(info.text) && !CLOCK_FILES.has(info.path)) bad.push(`${info.path}: Date.now/performance.now`);
      if (/\bnew Date\b/.test(info.text) && !CLOCK_FILES.has(info.path) && !CLOCK_FORMAT_FILES.has(info.path)) bad.push(`${info.path}: new Date`);
      if ((layer === 'core' || layer === 'rein') && /\b(?:setTimeout|setInterval)\s*\(/.test(info.text)) bad.push(`${info.path}: Timer`);
    }
    expect(bad).toEqual([]);
    for (const f of [...CLOCK_FILES, ...CLOCK_FORMAT_FILES]) expect(byPath.has(f), `Uhr-Datei fehlt: ${f}`).toBe(true);
  });

  it('R6: die Gäste-Simulation importiert core/carrier-motion.ts nicht', () => {
    const bad: string[] = [];
    for (const info of infos) {
      if (info.path !== 'skiers/sim.ts' && !info.path.startsWith('skiers/guest-sim/')) continue;
      if (info.edges.some((e) => e.to === 'core/carrier-motion.ts')) bad.push(info.path);
    }
    expect(byPath.has('skiers/sim.ts')).toBe(true);
    expect(bad).toEqual([]);
  });
});
