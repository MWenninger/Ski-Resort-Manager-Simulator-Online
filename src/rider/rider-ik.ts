// Bein-IK der Fahrerfigur (rein, W4b, Mangel A6): jeder Ski wird für sich auf die gezeichnete Fläche gelegt (Längs- und Querneigung
// aus Proben an seinen eigenen Enden und Kanten, Aufkanten um die Kante, die auf dem Schnee liegt), die Hüfte setzt sich darüber und
// kippt zur Kurveninnenseite, die Beine reichen mit einer Zwei-Glieder-Rechnung von der Hüfte zum Knöchel. Alles im Raum der
// Figur (Entwurfsmaß, lokal +x links, +y oben, +z vorn); die Höhe kommt als Funktion `LocalGround` herein. Ohne Speicherbedarf je Bild:
// alle Ergebnisse gehen in vom Aufrufer gehaltene Objekte.
import type { Vec3 } from './surface';
import { SKI_CONTACT_POINTS, type SkiContactPoint, SKI_TAIL_FLAT, SKI_TIP_FLAT } from './rider-dims';

/** Höhe der Fläche (lokal y) an der lokalen Stelle (x, z) im Raum der Figur. */
export type LocalGround = (x: number, z: number) => number;

/** Lage eines Skis: Ursprung (Lauffläche unter der Bindung) und Achsen (links, oben, vorn), alle Einheitsvektoren. */
export interface SkiFrame {
  readonly origin: Vec3;
  readonly left: Vec3;
  readonly up: Vec3;
  readonly forward: Vec3;
}

export function createSkiFrame(): SkiFrame {
  return { origin: { x: 0, y: 0, z: 0 }, left: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 } };
}

/** Abstand der Querproben von der Skimitte (m): breiter als der Ski, damit Dreieckskanten der Fläche nicht springen. */
const CROSS_PROBE = 0.2;

function set(v: Vec3, x: number, y: number, z: number): Vec3 {
  v.x = x;
  v.y = y;
  v.z = z;
  return v;
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  v.x /= len;
  v.y /= len;
  v.z /= len;
  return v;
}

