// Verfolgerkamera des Fahrmodus (rein, ohne three): hinter und über der Figur, folgt der Fahrtrichtung geglättet, nie unter dem
// Gelände. Mausziehen dreht frei um die Figur (Versatz in Blickrichtung und Höhenwinkel), das Mausrad ändert den Abstand; beides
// bleibt, wie man es eingestellt hat (keine Rückkehr hinter die Figur). Im Lift sitzt die Kamera tiefer und
// schaut die Liftlinie hinauf, nach unten darf man sie dort bis unter den Sitz ziehen. Winkel wie in der Physik: 0 = +x,
// π/2 = +z (Blickrichtung der Kamera).
import { clamp, smoothstep } from '../core/math';
import type { HeightSampler, Vec3 } from './surface';
import { TUCK_TOP_SPEED } from './tuning';

/**
 * Standardabstand (waagerecht, m) und Kamerahöhe über den Füßen der Figur bei diesem Abstand (m); am Hang zusätzlich mindestens
 * `SNOW_HEIGHT` über dem Schnee an der Kamerastelle (sonst streift die Kamera hinter der Figur über den Hang). Soll-Bild:
 * höher, Blick steil auf die Figur, Figur etwa ein Fünftel der Bildhöhe knapp unter der Mitte. Alles wächst mit dem Zoom.
 */
export const DEFAULT_DISTANCE = 6.0;
export const DEFAULT_HEIGHT = 4.4;
export const SNOW_HEIGHT = 3.8;
export const MIN_DISTANCE = 2.4;
export const MAX_DISTANCE = 15;
/** Blickpunkt über den Füßen der Figur (m); die Kamera kreist um diesen Punkt. */
export const LOOK_HEIGHT = 0.9;
/** Die Kamera bleibt mindestens so hoch über dem Gelände an ihrer Stelle (m). */
export const MIN_GROUND_CLEARANCE = 0.6;

/** Tempo (m/s), bei dem die Tempo-Effekte (Sichtfeld, Nachziehen, Rütteln) ihr Maximum erreichen: das Höchsttempo in der Hocke. */
export const SPEED_EFFECT_MAX = TUCK_TOP_SPEED;
/** Unter diesem Tempo (m/s) wirken die Effekte nicht. */
export const SPEED_EFFECT_MIN = 6;
/** Zeitkonstante der Tempo-Glättung (s): Sichtfeld und Nachziehen springen nie, auch nicht bei Sturz oder Stoß. */
export const SPEED_EASE_TAU = 0.7;
/** Zusätzliches Sichtfeld bei Höchsttempo (Grad, senkrecht). */
export const FOV_BOOST_MAX = 8;
/**
 * Je schneller, desto weiter fährt die Kamera nach hinten: zusätzlicher Abstand bei Höchsttempo (m, bei
 * Standardabstand; die Kamera gleitet auf ihrer Blicklinie zurück, Höhe wächst mit). Beim Bremsen rückt sie um bis zu
 * `BRAKE_CLOSER` (m) näher an die Figur.
 */
export const LAG_BACK_MAX = 3.0;
export const BRAKE_CLOSER = 1.5;
/** Höchstauslenkung des Tempo-Rüttelns (m) bei Höchsttempo am Boden und Zeitkonstante des Ein-/Ausblendens (s). */
export const RUMBLE_MAX = 0.018;
export const RUMBLE_TAU = 0.4;

/** Beim Bremsen rückt die Kamera so weit nach links (m), damit man die quergestellten Ski und den Körper sieht; Ein-/Ausblend-Zeitkonstante (s). */
export const BRAKE_SIDE_OFFSET = 1.0;
export const BRAKE_TAU = 0.3;
/** Dauerhafter Versatz der Kamera nach links (m; 0 = keiner) und Vorausblick (m, wächst mit dem Tempo bis zum Höchstwert): man sieht etwas vor die Figur. */
export const DRIVE_SIDE_OFFSET = 0;
export const LOOK_AHEAD_MAX = 5;
/** Wie weit der Blickpunkt dem Gelände voraus nach unten bzw. oben folgen darf (m, gegenüber dem Blickpunkt an der Figur). */
export const LOOK_DROP_MAX = 8;
export const LOOK_RISE_MAX = 3;
/** Vorausblick im Stand (m). */
export const LOOK_AHEAD_MIN = 2;
/** Nur über diesem Tempo (m/s) wirkt der Bremsversatz. */
export const BRAKE_MIN_SPEED = 2;

/** Zeitkonstante, mit der die Blickrichtung der Fahrtrichtung folgt (s). */
export const FOLLOW_TAU = 0.6;
/** Unter diesem Tempo (m/s) folgt die Kamera der Skirichtung statt der Bewegungsrichtung. */
export const FOLLOW_MIN_SPEED = 2;
/**
 * Im Lift (Blick passte nicht, man soll nach oben schauen können): Höhenwinkel der Kamera über dem Sitz (rad,
 * flach statt steil), Vorausblick die Liftlinie hinauf (m; der Blickpunkt liegt dort so hoch über dem Gelände wie der Sitz,
 * so schaut man den Berg hinauf), unterste Grenze des Ziehens (rad, Kamera bis unter den Sitz) und Zeitkonstante des Übergangs (s).
 */
export const SEAT_ELEVATION = 0.18;
export const SEAT_LOOK_AHEAD = 30;
export const SEAT_MIN_PITCH_OFFSET = -1.0;
export const SEAT_TAU = 0.6;
/**
 * Im Lift darf der Blick höchstens so weit (rad, rund 8,6°) über die Richtung zum eigenen Sitz gehen (am steilen
 * Hang kippte der Blick nach oben, der eigene Sessel war aus dem Bild). Bei 45° Sichtfeld bleibt so Sitz samt Sessel unten im Bild.
 */
