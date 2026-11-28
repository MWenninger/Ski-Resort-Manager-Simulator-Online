import { afterEach, describe, expect, it } from 'vitest';
import { ICON_NAMES, ICON_PATHS, icon, iconMarkup } from './icons';

// Die Tests laufen in Node ohne Browser: die Pfaddaten und der SVG-Text werden direkt geprüft,
// `icon()` mit einem kleinen Ersatz für `document.createElementNS`.

describe('Symbole (icons.ts)', () => {
  it('führt jeden Namen genau einmal auf', () => {
    expect(new Set(ICON_NAMES).size).toBe(ICON_NAMES.length);
  });

  it('enthält mindestens die vorgesehenen Symbole', () => {
    for (const name of ['coin', 'person', 'smile', 'clock', 'warning', 'close', 'gear', 'help', 'pause', 'plus', 'minus', 'chevron-down', 'chevron-up', 'contours']) {
      expect(ICON_NAMES, name).toContain(name);
    }
  });

  it('hat für jeden Namen Pfaddaten und für jeden Pfad einen Namen', () => {
    for (const name of ICON_NAMES) {
      const d = ICON_PATHS[name];
      expect(typeof d, name).toBe('string');
      expect(d.length, name).toBeGreaterThan(0);
      expect(d.startsWith('M'), name).toBe(true);
    }
    expect(Object.keys(ICON_PATHS).sort()).toEqual([...ICON_NAMES].sort());
  });

  it('liefert SVG-Text mit aria-hidden, viewBox, currentColor und Strichstärke 1,75', () => {
    for (const name of ICON_NAMES) {
      const markup = iconMarkup(name);
      expect(markup.startsWith('<svg '), name).toBe(true);
      expect(markup, name).toContain('aria-hidden="true"');
      expect(markup, name).toContain('focusable="false"');
      expect(markup, name).toContain('viewBox="0 0 16 16"');
      expect(markup, name).toContain('width="16"');
      expect(markup, name).toContain('stroke="currentColor"');
      expect(markup, name).toContain('stroke-width="1.75"');
      expect(markup, name).toContain('fill="none"');
      expect(markup, name).toContain(`d="${ICON_PATHS[name]}"`);
    }
  });

  it('verwendet keine festen Farben', () => {
    for (const name of ICON_NAMES) expect(iconMarkup(name), name).not.toMatch(/#[0-9a-f]{3,8}|rgb\(/i);
  });
});

describe('icon() (mit Ersatz für document)', () => {
  interface FakeNode {
    tag: string;
    attributes: Record<string, string>;
    children: FakeNode[];
    setAttribute(key: string, value: string): void;
    append(child: FakeNode): void;
  }
  const globalWithDocument = globalThis as unknown as { document?: unknown };
  const original = globalWithDocument.document;

  afterEach(() => {
    globalWithDocument.document = original;
  });

  it('baut ein SVG mit einem Pfad und den gemeinsamen Attributen', () => {
    globalWithDocument.document = {
      createElementNS: (_ns: string, tag: string): FakeNode => ({
        tag,
        attributes: {},
        children: [],
        setAttribute(key, value) {
          this.attributes[key] = value;
        },
        append(child) {
          this.children.push(child);
        },
      }),
    };
    const svg = icon('coin') as unknown as FakeNode;
    expect(svg.tag).toBe('svg');
    expect(svg.attributes['aria-hidden']).toBe('true');
    expect(svg.attributes['viewBox']).toBe('0 0 16 16');
    expect(svg.attributes['stroke']).toBe('currentColor');
    expect(svg.attributes['class']).toBe('icon');
    expect(svg.children).toHaveLength(1);
    expect(svg.children[0]?.tag).toBe('path');
    expect(svg.children[0]?.attributes['d']).toBe(ICON_PATHS.coin);
  });
});
