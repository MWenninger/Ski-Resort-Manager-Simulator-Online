// Jedes three-Material der Szene hängt den Atmosphäre-Baustein ein (sonst fehlt dort der Dunst), bis auf die Ausnahmen.
// Gezählt werden die Materialien im Code (ohne Kommentare) gegen die Aufrufe von `installAtmosphere(` je Datei: ein zweites Material
// in einer Datei, die schon einen Aufruf hat, fällt damit auf, ein Kommentar mit dem Namen genügt nicht.
import { describe, expect, it } from 'vitest';
import { listFiles, requireFs } from '../testing/node';

/** Bedienoberfläche über der Szene: bewusst ohne Dunst (Pfad ab `src/`), mit der erlaubten Zahl eigener Materialien je Datei. */
const EXCEPTIONS: Readonly<Record<string, { reason: string; materials: number }>> = {
  'camera/overlay.ts': { reason: 'Bau-Vorschau, Linien und Marker (Bedienoberfläche, ohne Tiefentest)', materials: 2 },
  'camera/ghost.ts': { reason: 'graue Bau-Vorschau von Hütte und Garage am Mauszeiger', materials: 1 },
  'render/connection-render.ts': { reason: 'Verbindungsstellen (gestrichelt grün/rot), auch Garagen-Reichweite', materials: 1 },
  'resort/village-render.ts': { reason: 'Markierung der Dorfzone (Bedienoberfläche beim Hotelbau)', materials: 2 },
  'render/post-effects.ts': { reason: 'Vollbild-Durchgänge der Nachbearbeitung (G4/G7: Verdeckung, Glanz, Mischen), keine Szene', materials: 1 },
};

const MATERIAL = /new (?:THREE\.)?\w*Material\(/g;
const INSTALL = /(?<!function )\binstallAtmosphere\(/g;

/** Quelltext ohne Blockkommentare und Zeilenkommentare (`//` hinter `:` bleibt, z. B. in Adressen). */
function stripCodeComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function count(re: RegExp, text: string): number {
  return text.match(re)?.length ?? 0;
}

function sourceFiles(): { relative: string; code: string }[] {
  const fs = requireFs();
  return listFiles('src', (name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')).map((path) => ({
    relative: path.slice('src/'.length),
    code: stripCodeComments(fs.readFileSync(path, 'utf8')),
  }));
}

describe('Atmosphäre: Abdeckung aller Materialien', () => {
  it('jede Datei mit three-Materialien ruft installAtmosphere mindestens so oft auf, wie sie Materialien anlegt (außer der Ausnahmeliste)', () => {
    const missing: string[] = [];
    let withMaterial = 0;
    for (const { relative, code } of sourceFiles()) {
      const materials = count(MATERIAL, code);
      if (materials === 0) continue;
      withMaterial += 1;
      if (relative in EXCEPTIONS) continue;
      const installs = count(INSTALL, code);
      if (installs < materials) missing.push(`${relative}: ${materials} Materialien, ${installs} Aufrufe`);
    }
    expect(withMaterial).toBeGreaterThan(8);
    expect(missing).toEqual([]);
  });

  it('die Ausnahmen gibt es noch, legen genau die genannte Zahl Materialien an und rufen installAtmosphere nicht auf', () => {
    const byPath = new Map(sourceFiles().map((f) => [f.relative, f.code]));
    for (const [relative, { materials }] of Object.entries(EXCEPTIONS)) {
      const code = byPath.get(relative);
      expect(code, `${relative} fehlt`).toBeDefined();
      expect(count(MATERIAL, code ?? ''), `${relative}: Zahl der Materialien`).toBe(materials);
      expect(count(INSTALL, code ?? ''), `${relative}: dürfte keinen Dunst einhängen`).toBe(0);
    }
  });

  it('die Zählung sieht Kommentare nicht und erkennt ein zusätzliches Material', () => {
    const code = stripCodeComments(`// new THREE.MeshLambertMaterial( und installAtmosphere(
/* new THREE.MeshBasicMaterial( */
const a = new THREE.MeshLambertMaterial({});
installAtmosphere(a, 'surface');
const b = new THREE.MeshBasicMaterial({});
const url = 'http://x';`);
    expect(count(MATERIAL, code)).toBe(2);
    expect(count(INSTALL, code)).toBe(1);
    expect(code).toContain('http://x');
  });
});
