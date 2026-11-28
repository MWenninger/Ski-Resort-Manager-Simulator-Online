// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GARAGE_COST } from '../core/garage';
import { HOTEL_BUILD_COST } from '../core/hotel';
import { hutSpec } from '../core/huts';
import { applyAffordability, isAffordable, UNAFFORDABLE_TEXT } from './affordable';
import { minLiftCost } from './lift-picker';

/** Minimaler Knoten-Ersatz (Tests laufen ohne DOM). */
function fakeNode() {
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const node = {
    title: '',
    classList: {
      toggle(name: string, force: boolean) {
        if (force) classes.add(name);
        else classes.delete(name);
      },
      contains: (name: string) => classes.has(name),
    },
    setAttribute: (name: string, value: string) => void attrs.set(name, value),
    removeAttribute(name: string) {
      attrs.delete(name);
      if (name === 'title') node.title = '';
    },
    getAttribute: (name: string) => attrs.get(name) ?? null,
  };
  return node;
}

describe('Auswahlfenster nach Geld', () => {
  it('isAffordable: Preis höchstens Kontostand', () => {
    expect(isAffordable(100, 100)).toBe(true);
    expect(isAffordable(100, 99)).toBe(false);
    expect(isAffordable(0, 0)).toBe(true);
    expect(isAffordable(1, -5)).toBe(false);
  });

  it('applyAffordability graut aus, setzt Tooltip und stellt bei genug Geld wieder her', () => {
    const node = fakeNode();
    applyAffordability(node as unknown as HTMLElement, 150_000, 100_000);
    expect(node.classList.contains('is-unaffordable')).toBe(true);
    expect(node.getAttribute('aria-disabled')).toBe('true');
    expect(node.title).toBe(UNAFFORDABLE_TEXT);
    applyAffordability(node as unknown as HTMLElement, 150_000, 200_000);
    expect(node.classList.contains('is-unaffordable')).toBe(false);
    expect(node.getAttribute('aria-disabled')).toBeNull();
    expect(node.title).toBe('');
  });

  it('applyAffordability behält den normalen Tooltip und hängt den Grund an', () => {
    const node = fakeNode();
    applyAffordability(node as unknown as HTMLElement, 120_000, 0, 'Hotel bauen');
    expect(node.title).toBe(`Hotel bauen (${UNAFFORDABLE_TEXT})`);
    applyAffordability(node as unknown as HTMLElement, 120_000, 120_000, 'Hotel bauen');
    expect(node.title).toBe('Hotel bauen');
  });

  it('echte Preise: Hütte, Garage, Hotel und kürzester Lift vs. Startkapital-Beispiele', () => {
    expect(isAffordable(hutSpec('lodge').cost, 149_999)).toBe(false);
    expect(isAffordable(hutSpec('lodge').cost, 150_000)).toBe(true);
    expect(isAffordable(GARAGE_COST, GARAGE_COST - 1)).toBe(false);
    expect(isAffordable(HOTEL_BUILD_COST, HOTEL_BUILD_COST)).toBe(true);
    expect(minLiftCost('gondola')).toBeGreaterThan(minLiftCost('chair4'));
    expect(minLiftCost('drag')).toBeGreaterThan(0);
  });
});
