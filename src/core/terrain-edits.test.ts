import { describe, expect, it } from 'vitest';
import {
  applyDeltas,
  cellKey,
  deltaAt,
  deltaBounds,
  parseCellKey,
  TERRAIN_GRID_NX,
  TERRAIN_GRID_NZ,
  TERRAIN_MAX_CELLS,
  TERRAIN_MAX_DELTA,
} from './terrain-edits';

describe('Änderungsschicht: Schlüssel', () => {
  it('cellKey und parseCellKey passen zusammen', () => {
    expect(cellKey(12, 345)).toBe('12,345');
    expect(parseCellKey('12,345')).toEqual({ ix: 12, iz: 345 });
    expect(parseCellKey(cellKey(TERRAIN_GRID_NX - 1, TERRAIN_GRID_NZ - 1))).toEqual({ ix: TERRAIN_GRID_NX - 1, iz: TERRAIN_GRID_NZ - 1 });
  });

  it('lehnt ungültige Schlüssel ab', () => {
    for (const key of ['', '3', ',4', '3,', '1.5,2', '-1,0', `${TERRAIN_GRID_NX},0`, `0,${TERRAIN_GRID_NZ}`, '03,4', ' 3,4', 'a,b', '1,2,3']) {
      expect(parseCellKey(key)).toBeNull();
    }
  });

  it('deltaAt liefert 0 für ungeänderte Zellen', () => {
    expect(deltaAt({ '5,6': 2.5 }, 5, 6)).toBe(2.5);
    expect(deltaAt({ '5,6': 2.5 }, 6, 5)).toBe(0);
  });
});

describe('Änderungsschicht: applyDeltas', () => {
  it('addiert, rundet auf 0,1 m und entfernt 0', () => {
    const first = applyDeltas({}, { '1,1': 1.26, '2,2': 0.04, '3,3': -2 });
    expect(first).toEqual({ ok: true, deltas: { '1,1': 1.3, '3,3': -2 } });
    if (!first.ok) return;
    const second = applyDeltas(first.deltas, { '1,1': 0.7, '3,3': 2 });
    expect(second).toEqual({ ok: true, deltas: { '1,1': 2 } });
  });

  it('setzt im Modus set und verändert das Original nicht', () => {
    const current = { '1,1': 5 };
    const result = applyDeltas(current, { '1,1': -3, '2,1': 0 }, 'set');
    expect(result).toEqual({ ok: true, deltas: { '1,1': -3 } });
    expect(current).toEqual({ '1,1': 5 });
    expect(applyDeltas(current, { '1,1': 0 }, 'set')).toEqual({ ok: true, deltas: {} });
  });

  it('erlaubt höchstens 60 m je Zelle, auch kumulativ', () => {
    expect(TERRAIN_MAX_DELTA).toBe(60);
    expect(applyDeltas({}, { '1,1': 60 }).ok).toBe(true);
    expect(applyDeltas({}, { '1,1': -60 }).ok).toBe(true);
    expect(applyDeltas({}, { '1,1': 60.1 }).ok).toBe(false);
    expect(applyDeltas({ '1,1': 50 }, { '1,1': 10.2 }).ok).toBe(false);
    // 60,04 wird auf 60 gerundet und ist damit erlaubt
    expect(applyDeltas({}, { '1,1': 60.04 })).toEqual({ ok: true, deltas: { '1,1': 60 } });
  });

  it('erlaubt höchstens 25.000 geänderte Zellen', () => {
    expect(TERRAIN_MAX_CELLS).toBe(25_000);
    const changes: Record<string, number> = {};
    let count = 0;
    for (let iz = 0; count < TERRAIN_MAX_CELLS; iz++) {
      for (let ix = 0; ix < TERRAIN_GRID_NX && count < TERRAIN_MAX_CELLS; ix++, count++) changes[cellKey(ix, iz)] = 1;
    }
    const full = applyDeltas({}, changes);
    expect(full.ok).toBe(true);
    if (!full.ok) return;
    expect(applyDeltas(full.deltas, { '0,300': 1 }).ok).toBe(false);
    // Zurücknehmen einer Zelle und Ändern einer anderen geht im selben Schritt
    expect(applyDeltas(full.deltas, { '0,0': -1, '0,300': 1 }).ok).toBe(true);
  });

  it('lehnt ungültige Schlüssel und Werte ab', () => {
    expect(applyDeltas({}, { 'x,1': 1 }).ok).toBe(false);
    expect(applyDeltas({}, { '1,1': Number.NaN }).ok).toBe(false);
    expect(applyDeltas({}, { '1,1': Infinity }).ok).toBe(false);
  });
});

describe('Änderungsschicht: deltaBounds', () => {
  it('liefert das betroffene Rechteck mit zwei Rasterschritten Rand', () => {
    // Zelle (300, 200) liegt bei x = z = 0 (Karte 6000 m × 4000 m, Raster 10 m, Ursprung links oben)
    expect(deltaBounds({ '300,200': 3, '305,198': -1 })).toEqual({ x0: -20, z0: -40, x1: 70, z1: 20 });
  });

  it('begrenzt auf die Karte und ist null ohne Zellen', () => {
    expect(deltaBounds({ '0,400': 1 })).toEqual({ x0: -3000, z0: 1980, x1: -2980, z1: 2000 });
    expect(deltaBounds({ '600,0': 1 })).toEqual({ x0: 2980, z0: -2000, x1: 3000, z1: -1980 });
    expect(deltaBounds({})).toBeNull();
  });
});
