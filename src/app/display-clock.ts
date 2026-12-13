// Anzeigeuhr: eigene Zeit für rein darstellende Bewegung (Sessel, Gondeln, Bügel, Figuren in Sesseln
// und auf Pisten). Die Simulation rechnet bei 1× mit 240 Spielsekunden pro echter Sekunde
// (GAME_SECONDS_PER_REAL_SECOND); wer die Fahrzeuge daran hängt, sieht Sessel mit über 1000 m/s. Die Anzeigeuhr
// läuft stattdessen mit wenigen „Anzeige-Spielsekunden“ pro echter Sekunde (displayRate) und wird von der Sitzung
// genau einmal pro Bild weitergestellt. Sie liest den Zustand nur (Tempo, Spielzeit) und schreibt nie hinein.
import type { GameSpeed } from '../core/state';

/** Anzeige-Spielsekunden pro echter Sekunde bei Tempo 1×: Ein Sessel mit 5 m/s fährt sichtbar rund 3,3 m/s (bis 0.9.32: 2, also 10 m/s; Gäste zu schnell, 3× soll so schnell sein wie früher 1×). */
export const DISPLAY_RATE_BASE = 2 / 3;
/** Obergrenze der Anzeigegeschwindigkeit bei hohem Tempo (10× liefe sonst mit 6,7); ein Drittel des früheren Werts 12. */
export const DISPLAY_RATE_MAX = 4;
/** Längere Bildabstände (Tab im Hintergrund) werden auf diesen Wert gekürzt, wie in der Spielschleife. */
export const DISPLAY_MAX_FRAME_SECONDS = 0.25;
/**
 * Steht die Spielzeit länger als so viele echte Sekunden, obwohl das Tempo nicht Pause ist (offenes Fenster wie die
 * Saisonbilanz, die Schleife rechnet dann keine Schritte), bleibt auch die Anzeigeuhr stehen.
 */
export const DISPLAY_STALL_SECONDS = 0.15;

/** Anzeige-Spielsekunden pro echter Sekunde je Tempo: 1× → 0,67, 3× → 2, 5× → 3,3, 10× → 4 (Obergrenze), Pause → 0. */
export function displayRate(speed: GameSpeed): number {
  if (speed <= 0) return 0;
  return Math.min(DISPLAY_RATE_MAX, DISPLAY_RATE_BASE * speed);
}

/**
 * Exponentielle Glättung: bewegt `current` in `realSeconds` echten Sekunden auf `target` zu; nach `tau` Sekunden
 * ist rund 63 % des Abstands geschafft. Unabhängig von der Bildrate.
 */
export function smoothToward(current: number, target: number, realSeconds: number, tau: number): number {
  if (realSeconds <= 0) return current;
  if (tau <= 0) return target;
  return target + (current - target) * Math.exp(-realSeconds / tau);
}

export class DisplayClock {
  private current = 0;
  private lastGameTime: number | null = null;
  private stalledSeconds = 0;

  /** Anzeigezeit in Anzeige-Spielsekunden seit Sitzungsbeginn; nur für Darstellung, nie für Spielregeln. */
  get time(): number {
    return this.current;
  }

  /** Einmal pro Bild, nachdem die Simulationsschritte des Bildes gelaufen sind. */
  advance(realSeconds: number, speed: GameSpeed, gameTime: number, rate?: number): void {
    const frame = Math.min(Math.max(0, realSeconds), DISPLAY_MAX_FRAME_SECONDS);
    // Fahrmodus: feste Rate (1 = Echtzeit) ohne Stillstandserkennung, weil die Spielzeit dort nur alle paar Bilder springt.
    if (rate !== undefined) {
      this.lastGameTime = gameTime;
      this.stalledSeconds = 0;
      this.current += frame * Math.max(0, rate);
      return;
    }
    if (this.lastGameTime === null || gameTime !== this.lastGameTime) this.stalledSeconds = 0;
    else this.stalledSeconds += frame;
    this.lastGameTime = gameTime;
    if (this.stalledSeconds > DISPLAY_STALL_SECONDS) return;
    this.current += frame * displayRate(speed);
  }
}