export const SEAT_VIEW_ABOVE = 0.15;

/**
 * Ich-Sicht (Taste C; auch im Lift). Geschätzte Augenhöhe
 * über dem Ursprung der Figur, falls die Ansicht keinen Augenpunkt liefert (m; stehend auf der Ski-Unterseite, sitzend über dem
 * Gesäß), Versatz nach vorn (m), Grundneigung des Blicks (rad, negativ = nach unten: unten im Bild Skispitzen bzw. Bügel) und
 * Grenzen des Blicks (rad).
 */
export const FP_EYE_HEIGHT = 1.55;
export const FP_EYE_HEIGHT_SEATED = 0.8;
export const FP_EYE_FORWARD = 0.1;
export const FP_BASE_PITCH = -0.26;
export const FP_BASE_PITCH_SEATED = -0.12;
export const FP_MIN_PITCH = -1.3;
export const FP_MAX_PITCH = 0.9;
/** Grenze des Blicks nach oben/unten durch Ziehen (rad, gegenüber der Grundneigung). */
export const FP_DRAG_PITCH_MAX = 1.1;
/**
 * Glättung des Augenpunkts (Versatz Auge ↔ Figur; die Fahrt selbst läuft ohne Verzögerung). Zwei Stufen („alles wackelt recht stark, das Wackeln soll sich reduzieren und erst mit der Geschwindigkeit stärker werden“):
 * - schnell (`FP_EYE_TAU`, s): nimmt das Zittern der Bein-IK heraus;
 * - ruhig (`FP_EYE_REST_TAU`, s): der gleitende Mittelwert (Haltung: stehen, sitzen, Hocke).
 * Gezeichnet wird Mittelwert + Bewegung × `firstPersonMotionGain` (im Stand und langsam `FP_MOTION_MIN`, bei Höchsttempo 1):
 * Stockschub und Kopfnicken wackeln langsam kaum, schnell macht man die Bewegung des Körpers voll mit.
 */
export const FP_EYE_TAU = 0.1;
export const FP_EYE_REST_TAU = 1.0;
export const FP_MOTION_MIN = 0.1;
/**
 * Leine des geglätteten Augenpunkts (m): höchstens so weit waagerecht bzw. senkrecht vom echten Auge entfernt, damit die Kamera
 * immer im (ausgeblendeten) Kopf bleibt („beim Anfahren rechts, links wackeln, dann ist die Kamera plötzlich
 * nicht mehr im Kopf“). Die Glättung läuft im Körperrahmen (gedreht mit der Skirichtung), so zieht eine schnelle Drehung nichts nach.
 */
export const FP_EYE_LEASH_XZ = 0.05;
export const FP_EYE_LEASH_Y = 0.08;
/** Zeitkonstante der Blickrichtung (s) und Blick in die Kurve (rad je rad Kantwinkel; der Kopf schaut voraus). */
export const FP_HEADING_TAU = 0.18;
export const FP_TURN_LOOK = 0.15;
/**
 * Mitneigen in der Kurve: Rollwinkel je rad Kantwinkel (mal `firstPersonMotionGain`), höchstens `FP_ROLL_MAX` (rad, ≈ 4,6°),
 * Zeitkonstante (s). Rechtskurve = Kamera kippt nach rechts; der Horizont bleibt fast ruhig, man spürt die Lage aber.
 */
export const FP_ROLL_PER_EDGE = 0.15;
export const FP_ROLL_MAX = 0.08;
export const FP_ROLL_TAU = 0.25;
/**
 * Blick folgt dem Gelände: Anteil der Hangneigung in Blickrichtung (talwärts schaut man mehr nach unten, bergauf mehr hinauf),
 * Grenze (rad), Zeitkonstante (s) und Messstrecke vor bzw. hinter dem Fahrer (m; lang, damit einzelne Dreiecke und Buckel der
 * Fläche den Blick nicht nicken lassen).
 */
export const FP_SLOPE_FOLLOW = 0.35;
export const FP_SLOPE_MAX = 0.25;
export const FP_SLOPE_TAU = 0.6;
export const FP_SLOPE_AHEAD = 15;
export const FP_SLOPE_BEHIND = 5;
/** Stoß-Wackler und Tempo-Rütteln wirken in der Ich-Sicht nur mit diesem Anteil (die Kamera sitzt im Kopf, nicht 6 m dahinter). */
export const FP_SHAKE_SCALE = 0.4;
export const FP_RUMBLE_SCALE = 0.5;
/**
 * Hocke: der Blick hebt sich um bis zu `FP_TUCK_LIFT` (rad; Rennfahrer schauen in der Hocke voraus, die Hände liegen dann unten im
 * Bild statt mitten davor), Zeitkonstante (s).
 */
export const FP_TUCK_LIFT = 0.22;
export const FP_TUCK_TAU = 0.3;
/** Sturz: Zeitkonstante (s), mit der die Ich-Sicht in die Verfolgersicht und nach dem Aufstehen zurück überblendet. */
export const FP_FALL_TAU = 0.35;
/** Tempo-Sichtfeld der Ich-Sicht: zusätzliche Grad *waagerecht* bei Höchsttempo (die Verfolgersicht nimmt `FOV_BOOST_MAX` senkrecht). */
export const FP_FOV_BOOST_DEG = 5;

