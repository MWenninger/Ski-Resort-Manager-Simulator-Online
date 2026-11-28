// Node-Hilfen für Tests und Messläufe (Schicht „testing“). Das Projekt hat keine Node-Typen (@types/node);
// Node-Module kommen deshalb über `process.getBuiltinModule` und werden hier mit kleinen eigenen Schnittstellen typisiert.
// Außerhalb von Node (Browser) liefern die Hilfen `undefined`, einen leeren Wert oder tun nichts. Kein `three`, kein DOM.

/** Teilmenge von `node:fs`, soweit Tests sie brauchen. */
export interface NodeFs {
  readdirSync(path: string): string[];
  statSync(path: string): { isDirectory(): boolean };
  readFileSync(path: string, encoding: 'utf8'): string;
  existsSync(path: string): boolean;
  mkdirSync(path: string, options: { recursive: boolean }): void;
  appendFileSync(path: string, data: string): void;
  writeFileSync(path: string, data: string): void;
}

/** Teilmenge von `node:path`. */
export interface NodePath {
  resolve(...parts: string[]): string;
}

/** Teilmenge von `node:url`. */
export interface NodeUrl {
  fileURLToPath(url: string): string;
}

interface NodeProcess {
  env?: Record<string, string | undefined>;
  getBuiltinModule?: (id: string) => unknown;
}

function nodeProcess(): NodeProcess | undefined {
  return (globalThis as { process?: NodeProcess }).process;
}

/** Eingebautes Node-Modul (`'node:fs'` usw.) oder `undefined`, wenn es kein Node ist. */
export function builtinModule<T>(id: string): T | undefined {
  return nodeProcess()?.getBuiltinModule?.(id) as T | undefined;
}

/** `node:fs`; `undefined` außerhalb von Node. */
export function nodeFs(): NodeFs | undefined {
  return builtinModule<NodeFs>('node:fs');
}

/** `node:fs`, wirft einen deutschen Fehler, wenn es fehlt (für Tests, die ohne Dateizugriff nichts prüfen können). */
export function requireFs(): NodeFs {
  const fs = nodeFs();
  if (!fs) throw new Error('Dateizugriff (node:fs) nicht verfügbar');
  return fs;
}

export function nodePath(): NodePath | undefined {
  return builtinModule<NodePath>('node:path');
}

export function nodeUrl(): NodeUrl | undefined {
  return builtinModule<NodeUrl>('node:url');
}

/** `node:path`, wirft, wenn es fehlt. */
export function requirePath(): NodePath {
  const path = nodePath();
  if (!path) throw new Error('Node-Umgebung erwartet (node:path)');
  return path;
}

/** `node:url`, wirft, wenn es fehlt. */
export function requireUrl(): NodeUrl {
  const url = nodeUrl();
  if (!url) throw new Error('Node-Umgebung erwartet (node:url)');
  return url;
}

/** Umgebungsvariable lesen (`SKI_SIM_*` der gated Messläufe); `undefined`, wenn nicht gesetzt. */
export function env(name: string): string | undefined {
  return nodeProcess()?.env?.[name];
}

/** Textdatei lesen (UTF-8); wirft, wenn `node:fs` fehlt oder die Datei nicht existiert. */
export function readText(path: string): string {
  return requireFs().readFileSync(path, 'utf8');
}

/** Alle Dateien unter `dir` (rekursiv, sortiert, Pfade mit `/`), optional gefiltert nach Dateiname. */
export function listFiles(dir: string, accept: (name: string) => boolean = () => true): string[] {
  const fs = requireFs();
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const name of fs.readdirSync(current)) {
      const path = `${current}/${name}`;
      if (fs.statSync(path).isDirectory()) walk(path);
      else if (accept(name)) found.push(path);
    }
  };
  walk(dir);
  return found.sort();
}

/** Zeile an eine Datei anhängen (legt das Verzeichnis an); tut nichts außerhalb von Node. Für Messläufe nach `tmp/`. */
export function appendLine(path: string, line: string): void {
  const fs = nodeFs();
  if (!fs) return;
  const slash = path.lastIndexOf('/');
  if (slash > 0) fs.mkdirSync(path.slice(0, slash), { recursive: true });
  fs.appendFileSync(path, `${line}\n`);
}
