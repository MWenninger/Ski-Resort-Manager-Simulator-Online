// Klangmischung: wie laut das Lift- und Seilgeräusch ist. Rein, ohne Web Audio.
// Der Ton ist Darstellung: er liest nur den Zustand und die Kamera und schreibt nie in die Simulation.

export interface LiftInput {
  /** Anzahl der Lifte im Gebiet. */
  lifts: number;
  /** Kleinster Abstand der Kamera zu einer Lift-Station in Metern; null ohne Lifte. */
  nearestLift: number | null;
  /** Spieltempo; 0 = Pause. */
  speed: number;
}

/** Nähe 0 bis 1: 1 direkt dran, 0,5 bei `half` Metern, dann schnell leiser. */
export function nearness(distance: number, half: number): number {
  const d = Math.max(0, distance) / half;
  return 1 / (1 + d * d);
}

/** Lautstärke 0 bis 1 des Liftgeräuschs: nur mit Liften, lauter nahe an einer Station und mit mehreren Liften, in der Pause fast still. */
export function liftLevel(input: LiftInput): number {
  if (input.lifts <= 0 || input.nearestLift === null) return 0;
  return nearness(input.nearestLift, 220) * Math.min(1, 0.55 + 0.15 * input.lifts) * (input.speed === 0 ? 0.15 : 1);
}