/** Bogenmaß je Pixel beim Ziehen (Blickrichtung, Höhenwinkel). */
export const DRAG_YAW_PER_PIXEL = 0.006;
export const DRAG_PITCH_PER_PIXEL = 0.004;
/** Grenzen des Höhenwinkel-Versatzes (rad): nach unten nur flach, nach oben fast senkrecht. */
export const MIN_PITCH_OFFSET = -0.25;
export const MAX_PITCH_OFFSET = 1.1;
/** Zoom je Bildpunkt Mausrad (Faktor exp(Pixel · Rate)). */
export const ZOOM_PER_PIXEL = 0.0015;

/** Kamerawackler: Frequenzen (rad/s) und Abklingzeit der Stärke (s). */
const SHAKE_FREQ_X = 47;
const SHAKE_FREQ_Y = 61;
const SHAKE_FREQ_Z = 53;
export const SHAKE_TAU = 0.25;

/** Zustand der Kamera. */
export interface ChaseState {
  /** Geglättete Blickrichtung (rad). */
  heading: number;
  /** Freier Versatz der Blickrichtung (rad) und des Höhenwinkels (rad) durch Ziehen. */
  yawOffset: number;
  pitchOffset: number;
  /** Waagerechter Abstand (m). */
  distance: number;
  /** Geglätteter Übergang 0 (fahren) bis 1 (im Lift sitzen). */
  seatEase: number;
  /** Geglättete Tempo-Stärke 0 bis 1 (steuert Sichtfeld und Nachziehen). */
  speedEase: number;
  /** Geglättete Rüttel-Stärke 0 bis 1 (nur am Boden und schnell). */
  rumbleEase: number;
  /** Geglätteter Bremsversatz 0 bis 1 (Kamera seitlich nach links, Blick bleibt auf der Figur). */
  brakeEase: number;
  /** Ich-Sicht an (Taste C); bleibt über Lift, Zurücksetzen und neuen Start erhalten. */
  firstPerson: boolean;
  /** Ich-Sicht: eigener Maus-Versatz der Blickrichtung (rad) und des Blicks nach unten (rad, positiv = nach unten). */
  fpYaw: number;
  fpPitch: number;
  /** Ich-Sicht, geglättet: Blickrichtung (rad), Augenpunkt als Versatz zur Figur (null = beim nächsten Bild einrasten), Rollwinkel, Geländeneigung (rad). */
  fpHeading: number;
  fpEye: Vec3 | null;
  /** Ich-Sicht: ruhiger Mittelwert des Augenpunkts (Haltung), siehe `FP_EYE_REST_TAU`. */
  fpEyeRest: Vec3 | null;
  fpRoll: number;
  fpSlope: number;
  /** Ich-Sicht: Überblendung in die Verfolgersicht beim Sturz, 0 (Ich-Sicht) bis 1 (Verfolgersicht). */
  fpFall: number;
  /** Ich-Sicht: geglättete Hocke 0 bis 1 (hebt den Blick). */
  fpTuck: number;
}

/** Der Teil des Fahrerzustands, den die Kamera liest. */
export interface ChaseTarget {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx: number;
  readonly vz: number;
  readonly heading: number;
  /** Im Sturz: die Kamera hält ihre Blickrichtung, statt dem Rutschen zu folgen. */
  readonly fallen?: boolean;
  /** Am Boden (für das Rütteln); fehlt = am Boden. */
  readonly grounded?: boolean;
  /** Bremst (S, Pflug); fehlt = nein. */
  readonly braking?: boolean;
  /** Sitzt im Lift (Sessel, Kabine, Bügel); fehlt = nein. */
  readonly seated?: boolean;
  /**
   * Augenpunkt der gezeichneten Figur (Welt, vor dem Gesicht; aus dem Kopfknochen, `view.ts`): die Ich-Sicht sitzt dort und macht
   * jede Bewegung des Kopfes mit (Hocke, Kurvenlage, Sitzen). Fehlt = aus Augenhöhe und Fahrtrichtung geschätzt.
   */
  readonly eye?: Vec3;
  /** Kantwinkel der Ski (rad, positiv = Rechtskurve); fehlt = 0. Die Ich-Sicht neigt sich danach und schaut in die Kurve. */
  readonly edge?: number;
  /** In der Hocke (W bei Tempo); fehlt = nein. */
  readonly tuck?: boolean;
}

/** Exponentielle Glättung: nach `tau` Sekunden sind rund 63 % des Abstands geschafft (unabhängig von der Bildrate). */
function smoothToward(current: number, target: number, dt: number, tau: number): number {
  if (dt <= 0) return current;
  return target + (current - target) * Math.exp(-dt / tau);
}

