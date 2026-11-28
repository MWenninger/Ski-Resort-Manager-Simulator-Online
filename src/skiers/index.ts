// Gäste: Ankunft, Wahl von Lift und Piste, Schlange, Fahrt, Abreise (sim.ts, network.ts)
// (Die Darstellung als Instanzen liegt in view.ts; app/modules.ts importiert sie von dort.)
// Öffentliche Schnittstelle des Moduls:
//   createSkiersModule(): SimModule
import type { SimModule } from '../core/game';
import { createSkiersSim } from './sim';

export function createSkiersModule(): SimModule {
  return createSkiersSim();
}

export { pisteCapacity, pisteTypeLoads, pisteUsage, PISTE_TYPE_BUSY, GUESTS_PER_UNIT, PISTE_UNIT_LENGTH, PISTE_UNIT_WIDTH, type PisteUsage, type PisteTypeLoad, type PisteTypeStatus } from './load';
export { destinationsFrom, preferredDifficulties, type Network } from './network';
export { buildExitPlan, exitRest } from './valley-exit';
export { liftsReachableFromFeeders, valleyCheck, type DescentMiss, type StrandedLift, type ValleyCheck } from './reachability';
export { analyzeConnections, connectionsOf, networkFor } from './connections';
export { expectedWait, liftFullMoodLoss } from './sim';
export { LIFT_FULL_MIN_WAIT } from './guest-sim/tuning';
