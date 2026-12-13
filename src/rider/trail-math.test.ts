import { describe, expect, it } from 'vitest';
import {
  isRecording,
  lifeFade,
  LINE_ALPHA_PISTE,
  LINE_WIDTH_PISTE,
  LINE_WIDTH_POWDER,
  SKI_EDGE_OFFSET,
  SKI_HALF_SPACING,
  SKID_ALPHA_PISTE,
  SKID_HALF_WIDTH_BRAKE,
  SKID_HALF_WIDTH_PISTE,
  trailConfig,
  trailFade,
  trailProfile,
  trailTint,
  TrailRing,
  TRAIL_FADE_START,
  TRAIL_JUMP_DISTANCE,
  TRAIL_LIFE_END,
  TRAIL_LIFE_FADE_START,
  TRAIL_MAX_SAMPLES,
  TRAIL_PROFILE_VERTS,
  TRAIL_SPACING,
  type TrailSample,
} from './trail-math';

const sample = (x: number, z = 0, powder = 0, skid = 0, time = 0): TrailSample => ({ x, z, heading: 0, powder, skid, brake: 0, time });

describe('Skispur: Einstellung je Qualität', () => {
  it('Ringplätze aus trailMax (150/300/600), Abstand je Stufe, nie über dem Pufferdeckel', () => {
    expect(trailConfig('low', 150)).toMatchObject({ spacing: TRAIL_SPACING.low, capacity: 150, length: 300 });
    expect(trailConfig('medium', 300)).toMatchObject({ spacing: 1.2, capacity: 300 });
    expect(trailConfig('high', 600)).toMatchObject({ spacing: 0.8, capacity: 600 });
    expect(trailConfig('high', 5000).capacity).toBe(TRAIL_MAX_SAMPLES);
    expect(trailConfig('high', 0)).toMatchObject({ capacity: 0, length: 0 });
    expect(TRAIL_SPACING.high).toBeLessThan(TRAIL_SPACING.low);
  });
});

describe('Skispur: Ringpuffer', () => {
  it('Mindestabstand: erst ab dem Abstand ein neuer Punkt', () => {
    const ring = new TrailRing(10, 10);
    expect(ring.isFarEnough(0, 0, 1.5)).toBe(true);
    ring.push(sample(0), false);
    expect(ring.isFarEnough(1.4, 0, 1.5)).toBe(false);
    expect(ring.isFarEnough(1.5, 0, 1.5)).toBe(true);
  });

  it('verbundene Punkte bilden Bänder, der erste und getrennte nicht; der Weg wächst nur bei Verbindung', () => {
    const ring = new TrailRing(10, 10);
    const s0 = ring.push(sample(0), true);
    const s1 = ring.push(sample(2), true);
    const s2 = ring.push(sample(4), false);
    expect(ring.segmentActive(s0)).toBe(false);
    expect(ring.segmentActive(s1)).toBe(true);
    expect(ring.segmentActive(s2)).toBe(false);
    expect(ring.distance).toBeCloseTo(2, 5);
    expect(ring.age(s1)).toBeCloseTo(0, 5);
    expect(ring.age(s0)).toBeCloseTo(2, 5);
  });

  it('ein Sprung über TRAIL_JUMP_DISTANCE trennt die Spur auch bei connect', () => {
    const ring = new TrailRing(10, 10);
    ring.push(sample(0), true);
    expect(ring.isJump(TRAIL_JUMP_DISTANCE + 1, 0)).toBe(true);
    const slot = ring.push(sample(TRAIL_JUMP_DISTANCE + 1), true);
    expect(ring.segmentActive(slot)).toBe(false);
  });

  it('überschreibt den ältesten Punkt; das Band des ältesten zum neuesten entfällt', () => {
    const ring = new TrailRing(4, 4);
    for (let i = 0; i < 6; i++) ring.push(sample(i * 2), true);
    expect(ring.count).toBe(4);
    const oldest = (ring.head + 1) % 4;
    expect(ring.segmentActive(oldest)).toBe(false);
    for (let slot = 0; slot < 4; slot++) if (slot !== oldest) expect(ring.segmentActive(slot)).toBe(true);
    expect(ring.age(oldest)).toBeCloseTo(6, 5);
    expect(ring.x[oldest]).toBe(4);
  });

  it('merkt sich Rutschwert und Aufzeichnungszeit je Punkt; die Probe darf danach wiederverwendet werden', () => {
    const ring = new TrailRing(4, 4);
    const probe = sample(0, 0, 1, 0.75, 12.5);
    const slot = ring.push(probe, false);
    probe.skid = 0;
    probe.time = 99;
    expect(ring.skid[slot]).toBeCloseTo(0.75, 6);
    expect(ring.born[slot]).toBe(12.5);
    expect(ring.powder[slot]).toBe(1);
  });

  it('reset leert und ändert die Kapazität; Kapazität 0 nimmt nichts auf', () => {
    const ring = new TrailRing(10, 10);
    ring.push(sample(0), false);
    ring.reset(3);
    expect(ring.count).toBe(0);
    expect(ring.capacity).toBe(3);
    expect(ring.isFarEnough(0, 0, 5)).toBe(true);
    ring.reset(0);
    expect(ring.push(sample(0), false)).toBe(-1);
  });
});

