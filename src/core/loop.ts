// Fester Simulationsschritt. Die Uhr rechnet echte Zeit in Simulationsschritte um;
// requestAnimationFrame und Zeichnen macht die Sitzung in src/app/.
import type { GameSpeed } from './state';

/** Länge eines Simulationsschritts in Spielsekunden. */
export const SIM_STEP = 1;
/**
 * Spielsekunden pro echter Sekunde bei Tempo 1×. Ein Skitag (8:30 bis 16:30, 8 Spielstunden = 28 800 s)
 * dauert so etwa 2 echte Minuten (240 × 120 s); bei 10× rund 12 s. Die Nacht wird übersprungen.
 */
export const GAME_SECONDS_PER_REAL_SECOND = 240;
/**
 * Höchstens so viele Schritte pro Bild; der Rest verfällt (sonst hängt das Spiel nach einer Pause).
 * Bei 10× laufen 10 × GAME_SECONDS_PER_REAL_SECOND = 2400 Schritte pro echter Sekunde, bei ~30 Bildern/s
 * also 80 pro Bild; ein auf MAX_FRAME_SECONDS gekürztes Bild braucht 600. Mehr als das gibt es nie,
 * zugleich schützt die Grenze einen langsamen Rechner vor einer Rechenspirale.
 */
export const MAX_STEPS_PER_FRAME = 600;
/** Längere Bildabstände (Tab im Hintergrund) werden auf diesen Wert gekürzt. */
const MAX_FRAME_SECONDS = 0.25;

export class FixedStepClock {
  private accumulator = 0;

  /** Echte Sekunden seit dem letzten Bild → Anzahl auszuführender Schritte. */
  advance(realSeconds: number, speed: GameSpeed): number {
    if (speed === 0 || realSeconds <= 0) return 0;
    const frame = Math.min(realSeconds, MAX_FRAME_SECONDS);
    this.accumulator += frame * speed * GAME_SECONDS_PER_REAL_SECOND;
    let steps = Math.floor(this.accumulator / SIM_STEP);
    if (steps > MAX_STEPS_PER_FRAME) {
      steps = MAX_STEPS_PER_FRAME;
      this.accumulator = 0;
    } else {
      this.accumulator -= steps * SIM_STEP;
    }
    return steps;
  }

  /** Anteil (0 bis 1) des angefangenen nächsten Schritts, zum Glätten der Darstellung. */
  get alpha(): number {
    return this.accumulator / SIM_STEP;
  }

  reset(): void {
    this.accumulator = 0;
  }
}
