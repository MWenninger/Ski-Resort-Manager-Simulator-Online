// Pick-Radien nach Bildschirm statt nach festen Metern (Maßstab: Objekte sind real groß, ein fester Radius von 30 m
// wäre beim Heranzoomen viel zu groß und beim Wegzoomen kaum zu treffen). Reine Mathematik, kein three, kein DOM.
import { clamp } from '../core/math';

/** Treffer-Toleranz beim Abreißen und Info in Bildschirm-Pixeln und ihre Grenzen in Metern. */
export const PICK_RADIUS_PIXELS = 14;
export const PICK_RADIUS_MIN = 4;
export const PICK_RADIUS_MAX = 40;
/** Greifen eines Pistenpunkts beim Bearbeiten: Pixel und Grenzen in Metern. */
export const GRAB_RADIUS_PIXELS = 12;
export const GRAB_RADIUS_MIN = 3;
export const GRAB_RADIUS_MAX = 33;

/** Meter je Bildschirm-Pixel in `distance` Metern Abstand (senkrechter Bildwinkel `fovDegrees`, Bildhöhe in Pixeln). */
export function metersPerPixel(distance: number, viewportHeight: number, fovDegrees: number): number {
  return (2 * distance * Math.tan((fovDegrees * Math.PI) / 360)) / Math.max(1, viewportHeight);
}

/** Pick-Radius (m) für Abreißen und Info bei `mpp` Metern je Pixel am Treffpunkt. */
export function pickRadiusFor(mpp: number): number {
  return clamp(PICK_RADIUS_PIXELS * mpp, PICK_RADIUS_MIN, PICK_RADIUS_MAX);
}

/** Greif-Radius (m) für Pistenpunkte beim Bearbeiten bei `mpp` Metern je Pixel. */
export function grabRadiusFor(mpp: number): number {
  return clamp(GRAB_RADIUS_PIXELS * mpp, GRAB_RADIUS_MIN, GRAB_RADIUS_MAX);
}
