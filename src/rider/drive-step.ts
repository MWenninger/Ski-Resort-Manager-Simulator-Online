// Ein Bild des Fahrens (rein): Fahrphysik in Teilschritten ≤ 1/120 s, nach jedem Teilschritt die Hindernisse (Bäume, Gebäude,
// Stützen). Die Physik rechnet die Bewegung, `collide` schiebt den Fahrer aus Hindernissen und wirft ihn zurück; danach wird er
// wieder auf die gezeichnete Fläche gelegt. Bei Teilschritten ≤ `MAX_COLLIDE_STEP` (0,28 m bei 34 m/s, weniger als jeder
// Kollisionsradius) tunnelt der Überlappungstest nicht.
import { clamp } from '../core/math';
import { MAX_COLLIDE_STEP } from './obstacle-tuning';
import { collide, type CollideOptions, type ObstacleField } from './obstacles';
import { stepRider, type RiderInput, type RiderState } from './physics';
import { groundNormal, type RiderEnv } from './surface';
import { MAX_FRAME_DT } from './tuning';

/** Ergebnis eines Bildes. */
export interface DriveStepResult {
  /** Stärke des stärksten Stoßes im Bild: Annäherungsgeschwindigkeit senkrecht zum Hindernis (m/s), 0 ohne Stoß. */
  strength: number;
  /** Tag des stärksten Treffers (`TREE_TAG` bei Bäumen), sonst leer. */
  source: string;
}

/**
 * Rechnet ein Bild der Länge `dt` (gedeckelt auf `MAX_FRAME_DT`) und verändert `state`. Deterministisch.
 * `options.ignore` überspringt Hindernisse nach Tag (z. B. die Halle der Station, an der man einsteigt).
 */
export function stepWithObstacles(
  state: RiderState,
  input: RiderInput,
  env: RiderEnv,
  field: ObstacleField,
  dt: number,
  options?: CollideOptions,
): DriveStepResult {
  const frame = clamp(Number.isFinite(dt) ? dt : 0, 0, MAX_FRAME_DT);
  const out: DriveStepResult = { strength: 0, source: '' };
  if (frame <= 0) return out;
  const steps = Math.max(1, Math.ceil(frame / MAX_COLLIDE_STEP - 1e-9));
  const h = frame / steps;
  for (let i = 0; i < steps; i++) {
    stepRider(state, input, env, h);
    const result = collide(field, state, { x: state.vx, z: state.vz }, undefined, options);
    if (result.x !== state.x || result.z !== state.z || result.vx !== state.vx || result.vz !== state.vz) {
      state.x = result.x;
      state.z = result.z;
      state.vx = result.vx;
      state.vz = result.vz;
      if (state.grounded) {
        // Wieder auf die Fläche legen: Höhe neu, senkrechter Anteil aus der Neigung der Fläche (sonst stimmt das Längstempo nicht).
        state.y = env.heightAt(state.x, state.z);
        const n = groundNormal(env.heightAt, state.x, state.z);
        state.vy = -(n.x * state.vx + n.z * state.vz) / n.y;
      }
    }
    if (result.hit && result.strength > out.strength) {
      out.strength = result.strength;
      out.source = result.source;
    }
  }
  return out;
}