/** Kürzester Winkelunterschied b − a in (−π, π]. */
export function angleDiff(a: number, b: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/** Bewegt den Winkel `current` in `dt` Sekunden auf `target` zu (kürzester Weg, exponentiell). */
export function smoothAngle(current: number, target: number, dt: number, tau: number): number {
  const diff = angleDiff(current, target);
  return current + diff - smoothToward(diff, 0, dt, tau);
}

/** Neue Kamera; mit `keep` übernimmt sie Abstand und Drehung einer bisherigen (Absetzen nach dem Lift, Zurücksetzen, neuer Start). */
export function createChase(heading: number, keep?: ChaseState | null): ChaseState {
  return {
    heading,
    yawOffset: keep ? keep.yawOffset : 0,
    pitchOffset: keep ? clamp(keep.pitchOffset, MIN_PITCH_OFFSET, MAX_PITCH_OFFSET) : 0,
    distance: keep ? keep.distance : DEFAULT_DISTANCE,
    seatEase: 0,
    speedEase: 0,
    rumbleEase: 0,
    brakeEase: 0,
    firstPerson: keep ? keep.firstPerson : false,
    // Ich-Sicht: Maus-Versatz und Glättung laufen weiter (Absetzen nach dem Lift: Augenhöhe sitzend → stehend kommt weich).
    fpYaw: keep ? keep.fpYaw : 0,
    fpPitch: keep ? keep.fpPitch : 0,
    fpHeading: keep ? keep.fpHeading : heading,
    fpEye: keep && keep.fpEye ? { ...keep.fpEye } : null,
    fpEyeRest: keep && keep.fpEyeRest ? { ...keep.fpEyeRest } : null,
    fpRoll: keep ? keep.fpRoll : 0,
    fpSlope: keep ? keep.fpSlope : 0,
    fpFall: keep ? keep.fpFall : 0,
    fpTuck: keep ? keep.fpTuck : 0,
  };
}

/** Waagerechtes Sichtfeld (Grad) zum senkrechten `verticalDeg` bei Seitenverhältnis `aspect` (Umkehrung von `verticalFov`). */
export function horizontalFov(verticalDeg: number, aspect: number): number {
  const v = (clamp(verticalDeg, 1, 179) * Math.PI) / 180;
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  return (2 * Math.atan(Math.tan(v / 2) * a) * 180) / Math.PI;
}

/**
 * Senkrechtes Sichtfeld (Grad) zum waagerechten `horizontalDeg` bei Seitenverhältnis `aspect` (Breite/Höhe): die Ich-Sicht wird
 * waagerecht eingestellt (wie in Spielen üblich), die Kamera von three.js nimmt den senkrechten Winkel.
 */
export function verticalFov(horizontalDeg: number, aspect: number): number {
  const h = (clamp(horizontalDeg, 1, 179) * Math.PI) / 180;
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  return (2 * Math.atan(Math.tan(h / 2) / a) * 180) / Math.PI;
}

/** Mausrad in der Ich-Sicht: Grad Sichtfeld je Bildpunkt (nach unten = weiter). */
export const FP_FOV_PER_PIXEL = 0.05;

/**
 * Taste C: zwischen Verfolger- und Ich-Sicht wechseln. Beide Ansichten behalten ihre eigene Einstellung (Drehung, Höhenwinkel,
 * Abstand bzw. Blick der Ich-Sicht), nichts springt auf die Grundstellung zurück. Nur der Augenpunkt rastet
 * neu ein. Gibt den neuen Zustand zurück.
 */
export function toggleFirstPerson(chase: ChaseState): boolean {
  chase.firstPerson = !chase.firstPerson;
  if (chase.firstPerson) {
    chase.fpEye = null;
    chase.fpEyeRest = null;
  }
  return chase.firstPerson;
}

/** Waagerechtes Sichtfeld der Ich-Sicht (Grad): Einstellung plus bis `FP_FOV_BOOST_DEG` mit dem geglätteten Tempo. */
export function firstPersonViewAngle(chase: ChaseState, settingDeg: number): number {
  return settingDeg + FP_FOV_BOOST_DEG * clamp(chase.speedEase, 0, 1);
}

/** Augenpunkt als Versatz zur Figur: aus `rider.eye`, sonst geschätzt (Augenhöhe, ein Stück in Blickrichtung). */
export function firstPersonEyeOffset(rider: ChaseTarget): Vec3 {
  if (rider.eye) return { x: rider.eye.x - rider.x, y: rider.eye.y - rider.y, z: rider.eye.z - rider.z };
  return {
    x: Math.cos(rider.heading) * FP_EYE_FORWARD,
    y: rider.seated === true ? FP_EYE_HEIGHT_SEATED : FP_EYE_HEIGHT,
    z: Math.sin(rider.heading) * FP_EYE_FORWARD,
  };
}

/** Fährt der Fahrer selbst am Boden (nicht im Lift, nicht gestürzt, nicht in der Luft)? Nur dann neigt und dreht sich der Blick mit. */
function carving(rider: ChaseTarget): boolean {
  return rider.seated !== true && rider.fallen !== true && rider.grounded !== false;
}

/** Wie stark die Ich-Sicht die Bewegung des Körpers mitmacht (0 bis 1) zur geglätteten Tempo-Stärke: langsam wenig, schnell voll. */
export function firstPersonMotionGain(speedEase: number): number {
  return FP_MOTION_MIN + (1 - FP_MOTION_MIN) * clamp(speedEase, 0, 1);
}

/** Zielwert des Rollwinkels (rad): mit dem Kantwinkel und dem Tempo, gedeckelt; im Lift, Sturz und in der Luft 0. */
export function firstPersonRollTarget(rider: ChaseTarget, gain = 1): number {
  if (!carving(rider)) return 0;
  return clamp(-(rider.edge ?? 0) * FP_ROLL_PER_EDGE * gain, -FP_ROLL_MAX, FP_ROLL_MAX);
}

/** Zielwert der Blickrichtung (rad): Skirichtung plus Blick in die Kurve. */
export function firstPersonHeadingTarget(rider: ChaseTarget): number {
  return rider.heading + (carving(rider) ? clamp(rider.edge ?? 0, -1.2, 1.2) * FP_TURN_LOOK : 0);
}

/** Zielwert der Geländeneigung (rad, negativ = talwärts): Anteil der Hangneigung in Blickrichtung; im Lift und in der Luft 0. */
export function firstPersonSlopeTarget(rider: ChaseTarget, look: number, heightAt: HeightSampler): number {
  if (rider.seated === true || rider.grounded === false) return 0;
  const cx = Math.cos(look);
  const cz = Math.sin(look);
  const ahead = heightAt(rider.x + cx * FP_SLOPE_AHEAD, rider.z + cz * FP_SLOPE_AHEAD);
  const behind = heightAt(rider.x - cx * FP_SLOPE_BEHIND, rider.z - cz * FP_SLOPE_BEHIND);
  const angle = Math.atan2(ahead - behind, FP_SLOPE_AHEAD + FP_SLOPE_BEHIND);
  return clamp(angle * FP_SLOPE_FOLLOW, -FP_SLOPE_MAX, FP_SLOPE_MAX);
}

/** Zielwert der Hocke 0 oder 1 (nur beim Fahren am Boden). */
function tuckTarget(rider: ChaseTarget): number {
  return rider.tuck === true && carving(rider) ? 1 : 0;
}

/** Ein Bild der Ich-Sicht: Augenpunkt, Blickrichtung, Rollen, Geländeneigung und Sturz-Überblendung nachführen (beim ersten Bild einrasten). */
export function advanceFirstPerson(chase: ChaseState, rider: ChaseTarget, dt: number, heightAt?: HeightSampler): void {
  const offset = toBodyFrame(firstPersonEyeOffset(rider), rider.heading);
  const fallTarget = rider.fallen === true ? 1 : 0;
  const gain = firstPersonMotionGain(chase.speedEase);
  if (!chase.fpEye || !chase.fpEyeRest) {
    chase.fpEye = offset;
    chase.fpEyeRest = { ...offset };
    chase.fpHeading = firstPersonHeadingTarget(rider);
    chase.fpRoll = firstPersonRollTarget(rider, gain);
    chase.fpSlope = heightAt ? firstPersonSlopeTarget(rider, chase.fpHeading + chase.fpYaw, heightAt) : 0;
    chase.fpFall = fallTarget;
    chase.fpTuck = tuckTarget(rider);
    return;
  }
  if (!(dt > 0)) return;
  chase.fpEye = leash(
    {
      x: smoothToward(chase.fpEye.x, offset.x, dt, FP_EYE_TAU),
      y: smoothToward(chase.fpEye.y, offset.y, dt, FP_EYE_TAU),
      z: smoothToward(chase.fpEye.z, offset.z, dt, FP_EYE_TAU),
    },
    offset,
  );
  chase.fpEyeRest = leash(
    {
      x: smoothToward(chase.fpEyeRest.x, offset.x, dt, FP_EYE_REST_TAU),
      y: smoothToward(chase.fpEyeRest.y, offset.y, dt, FP_EYE_REST_TAU),
      z: smoothToward(chase.fpEyeRest.z, offset.z, dt, FP_EYE_REST_TAU),
    },
    offset,
  );
  // Im Sturz hält die Ich-Sicht ihre Richtung (der Fahrer rutscht, die Kamera wechselt ohnehin zur Verfolgersicht).
  if (rider.fallen !== true) chase.fpHeading = smoothAngle(chase.fpHeading, firstPersonHeadingTarget(rider), dt, FP_HEADING_TAU);
  chase.fpRoll = smoothToward(chase.fpRoll, firstPersonRollTarget(rider, gain), dt, FP_ROLL_TAU);
  if (heightAt) chase.fpSlope = smoothToward(chase.fpSlope, firstPersonSlopeTarget(rider, chase.fpHeading + chase.fpYaw, heightAt), dt, FP_SLOPE_TAU);
  chase.fpFall = smoothToward(chase.fpFall, fallTarget, dt, FP_FALL_TAU);
  chase.fpTuck = smoothToward(chase.fpTuck, tuckTarget(rider), dt, FP_TUCK_TAU);
  if (chase.fpFall < 1e-3) chase.fpFall = 0;
  else if (chase.fpFall > 1 - 1e-3) chase.fpFall = 1;
}

/** Versatz in den Körperrahmen drehen (x nach vorn in Skirichtung, z nach rechts) bzw. zurück in die Welt. */
function toBodyFrame(v: Vec3, heading: number): Vec3 {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}
function fromBodyFrame(v: Vec3, heading: number): Vec3 {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { x: v.x * c - v.z * s, y: v.y, z: v.x * s + v.z * c };
}

/** Geglätteten Punkt an der Leine halten: waagerecht höchstens `FP_EYE_LEASH_XZ`, senkrecht `FP_EYE_LEASH_Y` vom echten Auge. */
function leash(p: Vec3, eye: Vec3): Vec3 {
  const dx = p.x - eye.x;
  const dz = p.z - eye.z;
  const d = Math.hypot(dx, dz);
  const k = d > FP_EYE_LEASH_XZ ? FP_EYE_LEASH_XZ / d : 1;
  return { x: eye.x + dx * k, y: clamp(p.y, eye.y - FP_EYE_LEASH_Y, eye.y + FP_EYE_LEASH_Y), z: eye.z + dz * k };
}

/**
 * Gezeichneter Augenversatz (Welt): ruhiger Mittelwert plus die schnelle Bewegung mal `firstPersonMotionGain`, beides im
 * Körperrahmen und an der Leine zum echten Auge (null = noch nicht eingerastet).
 */
export function firstPersonDrawnOffset(chase: ChaseState, rider: ChaseTarget): Vec3 | null {
  if (!chase.fpEye || !chase.fpEyeRest) return null;
  const gain = firstPersonMotionGain(chase.speedEase);
  const rest = chase.fpEyeRest;
  const eye = toBodyFrame(firstPersonEyeOffset(rider), rider.heading);
  const drawn = leash(
    {
      x: rest.x + (chase.fpEye.x - rest.x) * gain,
      y: rest.y + (chase.fpEye.y - rest.y) * gain,
      z: rest.z + (chase.fpEye.z - rest.z) * gain,
    },
    eye,
  );
  return fromBodyFrame(drawn, rider.heading);
}

/** Höhenwinkel der Ich-Sicht (rad, negativ = nach unten): Grundneigung + Gelände + Hocke − Ziehen, begrenzt. */
export function firstPersonPitch(chase: ChaseState, seated: boolean): number {
  const base = seated ? FP_BASE_PITCH_SEATED : FP_BASE_PITCH;
  return clamp(base + chase.fpSlope + FP_TUCK_LIFT * clamp(chase.fpTuck, 0, 1) - chase.fpPitch, FP_MIN_PITCH, FP_MAX_PITCH);
}

/**
 * Nackenbeugung der Ich-Sicht (m, Weltmaß, nach vorn in Blickrichtung der Figur): beim Blick nach unten wandert das Auge vor die Brust,
 * wie wenn man den Kopf senkt. Ohne sie liegt das Auge im Stand hinter der Brustvorderseite und sieht von oben auf Schultern und
 * Brust, deren Vorderseite die nahe Ebene aufschneidet (man sah durch die Figur, Beine, Schuhe und Ski fehlten; Fehler 2.5.41).
 */
export const FP_NECK_FORWARD = 0.24;
export function firstPersonNeckForward(pitch: number): number {
  return FP_NECK_FORWARD * smoothstep(-0.35, -1.0, pitch);
}

/**
 * Kamerapose der Ich-Sicht: am geglätteten Augenpunkt, Blick in die geglättete Richtung plus Umsehen per Maus, Neigung = Grundneigung
 * + Gelände − Ziehen (nach unten gezogen = nach unten), dazu der Rollwinkel. Nie unter dem Gelände.
 */
export function firstPersonPose(chase: ChaseState, rider: ChaseTarget, heightAt: HeightSampler): ChasePose {
  const seated = rider.seated === true;
  const offset = firstPersonDrawnOffset(chase, rider) ?? firstPersonEyeOffset(rider);
  const look = (chase.fpEye ? chase.fpHeading : firstPersonHeadingTarget(rider)) + chase.fpYaw;
  const eyeX = rider.x + offset.x;
  const eyeZ = rider.z + offset.z;
  const eyeY = Math.max(rider.y + offset.y, heightAt(eyeX, eyeZ) + MIN_GROUND_CLEARANCE);
  const pitch = firstPersonPitch(chase, seated);
  const reach = 10;
  return {
    position: { x: eyeX, y: eyeY, z: eyeZ },
    target: {
      x: eyeX + Math.cos(look) * Math.cos(pitch) * reach,
      y: eyeY + Math.sin(pitch) * reach,
      z: eyeZ + Math.sin(look) * Math.cos(pitch) * reach,
    },
    roll: chase.fpRoll,
  };
}

/** Unterste Grenze des Höhenwinkel-Versatzes: im Lift tiefer. */
function minPitchOffset(chase: ChaseState): number {
  return chase.seatEase > 0.5 ? SEAT_MIN_PITCH_OFFSET : MIN_PITCH_OFFSET;
}

/**
 * Richtung, in die die Kamera schauen soll: die Bewegungsrichtung, solange man schnell genug und ungefähr in Skirichtung fährt;
 * sonst (Stand, Rückstoß nach einem Stoß) die Skirichtung.
 */
export function desiredHeading(target: ChaseTarget): number {
  const speed = Math.hypot(target.vx, target.vz);
  if (speed < FOLLOW_MIN_SPEED) return target.heading;
  const travel = Math.atan2(target.vz, target.vx);
  return Math.abs(angleDiff(target.heading, travel)) < Math.PI / 2 ? travel : target.heading;
}

/** Zielwert des Bremsversatzes: 1 beim Bremsen mit Tempo über `BRAKE_MIN_SPEED`, sonst 0 (im Sturz 0). */
export function brakeTarget(target: ChaseTarget): number {
  return target.braking === true && target.fallen !== true && Math.hypot(target.vx, target.vz) > BRAKE_MIN_SPEED ? 1 : 0;
}

/**
 * Ein Bild: Blickrichtung und Übergänge nachführen; der freie Versatz bleibt, wie er gezogen wurde. In der Ich-Sicht zusätzlich
 * `advanceFirstPerson` (mit `heightAt` folgt der Blick dem Gelände).
 */
export function advanceChase(chase: ChaseState, target: ChaseTarget, dt: number, heightAt?: HeightSampler): void {
  if (chase.firstPerson) advanceFirstPerson(chase, target, dt, heightAt);
  if (!(dt > 0)) return;
  if (target.fallen !== true) chase.heading = smoothAngle(chase.heading, desiredHeading(target), dt, FOLLOW_TAU);
  const speed = Math.hypot(target.vx, target.vz);
  const effect = speedEffect(speed);
  chase.speedEase = smoothToward(chase.speedEase, effect, dt, SPEED_EASE_TAU);
  chase.rumbleEase = smoothToward(chase.rumbleEase, target.grounded !== false && target.fallen !== true ? effect : 0, dt, RUMBLE_TAU);
  chase.brakeEase = smoothToward(chase.brakeEase, brakeTarget(target), dt, BRAKE_TAU);
  if (chase.brakeEase < 1e-3) chase.brakeEase = 0;
  chase.seatEase = smoothToward(chase.seatEase, target.seated === true ? 1 : 0, dt, SEAT_TAU);
  if (chase.seatEase < 1e-3) chase.seatEase = 0;
  else if (chase.seatEase > 1 - 1e-3) chase.seatEase = 1;
  // Nach dem Lift: ein tiefer gezogener Winkel gleitet auf die Grenze des Fahrens zurück.
  if (!chase.firstPerson && chase.pitchOffset < minPitchOffset(chase)) chase.pitchOffset = smoothToward(chase.pitchOffset, minPitchOffset(chase), dt, SEAT_TAU);
}

/** Mausziehen um (`dx`, `dy`) Bildpunkte: freies Drehen um die Figur. */
export function dragChase(chase: ChaseState, dx: number, dy: number): void {
  if (chase.firstPerson) {
    // Ich-Sicht: eigener Versatz (die Verfolgersicht behält ihren); nach oben wie nach unten gleich weit, nach unten gezogen = nach unten.
    chase.fpYaw = angleDiff(0, chase.fpYaw + dx * DRAG_YAW_PER_PIXEL);
    chase.fpPitch = clamp(chase.fpPitch + dy * DRAG_PITCH_PER_PIXEL, -FP_DRAG_PITCH_MAX, FP_DRAG_PITCH_MAX);
    return;
  }
  chase.yawOffset = angleDiff(0, chase.yawOffset + dx * DRAG_YAW_PER_PIXEL);
  // Die Verfolgersicht nimmt einen tieferen Wert (aus dem Lift) danach weich zurück.
  const low = Math.min(chase.pitchOffset, minPitchOffset(chase));
  chase.pitchOffset = clamp(chase.pitchOffset + dy * DRAG_PITCH_PER_PIXEL, low, MAX_PITCH_OFFSET);
}

/** Bildpunkte eines Mausrad-Ereignisses (`deltaMode` 0 = Bildpunkte, 1 = Zeilen, 2 = Seiten). */
export function wheelPixelsOf(deltaY: number, deltaMode: number): number {
  const factor = deltaMode === 1 ? 16 : deltaMode === 2 ? 100 : 1;
  return clamp(deltaY * factor, -400, 400);
}

/** Mausrad: nach unten (positiv) weiter weg, nach oben näher; `MIN_DISTANCE` bis `MAX_DISTANCE`. */
export function zoomChase(chase: ChaseState, deltaY: number, deltaMode: number): void {
  chase.distance = clamp(chase.distance * Math.exp(wheelPixelsOf(deltaY, deltaMode) * ZOOM_PER_PIXEL), MIN_DISTANCE, MAX_DISTANCE);
}

export interface ChasePose {
  position: Vec3;
  /** Blickpunkt (Figur + `LOOK_HEIGHT`). */
  target: Vec3;
  /** Rollwinkel um die Blickachse (rad, positiv = gegen den Uhrzeigersinn, wie `camera.rotateZ`); fehlt = 0. Nur die Ich-Sicht rollt. */
  roll?: number;
}

/** Kamerapose: auf einer Kugel um den Blickpunkt, in der Höhe nie unter dem Gelände an der Kameraposition. */
export function chasePose(chase: ChaseState, rider: ChaseTarget, heightAt: HeightSampler): ChasePose {
  if (chase.firstPerson) {
    const eye = firstPersonPose(chase, rider, heightAt);
    const fall = clamp(chase.fpFall, 0, 1);
    if (fall <= 0) return eye;
    // Sturz: weich in die Verfolgersicht (kein Blick aus dem Schnee oder aus der Baumkrone), nach dem Aufstehen zurück. Immer die
    // Grundstellung hinter der Figur (nicht der zuletzt gezogene oder gezoomte Stand der Verfolgersicht).
    const neutral: ChaseState = { ...chase, yawOffset: 0, pitchOffset: 0, distance: DEFAULT_DISTANCE };
    const behind = followPose(neutral, rider, heightAt);
    const mix = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + (b.x - a.x) * fall, y: a.y + (b.y - a.y) * fall, z: a.z + (b.z - a.z) * fall });
    return { position: mix(eye.position, behind.position), target: mix(eye.target, behind.target), roll: (eye.roll ?? 0) * (1 - fall) };
  }
  return followPose(chase, rider, heightAt);
}

