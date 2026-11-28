import { describe, expect, it } from 'vitest';
import { difficultyForSlope } from '../core/geometry';
import { PISTE_COLORS } from '../core/piste-colors';
import { MAX_BUILD_SLOPE } from './generate';
import {
  BAND_LIMITS,
  CONTOUR_MAJOR_EVERY,
  CONTOUR_STEP,
  LAND_DIM,
  LAND_HATCH_EDGE,
  LAND_HATCH_PERIOD,
  LAND_HATCH_STRENGTH,
  mixHex,
  PROFILE_FLAT_SLOPE,
  profileColor,
  profileLegend,
  SLOPE_BAND_COLORS,
  SLOPE_BANDS,
  slopeBand,
  slopeDegrees,
} from './profile';
import { contourAt, isUnownedLand, landHatchStripe, landHatchWave, unownedColor, unownedHatchAmount } from './profile-reference';
import { addBlock, createLand, ownedRects } from '../core/land';

describe('Höhenprofil: Steilheitsstufen', () => {
  it('die Stufen folgen den Pistenfarben aus difficultyForSlope (blau < 25 %, rot ≤ 40 %, schwarz darüber)', () => {
    for (const slope of [0.1, 0.15, 0.2, 0.249, 0.25, 0.3, 0.4, 0.41, 0.6, 0.9]) {
      expect(slopeBand(slope), `${slope}`).toBe(difficultyForSlope(slope));
    }
  });

  it('unter 10 % ist der Boden flach, über der Bebaubarkeitsgrenze zu steil', () => {
    expect(slopeBand(0)).toBe('flat');
    expect(slopeBand(PROFILE_FLAT_SLOPE - 0.001)).toBe('flat');
    expect(slopeBand(PROFILE_FLAT_SLOPE)).toBe('blue');
    expect(slopeBand(MAX_BUILD_SLOPE)).toBe('black');
    expect(slopeBand(MAX_BUILD_SLOPE + 0.001)).toBe('steep');
    expect(slopeBand(2)).toBe('steep');
  });

  it('jede Stufe hat eine eigene Farbe, die drei Pistenstufen sind aus den Pistenfarben abgeleitet', () => {
    expect(new Set(SLOPE_BANDS.map((band) => SLOPE_BAND_COLORS[band])).size).toBe(SLOPE_BANDS.length);
    const channels = (hex: number): number[] => [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
    const [blueR, , blueB] = channels(SLOPE_BAND_COLORS.blue);
    const [redR, , redB] = channels(SLOPE_BAND_COLORS.red);
    // blau: mehr Blau als Rot; rot: mehr Rot als Blau; schwarz: dunkler als flach.
    expect(blueB!).toBeGreaterThan(blueR!);
    expect(redR!).toBeGreaterThan(redB!);
    expect(channels(SLOPE_BAND_COLORS.black)[0]!).toBeLessThan(channels(SLOPE_BAND_COLORS.flat)[0]!);
    expect(SLOPE_BAND_COLORS.blue).toBe(mixHex(SLOPE_BAND_COLORS.flat, PISTE_COLORS.blue, 0.62));
  });

  it('profileColor liefert die Farbe der Stufe', () => {
    expect(profileColor(0.05)).toBe(SLOPE_BAND_COLORS.flat);
    expect(profileColor(0.2)).toBe(SLOPE_BAND_COLORS.blue);
    expect(profileColor(0.3)).toBe(SLOPE_BAND_COLORS.red);
    expect(profileColor(0.6)).toBe(SLOPE_BAND_COLORS.black);
    expect(profileColor(1.2)).toBe(SLOPE_BAND_COLORS.steep);
  });

  it('mixHex mischt kanalweise', () => {
    expect(mixHex(0x000000, 0xffffff, 0)).toBe(0x000000);
    expect(mixHex(0x000000, 0xffffff, 1)).toBe(0xffffff);
    expect(mixHex(0x102030, 0x304050, 0.5)).toBe(0x203040);
  });
});

describe('Höhenprofil: Höhenlinien', () => {
  it('Linien alle 20 m, jede fünfte (alle 100 m) kräftig', () => {
    expect(CONTOUR_STEP).toBe(20);
    expect(CONTOUR_MAJOR_EVERY).toBe(5);
    expect(contourAt(1000)).toEqual({ level: 1000, major: true });
    expect(contourAt(1020)).toEqual({ level: 1020, major: false });
    expect(contourAt(1100.3)).toEqual({ level: 1100, major: true });
    expect(contourAt(1980)).toEqual({ level: 1980, major: false });
    expect(contourAt(0)).toEqual({ level: 0, major: true });
  });

  it('zwischen den Linien liegt keine', () => {
    expect(contourAt(1010)).toBeNull();
    expect(contourAt(1000.6)).toBeNull();
    expect(contourAt(1019.4)).toBeNull();
    expect(contourAt(1000.6, 1)).toEqual({ level: 1000, major: true });
  });

  it('negative Höhen (Kulisse) zählen genauso', () => {
    expect(contourAt(-100)).toEqual({ level: -100, major: true });
    expect(contourAt(-20)).toEqual({ level: -20, major: false });
  });
});

describe('Höhenprofil: Legende', () => {
  const legend = profileLegend();

  it('hat einen Eintrag je Stufe mit Farbe und Bereich in Prozent und Grad', () => {
    expect(legend.entries.map((entry) => entry.band)).toEqual([...SLOPE_BANDS]);
    const byBand = Object.fromEntries(legend.entries.map((entry) => [entry.band, entry]));
    expect(byBand.flat!.range).toBe('unter 10 % (6°)');
    expect(byBand.blue!.range).toBe('10–25 % (6–14°)');
    expect(byBand.red!.range).toBe('25–40 % (14–22°)');
    expect(byBand.black!.range).toBe('40–90 % (22–42°)');
    expect(byBand.steep!.range).toBe('über 90 % (42°)');
    expect(byBand.steep!.label).toBe('Zu steil zum Bauen');
    for (const entry of legend.entries) expect(entry.color).toBe(SLOPE_BAND_COLORS[entry.band]);
  });

  it('nennt Höhenlinien und Schraffur', () => {
    expect(legend.contours).toBe('Höhenlinien alle 20 m, alle 100 m kräftig');
    expect(legend.hatch).toContain('nicht bebaubar');
    expect(legend.land).toContain('nicht gekauft');
  });

  it('die Grenzen stammen aus dem Code', () => {
    expect(BAND_LIMITS).toEqual({ flat: PROFILE_FLAT_SLOPE, blue: 0.25, red: 0.4, black: MAX_BUILD_SLOPE });
    expect(Math.round(slopeDegrees(1))).toBe(45);
  });
});

describe('Höhenprofil: ungekauftes Land schraffiert (R4)', () => {
  it('eigenes Land (Grundkarte) ist nicht ungekauft, die Seitenstreifen schon, außerhalb der Karte nie', () => {
    const land = createLand();
    expect(isUnownedLand(land, 0, 0)).toBe(false);
    expect(isUnownedLand(land, 2000, 0)).toBe(false);
    expect(isUnownedLand(land, 2100, 0)).toBe(true);
    expect(isUnownedLand(land, -2500, 1500)).toBe(true);
    expect(isUnownedLand(land, 3200, 0)).toBe(false);
    expect(isUnownedLand(land, 0, -2100)).toBe(false);
  });

  it('ein gekaufter Block ist nicht mehr ungekauft, sein Nachbar schon', () => {
    const land = createLand();
    addBlock(land, 5, 2); // x 2000..3000, z 0..1000
    expect(isUnownedLand(land, 2500, 500)).toBe(false);
    expect(isUnownedLand(land, 2500, -500)).toBe(true);
    expect(isUnownedLand(land, 2500, 1500)).toBe(true);
  });

  it('stimmt mit den Rechtecken des Randnebels überein (gleiche Umrisse wie ownedRects)', () => {
    const land = createLand();
    addBlock(land, 0, 1);
    addBlock(land, 5, 3);
    const rects = ownedRects(land);
    for (let x = -2990; x < 3000; x += 130) {
      for (let z = -1990; z < 2000; z += 110) {
        const inside = rects.some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1);
        expect(isUnownedLand(land, x, z), `${x},${z}`).toBe(!inside);
      }
    }
  });

  it('die Streifen laufen in Gegenrichtung zur Schraffur „nicht bebaubar“ (x − z, Periode 24 m) und wiederholen sich', () => {
    expect(landHatchWave(0, 0)).toBeCloseTo(1, 9);
    expect(landHatchWave(LAND_HATCH_PERIOD / 2, 0)).toBeCloseTo(0, 9);
    expect(landHatchWave(LAND_HATCH_PERIOD, 0)).toBeCloseTo(landHatchWave(0, 0), 9);
    // gleiche Welle entlang der Streifen (x und z gleichzeitig verschieben), andere quer dazu
    expect(landHatchWave(100 + 7, 40 + 7)).toBeCloseTo(landHatchWave(100, 40), 9);
    expect(landHatchWave(100 + 7, 40 - 7)).not.toBeCloseTo(landHatchWave(100, 40), 3);
    expect(landHatchStripe(0, 0)).toBe(1);
    expect(landHatchStripe(LAND_HATCH_PERIOD / 2, 0)).toBe(0);
    let stripes = 0;
    const n = 480;
    for (let i = 0; i < n; i++) stripes += landHatchStripe(i * 0.5, 0);
    // Anteil im Streifen = 1 − Schwelle
    expect(stripes / n).toBeCloseTo(1 - LAND_HATCH_EDGE, 1);
  });

  it('Mischanteil: 0 auf eigenem Land und außerhalb der Karte, im Streifen auf ungekauftem Land die volle Stärke', () => {
    const land = createLand();
    expect(unownedHatchAmount(land, 0, 0)).toBe(0);
    expect(unownedHatchAmount(land, 0, 4000)).toBe(0);
    expect(unownedHatchAmount(land, 2500, 2500)).toBe(0); // z = 2500 liegt außerhalb der Karte
    expect(unownedHatchAmount(land, 2500, 1500)).toBe(landHatchStripe(2500, 1500) * LAND_HATCH_STRENGTH);
    expect(unownedHatchAmount(land, 2400, 2400 - 1200)).toBe(landHatchStripe(2400, 1200) * LAND_HATCH_STRENGTH);
    expect(unownedHatchAmount(land, 1500, 1500)).toBe(0);
    addBlock(land, 5, 3);
    expect(unownedHatchAmount(land, 2500, 1500)).toBe(0);
  });

  it('Farbe: ohne Streifen zum Grau gedämpft (Helligkeit bleibt), im Streifen dunkler', () => {
    const base = SLOPE_BAND_COLORS.red;
    const channel = (c: number, shift: number): number => (c >> shift) & 0xff;
    const dimmed = unownedColor(base, 0);
    const striped = unownedColor(base, 1);
    const spread = (c: number): number => Math.max(channel(c, 16), channel(c, 8), channel(c, 0)) - Math.min(channel(c, 16), channel(c, 8), channel(c, 0));
    expect(spread(dimmed)).toBeLessThan(spread(base));
    expect(spread(dimmed)).toBeCloseTo(spread(base) * (1 - LAND_DIM), -1);
    const lum = (c: number): number => channel(c, 16) * 0.3 + channel(c, 8) * 0.59 + channel(c, 0) * 0.11;
    expect(lum(dimmed)).toBeCloseTo(lum(base), -1);
    expect(lum(striped)).toBeLessThan(lum(dimmed));
    // neutraler Boden bleibt neutral und hell
    expect(unownedColor(SLOPE_BAND_COLORS.flat, 0)).toBeGreaterThan(0xc0c0c0);
  });
});