/** out = a × b (out darf weder a noch b sein). */
function crossInto(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  return set(out, a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}

const tmpL: Vec3 = { x: 0, y: 0, z: 0 };
const tmpU: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * Ski flach ohne Gelände (Luft, Lift): Mitte bei (x, 0, z), Drehung `yaw` um die Hochachse (positiv: Spitze nach +x/links).
 */
export function placeSkiFlat(out: SkiFrame, x: number, z: number, yaw: number): SkiFrame {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  set(out.origin, x, 0, z);
  set(out.forward, s, 0, c);
  set(out.left, c, 0, -s);
  set(out.up, 0, 1, 0);
  return out;
}

/**
 * Legt einen Ski auf die Fläche: Mitte waagerecht bei (x, z), Drehung `yaw` (Pflug), Kantwinkel `edge` gegen die Fläche
 * (positiv = nach rechts gekippt, die Oberseite zeigt nach −x). Längsneigung aus den Höhen an Ende und Schaufel, Querneigung aus zwei
 * Proben neben der Bindung; danach wird der Ski so hoch gelegt, dass der tiefste Kontaktpunkt genau auf der Fläche liegt (der Ski
 * dreht sich also um die Kante, die den Schnee berührt, und sinkt nirgends ein).
 */
export function placeSkiOnGround(
  out: SkiFrame,
  ground: LocalGround,
  x: number,
  z: number,
  yaw: number,
  edge: number,
  contacts: readonly SkiContactPoint[] = SKI_CONTACT_POINTS,
): SkiFrame {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const lx = fz;
  const lz = -fx;
  // Längsneigung (Steigung je Meter) aus Ende und Schaufelbeginn.
  const hTail = ground(x + fx * SKI_TAIL_FLAT, z + fz * SKI_TAIL_FLAT);
  const hTip = ground(x + fx * SKI_TIP_FLAT, z + fz * SKI_TIP_FLAT);
  const pitch = (hTip - hTail) / (SKI_TIP_FLAT - SKI_TAIL_FLAT);
  // Querneigung (Anstieg nach links je Meter).
  const hLeft = ground(x + lx * CROSS_PROBE, z + lz * CROSS_PROBE);
  const hRight = ground(x - lx * CROSS_PROBE, z - lz * CROSS_PROBE);
  const roll = (hLeft - hRight) / (2 * CROSS_PROBE);
  const forward = normalize(set(out.forward, fx, pitch, fz));
  const left0 = normalize(set(tmpL, lx, roll, lz));
  const up0 = normalize(crossInto(tmpU, forward, left0));
  crossInto(left0, up0, forward);
  // Aufkanten um die Längsachse.
  const c = Math.cos(edge);
  const s = Math.sin(edge);
  set(out.up, up0.x * c - left0.x * s, up0.y * c - left0.y * s, up0.z * c - left0.z * s);
  set(out.left, left0.x * c + up0.x * s, left0.y * c + up0.y * s, left0.z * c + up0.z * s);
  // Höhe: der tiefste Kontaktpunkt liegt auf der Fläche.
  const L = out.left;
  const U = out.up;
  let originY = -Infinity;
  for (const p of contacts) {
    const ox = p.x * L.x + p.y * U.x + p.z * forward.x;
    const oy = p.x * L.y + p.y * U.y + p.z * forward.y;
    const oz = p.x * L.z + p.y * U.z + p.z * forward.z;
    const need = ground(x + ox, z + oz) - oy;
    if (need > originY) originY = need;
  }
  set(out.origin, x, originY, z);
  return out;
}

/** Knöchel über dem Ski: Ursprung + Hochachse · `ankleHeight`. */
export function ankleOf(out: Vec3, ski: SkiFrame, ankleHeight: number): Vec3 {
  return set(out, ski.origin.x + ski.up.x * ankleHeight, ski.origin.y + ski.up.y * ankleHeight, ski.origin.z + ski.up.z * ankleHeight);
}

/**
 * Größte Hüfthöhe entlang der Körperachse `axis` (Einheitsvektor, von der Mitte `base` aus), bei der das Hüftgelenk (Mitte plus
 * `offset`) den Knöchel `ankle` mit der Beinlänge `reach` noch erreicht. Ohne Lösung: die Höhe, die dem Knöchel am nächsten kommt.
 */
export function hipReachLimit(base: Vec3, axis: Vec3, offset: Vec3, ankle: Vec3, reach: number): number {
  const dx = base.x + offset.x - ankle.x;
  const dy = base.y + offset.y - ankle.y;
  const dz = base.z + offset.z - ankle.z;
  const b = dx * axis.x + dy * axis.y + dz * axis.z;
  const c = dx * dx + dy * dy + dz * dz - reach * reach;
  const disc = b * b - c;
  return disc < 0 ? -b : -b + Math.sqrt(disc);
}

/**
 * Zwei-Glieder-IK: Knie zwischen Hüftgelenk `hip` und Knöchel `ankle` mit Oberschenkel `thigh` und Unterschenkel `shin`; das Knie
 * zeigt in Richtung `hint` (z. B. Skirichtung). Ist der Knöchel zu weit weg, streckt sich das Bein in seine Richtung.
 * Gibt zurück, ob der Knöchel erreicht wurde.
 */
export function solveLeg(outKnee: Vec3, hip: Vec3, ankle: Vec3, hint: Vec3, thigh: number, shin: number): boolean {
  let dx = ankle.x - hip.x;
  let dy = ankle.y - hip.y;
  let dz = ankle.z - hip.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-9) {
    set(outKnee, hip.x + hint.x * thigh, hip.y + hint.y * thigh, hip.z + hint.z * thigh);
    return false;
  }
  dx /= dist;
  dy /= dist;
  dz /= dist;
  const maxReach = thigh + shin;
  const minReach = Math.abs(thigh - shin) + 1e-6;
  const d = Math.min(maxReach, Math.max(minReach, dist));
  const along = (d * d + thigh * thigh - shin * shin) / (2 * d);
  const side = Math.sqrt(Math.max(0, thigh * thigh - along * along));
  // Richtung des Knies: Anteil von `hint` senkrecht zur Linie Hüfte → Knöchel.
  const h = hint.x * dx + hint.y * dy + hint.z * dz;
  let px = hint.x - dx * h;
  let py = hint.y - dy * h;
  let pz = hint.z - dz * h;
  const plen = Math.hypot(px, py, pz);
  if (plen < 1e-9) {
    px = 0;
    py = 0;
    pz = 1;
  } else {
    px /= plen;
    py /= plen;
    pz /= plen;
  }
  set(outKnee, hip.x + dx * along + px * side, hip.y + dy * along + py * side, hip.z + dz * along + pz * side);
  return dist <= maxReach + 1e-9;
}