/** Pose der Verfolgersicht. */
function followPose(chase: ChaseState, rider: ChaseTarget, heightAt: HeightSampler): ChasePose {
  const target: Vec3 = { x: rider.x, y: rider.y + LOOK_HEIGHT, z: rider.z };
  // Bei Standardabstand liegt die Kamera `DEFAULT_HEIGHT` über dem Boden; Abstand und Höhe wachsen gemeinsam (Zoom, Tempo, Bremsen).
  const pull = 1 + (LAG_BACK_MAX * clamp(chase.speedEase, 0, 1) - BRAKE_CLOSER * clamp(chase.brakeEase, 0, 1)) / DEFAULT_DISTANCE;
  const scale = (chase.distance / DEFAULT_DISTANCE) * pull;
  const back = chase.distance * pull;
  const up = (DEFAULT_HEIGHT - LOOK_HEIGHT) * scale;
  const length = Math.hypot(back, up);
  const seat = clamp(chase.seatEase, 0, 1);
  const baseElevation = Math.atan2(up, back) * (1 - seat) + SEAT_ELEVATION * seat;
  const elevation = clamp(baseElevation + chase.pitchOffset, -0.4 + (SEAT_MIN_PITCH_OFFSET + SEAT_ELEVATION + 0.4) * seat, 1.45);
  const look = chase.heading + chase.yawOffset;
  const horizontal = length * Math.cos(elevation);
  // Beim Bremsen seitlich nach links (links der Blickrichtung = (sin, −cos)); der Blickpunkt bleibt die Figur.
  const side = DRIVE_SIDE_OFFSET + BRAKE_SIDE_OFFSET * clamp(chase.brakeEase, 0, 1);
  const x = target.x - Math.cos(look) * horizontal + Math.sin(look) * side;
  const z = target.z - Math.sin(look) * horizontal - Math.cos(look) * side;
  // Am Hang: mindestens `SNOW_HEIGHT` (mit dem Zoom skaliert) über dem Schnee an der Kamera und auf halbem Weg zur Figur; wer die
  // Kamera nach unten zieht (negativer Höhenwinkel), senkt diese Höhe bis auf `MIN_GROUND_CLEARANCE`.
  const snow = Math.max(heightAt(x, z), heightAt((x + target.x) / 2, (z + target.z) / 2));
  const lowered = clamp(1 + chase.pitchOffset / -MIN_PITCH_OFFSET, 0, 1);
  const overSnow = Math.max(MIN_GROUND_CLEARANCE, SNOW_HEIGHT * scale * lowered * (1 - seat));
  const y = Math.max(target.y + length * Math.sin(elevation), snow + overSnow);
  // Der Blick geht ein Stück vor die Figur (mit dem Tempo mehr), die Kamera selbst bleibt hinter der Figur.
  const ahead = LOOK_AHEAD_MIN + (LOOK_AHEAD_MAX - LOOK_AHEAD_MIN) * clamp(chase.speedEase, 0, 1);
  const aimX = target.x + Math.cos(look) * ahead;
  const aimZ = target.z + Math.sin(look) * ahead;
  // Der Blickpunkt folgt dem Gelände voraus (am Hang fällt es ab, am Anstieg steigt es), sonst schaut die Kamera über den Hang hinweg in den Himmel.
  const groundAhead = heightAt(aimX, aimZ) + LOOK_HEIGHT * 0.5;
  const aimed: Vec3 = { x: aimX, y: clamp(groundAhead, target.y - LOOK_DROP_MAX, target.y + LOOK_RISE_MAX), z: aimZ };
  if (seat > 0) {
    // Im Lift: Blick die Liftlinie hinauf, der Blickpunkt liegt so hoch über dem Gelände wie der Sitz (man sieht den Berg).
    const seatX = target.x + Math.cos(look) * SEAT_LOOK_AHEAD;
    const seatZ = target.z + Math.sin(look) * SEAT_LOOK_AHEAD;
    const above = target.y - heightAt(target.x, target.z);
    const seatY = clamp(heightAt(seatX, seatZ) + above, target.y - 4, target.y + SEAT_LOOK_AHEAD);
    // Der eigene Sitz bleibt im Bild: der Blick geht höchstens `SEAT_VIEW_ABOVE` über die Richtung zum Sitz.
    const seatPitch = Math.atan2(target.y - y, Math.hypot(target.x - x, target.z - z));
    const aimDistance = Math.hypot(seatX - x, seatZ - z);
    const seatYLimited = Math.min(seatY, y + Math.tan(Math.min(1.4, seatPitch + SEAT_VIEW_ABOVE)) * aimDistance);
    aimed.x += (seatX - aimed.x) * seat;
    aimed.y += (seatYLimited - aimed.y) * seat;
    aimed.z += (seatZ - aimed.z) * seat;
  }
  return { position: { x, y, z }, target: aimed };
}

