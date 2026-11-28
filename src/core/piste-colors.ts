// Pistenfarben nach Schwierigkeit als Hex-Zahlen (ohne Three.js); Darstellung und Höhenprofil leiten ihre Farben daraus ab.
import type { Difficulty } from './state';

export const PISTE_COLORS: Record<Difficulty, number> = {
  blue: 0x2a6fdb,
  red: 0xd33333,
  black: 0x222222,
};