describe('Skispur: Verblassen', () => {
  it('bis TRAIL_FADE_START voll, danach glatt auf 0 am Ende der Spurlänge', () => {
    expect(trailFade(0, 400)).toBe(1);
    expect(trailFade(TRAIL_FADE_START, 400)).toBe(1);
    expect(trailFade(400, 400)).toBe(0);
    expect(trailFade(500, 400)).toBe(0);
    const a = trailFade(100, 400);
    const b = trailFade(300, 400);
    expect(a).toBeGreaterThan(b);
    expect(a).toBeLessThan(1);
    expect(trailFade(10, 0)).toBe(0);
    // Kurze Spur (kürzer als der volle Bereich): lineares Auslaufen statt Division durch 0.
    expect(trailFade(10, 20)).toBeCloseTo(0.5, 6);
  });

  it('nach Anzeigezeit: bis 60 s voll, bis 150 s auf 0', () => {
    expect(lifeFade(0)).toBe(1);
    expect(lifeFade(TRAIL_LIFE_FADE_START)).toBe(1);
    expect(lifeFade(TRAIL_LIFE_END)).toBe(0);
    expect(lifeFade(1000)).toBe(0);
    expect(lifeFade(100)).toBeGreaterThan(0);
    expect(lifeFade(100)).toBeLessThan(1);
  });
});