/** Stärke des Wacklers nach einem Stoß der Stärke `strength` (m/s): proportional, gedeckelt (m; bei 5 m Kameraabstand höchstens 0,2 m). */
export function shakeAmplitudeFor(strength: number): number {
  return clamp(strength * 0.01, 0, 0.2);
}

/** Wackler klingt exponentiell ab. */
export function decayShake(amplitude: number, dt: number): number {
  const next = smoothToward(amplitude, 0, dt, SHAKE_TAU);
  return next < 1e-3 ? 0 : next;
}

/** Versatz der Kamera durch den Wackler zur Zeit `time` (s); rein, ohne Zufall. */
export function shakeOffset(amplitude: number, time: number): Vec3 {
  return {
    x: Math.sin(time * SHAKE_FREQ_X) * amplitude,
    y: Math.sin(time * SHAKE_FREQ_Y + 1.3) * amplitude,
    z: Math.sin(time * SHAKE_FREQ_Z + 2.1) * amplitude,
  };
}

/** Tempo-Effektstärke 0 bis 1: 0 bis `SPEED_EFFECT_MIN`, dann sanft (smoothstep) bis `SPEED_EFFECT_MAX`. */
export function speedEffect(speed: number): number {
  const x = clamp((speed - SPEED_EFFECT_MIN) / (SPEED_EFFECT_MAX - SPEED_EFFECT_MIN), 0, 1);
  return x * x * (3 - 2 * x);
}

/** Senkrechtes Sichtfeld (Grad): Grundwert plus bis `FOV_BOOST_MAX` mit dem geglätteten Tempo. */
export function fovFor(chase: ChaseState, baseFov: number): number {
  return baseFov + FOV_BOOST_MAX * clamp(chase.speedEase, 0, 1);
}

/** Tempo-Rütteln der Kamera zur Anzeigezeit `time` (s): kleine Schwingung, nur am Boden und schnell; rein, ohne Zufall. */
export function rumbleOffset(chase: ChaseState, time: number): Vec3 {
  const a = RUMBLE_MAX * clamp(chase.rumbleEase, 0, 1);
  return {
    x: Math.sin(time * 71 + 0.7) * a * 0.5,
    y: (Math.sin(time * 83) + 0.6 * Math.sin(time * 37 + 2.2)) * a * 0.6,
    z: Math.sin(time * 59 + 1.1) * a * 0.5,
  };
}
