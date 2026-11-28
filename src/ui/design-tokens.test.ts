import { describe, expect, it } from 'vitest';
import { listFiles, requireFs, requirePath, requireUrl } from '../testing/node';

// Prüft die Gestaltungsregeln (Abschnitte Farben, Schrift, Raster): Im CSS stehen außerhalb von
// `:root` keine festen Farben, Schriftgrößen, Ecken und Ebenen, nur `var(--…)`.
// Node-Module ohne @types/node über `testing/node.ts`.

const fs = requireFs();
const path = requirePath();
const url = requireUrl();

const ROOT = path.resolve(url.fileURLToPath(import.meta.url), '../../..');

/** Alle CSS-Dateien unter `src/` (keine feste Liste, eine neue Datei ist sofort mitgeprüft), Pfade ab dem Projektordner. */
const CSS_FILES = listFiles(path.resolve(ROOT, 'src'), (name) => name.endsWith('.css')).map((file) => file.slice(ROOT.length + 1));

function readCss(file: string): string {
  return fs.readFileSync(path.resolve(ROOT, file), 'utf8');
}

/** Ersetzt Kommentare durch Leerzeichen, Zeilenumbrüche bleiben erhalten (Zeilennummern stimmen). */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

/** Ersetzt jeden `:root { … }`-Block durch Leerzeichen (Zeilenumbrüche bleiben). */
function stripRoot(css: string): string {
  return css.replace(/:root\s*\{[^}]*\}/g, (m) => m.replace(/[^\n]/g, ' '));
}

function prepared(file: string): string {
  return stripRoot(stripComments(readCss(file)));
}

const NAMED_COLORS = [
  'white', 'black', 'red', 'green', 'blue', 'gray', 'grey', 'orange', 'yellow', 'purple', 'pink', 'brown',
  'silver', 'gold', 'navy', 'teal', 'cyan', 'magenta', 'lime', 'maroon', 'olive', 'aqua', 'fuchsia',
];

const COLOR_PATTERNS: { label: string; re: RegExp }[] = [
  { label: 'Hex-Farbe', re: /#[0-9a-fA-F]{3,8}\b/ },
  { label: 'rgb(', re: /\brgba?\(/ },
  { label: 'hsl(', re: /\bhsla?\(/ },
  { label: 'benannte Farbe', re: new RegExp(`(?<![\\w-])(${NAMED_COLORS.join('|')})(?![\\w-])`, 'i') },
];

/** Alle Fundstellen als „Datei:Zeile Text“ für die Fehlermeldung. */
function findViolations(file: string, test: (line: string) => string | null): string[] {
  const found: string[] = [];
  prepared(file)
    .split('\n')
    .forEach((line, i) => {
      const hit = test(line);
      if (hit) found.push(`${file}:${i + 1} ${hit}: ${line.trim()}`);
    });
  return found;
}

describe('Gestaltungsvariablen im CSS', () => {
  it('die Dateisuche findet alle CSS-Dateien des Projekts (auch ui/profile.css)', () => {
    expect(CSS_FILES).toContain('src/style.css');
    expect(CSS_FILES).toContain('src/ui/profile.css');
    expect(CSS_FILES.length).toBeGreaterThanOrEqual(8);
  });

  for (const file of CSS_FILES) {
    describe(file, () => {
      it('enthält außerhalb von :root keine festen Farbwerte', () => {
        const found = findViolations(file, (line) => {
          const hit = COLOR_PATTERNS.find((p) => p.re.test(line));
          return hit ? hit.label : null;
        });
        expect(found, found.join('\n')).toEqual([]);
      });

      it('setzt font-size nur über var(--…)', () => {
        const found = findViolations(file, (line) =>
          /\bfont-size\s*:/.test(line) && !/font-size\s*:\s*var\(/.test(line) ? 'font-size ohne var(' : null,
        );
        expect(found, found.join('\n')).toEqual([]);
      });

      it('setzt z-index nur über var(--…)', () => {
        const found = findViolations(file, (line) =>
          /\bz-index\s*:/.test(line) && !/z-index\s*:\s*(var\(|calc\(\s*var\()/.test(line) ? 'z-index ohne var(' : null,
        );
        expect(found, found.join('\n')).toEqual([]);
      });

      it('setzt border-radius nur über var(--…) (Ausnahmen: 50 %, 999px, 0)', () => {
        const found = findViolations(file, (line) => {
          const m = /\bborder-radius\s*:\s*([^;]+)/.exec(line);
          if (!m) return null;
          const value = (m[1] ?? '').trim();
          if (value.includes('var(')) return null;
          if (/^(50%|999px|0)$/.test(value)) return null;
          return 'border-radius ohne var(';
        });
        expect(found, found.join('\n')).toEqual([]);
      });
    });
  }
});

describe(':root in src/style.css', () => {
  const REQUIRED = [
    // Farben
    '--c-ink', '--c-ink-muted', '--c-surface', '--c-surface-solid', '--c-surface-sunken', '--c-hover',
    '--c-line', '--c-line-strong', '--c-primary', '--c-primary-hover', '--c-accent', '--c-focus',
    '--c-backdrop', '--c-page',
    '--c-dark', '--c-on-dark', '--c-on-dark-valid', '--c-on-dark-invalid',
    '--c-positive', '--c-negative', '--c-caution', '--c-warn-bg', '--c-warn-ink', '--c-bad-bg', '--c-bad-ink',
    '--c-danger',
    '--c-piste-blue', '--c-piste-red', '--c-piste-black',
    // Schrift (Abschnitt 3)
    '--fs-xs', '--fs-sm', '--fs-base', '--fs-md', '--fs-lg', '--fs-xl', '--fs-display',
    // Raster, Ecken, Schatten, Ebenen (Abschnitt 4)
    '--sp-1', '--sp-2', '--sp-3', '--sp-4', '--sp-5', '--sp-6',
    '--r-sm', '--r-md', '--r-lg',
    '--shadow-1', '--shadow-2',
    '--z-world', '--z-hud', '--z-panel', '--z-cursor', '--z-toast', '--z-modal', '--z-system',
  ];

  const rootBlock = /:root\s*\{([^}]*)\}/.exec(stripComments(readCss('src/style.css')))?.[1] ?? '';

  it('enthält einen :root-Block', () => {
    expect(rootBlock.length).toBeGreaterThan(0);
  });

  it('definiert alle Gestaltungsvariablen', () => {
    const missing = REQUIRED.filter((name) => !new RegExp(`(^|[\\s;])${name}\\s*:`).test(rootBlock));
    expect(missing, `fehlt in :root: ${missing.join(', ')}`).toEqual([]);
  });

  it('legt die Ebenen in der festen Reihenfolge 10 bis 70 an', () => {
    const order = ['world', 'hud', 'panel', 'cursor', 'toast', 'modal', 'system'];
    const values = order.map((n) => Number(new RegExp(`--z-${n}\\s*:\\s*(\\d+)`).exec(rootBlock)?.[1]));
    expect(values).toEqual([10, 20, 30, 40, 50, 60, 70]);
  });
});