describe('Skispur: Querschnitt (Carven gegen Rutschen)', () => {
  const lateral = new Float32Array(TRAIL_PROFILE_VERTS);
  const alpha = new Float32Array(TRAIL_PROFILE_VERTS);

  it('Carven: je Ski zwei scharfe, schmale Linien (gleiche Deckkraft an beiden Rändern, Breite ≥ 3 cm), symmetrisch zur Mitte', () => {
    trailProfile(0, 0, lateral, alpha);
    // Streifen (0,1), (2,3) links; (4,5), (6,7) rechts.
    for (let strip = 0; strip < 4; strip++) {
      expect(lateral[strip * 2 + 1]! - lateral[strip * 2]!).toBeCloseTo(LINE_WIDTH_PISTE, 6);
      expect(alpha[strip * 2]).toBeCloseTo(LINE_ALPHA_PISTE, 6);
      expect(alpha[strip * 2 + 1]).toBeCloseTo(LINE_ALPHA_PISTE, 6);
    }
    expect(LINE_WIDTH_PISTE).toBeGreaterThanOrEqual(0.03);
    // Linienmitten: Skimitte ± halbe Skibreite.
    const mid = (strip: number) => (lateral[strip * 2]! + lateral[strip * 2 + 1]!) / 2;
    expect(mid(0)).toBeCloseTo(-SKI_HALF_SPACING - SKI_EDGE_OFFSET, 6);
    expect(mid(1)).toBeCloseTo(-SKI_HALF_SPACING + SKI_EDGE_OFFSET, 6);
    expect(mid(2)).toBeCloseTo(SKI_HALF_SPACING - SKI_EDGE_OFFSET, 6);
    expect(mid(3)).toBeCloseTo(SKI_HALF_SPACING + SKI_EDGE_OFFSET, 6);
    expect(mid(0) + mid(3)).toBeCloseTo(0, 6);
    // Zwischen den Linien eines Skis bleibt eine Lücke.
    expect(lateral[2]! - lateral[1]!).toBeGreaterThan(0.02);
  });

  it('Rutschen: je Ski ein breites weiches Band: Ränder Alpha 0, Mitte flacher als die Carving-Linie', () => {
    trailProfile(0, 1, lateral, alpha);
    expect(alpha[0]).toBe(0);
    expect(alpha[3]).toBe(0);
    expect(alpha[1]).toBeCloseTo(SKID_ALPHA_PISTE, 6);
    expect(alpha[2]).toBeCloseTo(SKID_ALPHA_PISTE, 6);
    expect(SKID_ALPHA_PISTE).toBeLessThan(LINE_ALPHA_PISTE);
    // Die zwei Streifen eines Skis stoßen an der Skimitte aneinander; Gesamtbreite je Ski 2 × SKID_HALF_WIDTH.
    expect(lateral[1]).toBeCloseTo(lateral[2]!, 6);
    expect(lateral[3]! - lateral[0]!).toBeCloseTo(2 * SKID_HALF_WIDTH_PISTE, 6);
    expect(lateral[3]! - lateral[0]!).toBeGreaterThan(6 * LINE_WIDTH_PISTE);
  });

  it('Bremsen (Ski quer): das Rutschband ist viel breiter; ohne Rutschen bleibt `brake` wirkungslos', () => {
    trailProfile(0, 1, lateral, alpha);
    const normal = lateral[3]! - lateral[0]!;
    trailProfile(0, 1, lateral, alpha, 1);
    expect(lateral[3]! - lateral[0]!).toBeCloseTo(2 * SKID_HALF_WIDTH_BRAKE, 6);
    expect(lateral[3]! - lateral[0]!).toBeGreaterThan(2 * normal);
    trailProfile(0, 0, lateral, alpha, 1);
    const plain = new Float32Array(TRAIL_PROFILE_VERTS);
    trailProfile(0, 0, plain, alpha, 0);
    expect(Array.from(lateral)).toEqual(Array.from(plain));
  });

  it('dazwischen blendet es stetig; ungültige Werte werden begrenzt', () => {
    const half = new Float32Array(TRAIL_PROFILE_VERTS);
    const halfAlpha = new Float32Array(TRAIL_PROFILE_VERTS);
    trailProfile(0, 0.5, half, halfAlpha);
    trailProfile(0, 0, lateral, alpha);
    const a0 = Array.from(alpha);
    const l0 = Array.from(lateral);
    trailProfile(0, 1, lateral, alpha);
    for (let v = 0; v < TRAIL_PROFILE_VERTS; v++) {
      expect(half[v]).toBeCloseTo((l0[v]! + lateral[v]!) / 2, 5);
      expect(halfAlpha[v]).toBeCloseTo((a0[v]! + alpha[v]!) / 2, 5);
    }
    // Über 1 zählt wie 1 (Pulver, voll rutschend).
    trailProfile(2, 9, half, halfAlpha);
    trailProfile(1, 1, lateral, alpha);
    expect(Array.from(half)).toEqual(Array.from(lateral));
    expect(Array.from(halfAlpha)).toEqual(Array.from(alpha));
  });

  it('Tiefschnee: breitere Linien, kräftiger und im Rutschen breiteres, deckenderes Band; Farbe dunkler und blauer', () => {
    trailProfile(0, 0, lateral, alpha);
    const pisteWidth = lateral[1]! - lateral[0]!;
    const pisteAlpha = alpha[0]!;
    trailProfile(1, 0, lateral, alpha);
    expect(lateral[1]! - lateral[0]!).toBeCloseTo(LINE_WIDTH_POWDER, 6);
    expect(lateral[1]! - lateral[0]!).toBeGreaterThan(pisteWidth);
    expect(alpha[0]).toBeGreaterThan(pisteAlpha);
    const tintPiste = new Float32Array(3);
    const tintPowder = new Float32Array(3);
    trailTint(0, tintPiste);
    trailTint(1, tintPowder);
    expect(tintPowder[0]).toBeLessThan(tintPiste[0]!);
    expect(tintPiste[2]).toBeGreaterThan(tintPiste[0]!);
  });
});

describe('Skispur: Aufzeichnung', () => {
  it('nur am Boden und über 1 m/s wird aufgezeichnet', () => {
    const cfg = trailConfig('medium', 300);
    expect(isRecording(true, 5, cfg)).toBe(true);
    expect(isRecording(true, 0.5, cfg)).toBe(false);
    expect(isRecording(false, 10, cfg)).toBe(false);
    expect(isRecording(true, 5, trailConfig('medium', 0))).toBe(false);
  });
});
