// Lifte und Pisten: Regeln und Kommandos (Simulation) sowie ihre Darstellung.
//   createResortModule(): SimModule – Handler für buildLift, upgradeLift, setFeeder, setDescent, buildPiste, editPiste, buildHut, upgradeHut, buildGarage, buildHotel, upgradeHotel, buyCat, sellCat, terraform, buyLand, upgradeParking, renameObject, demolish, undoLastBuild;
//                                     zählt Einstiege je Lift (Lift.usage, siehe usage.ts)
// Die Darstellung (createResortView, createPisteOverloadView, createLiftUsageView) liegt in view.ts; app/modules.ts importiert sie von dort.
// Regeln und Kosten stehen in rules.ts, die Handler in handlers.ts, die Darstellung in view.ts.
import type { SimModule } from '../core/game';
import { createLiftUsage } from '../core/state';
import {
  buildGarageHandler,
  buildHotelHandler,
  buildHutHandler,
  buildLiftHandler,
  buildPisteHandler,
  buyCatHandler,
  demolishHandler,
  editPisteHandler,
  renameObjectHandler,
  sellCatHandler,
  setFeederHandler,
  setDescentHandler,
  terraformHandler,
  upgradeHotelHandler,
  upgradeHutHandler,
  upgradeLiftHandler,
  upgradeParkingHandler,
} from './handlers';
import { buyLandHandler } from './land';
import { createUndo } from './undo';
import { recordBoarding } from '../core/lift-usage';

export function createResortModule(): SimModule {
  // Rückgängig: merkt sich im Speicher (nicht im Zustand) die letzte Bauaktion.
  const undo = createUndo();
  return {
    onCommand: undo.onCommand,
    name: 'resort',
    init(ctx) {
      ctx.events.on('guestBoardedLift', (event) => {
        const lift = ctx.state.lifts.find((l) => l.id === event.liftId);
        if (lift) recordBoarding(lift.usage, ctx.state.time);
      });
      // Abfahrten je Piste zählen (für „Fahrten/h“); Pisten aus älteren Spielständen bekommen die Zählung ab jetzt.
      ctx.events.on('guestFinishedRun', (event) => {
        const piste = ctx.state.pistes.find((p) => p.id === event.pisteId);
        if (!piste) return;
        piste.usage ??= createLiftUsage(ctx.state.time);
        recordBoarding(piste.usage, ctx.state.time);
      });
    },
    handlers: [buildGarageHandler, buildHotelHandler, upgradeHotelHandler, buyCatHandler, sellCatHandler, buildHutHandler, upgradeHutHandler, buildLiftHandler, upgradeLiftHandler, setFeederHandler, setDescentHandler, buildPisteHandler, editPisteHandler, demolishHandler, upgradeParkingHandler, renameObjectHandler, terraformHandler, buyLandHandler, undo.handler],
  };
}

export { BUILDABLE_LIFT_TYPES, LIFT_TYPE_SPECS, MIDDLE_STATION_COST, type LiftTypeSpec } from './rules';
