// Zeilen der Info-Fenster (reine Daten, ohne DOM, testbar): Lift, Piste, Garage, Parkplatz, Hotel und Hütte. Das Fenster
// selbst (Knöpfe, Eingaben, Auffrischen) steht in `info-panel.ts`.
import { formatMoney } from '../app/format';
import { GUESTS_PER_CAR, PARKING_FEE, PARKING_MAX_CAPACITY, PARKING_OPERATING_COST_PER_HOUR, parkedCars } from '../core/parking';
import { HOTEL_MAX_BEDS, HOTEL_NIGHT_PRICE, hotelFloors, hotelOperatingCostPerHour, hotelStage, HOTEL_MAX_UPGRADES } from '../core/hotel';
import type { Garage, Guest, Hotel, Hut, Lift, ParkingLot, Piste } from '../core/state';
import { CAT_METERS_PER_NIGHT, GARAGE_CAPACITY, garageDailyCost, garageRadius, garageRadiusShare } from '../core/garage';
import { GARAGE_STEP_PERCENT } from './rule-text';
import type { GarageRow } from './garage-load';
import { conditionLabel, conditionLevel, pisteCondition } from '../core/piste-condition';
import { hutDailyProfit, hutMaxLevel, hutOperatingCostPerHour, hutSeats, hutSpec } from '../core/huts';
import { stayText } from './hut-picker';
import { LIFT_OPERATING_COST_PER_HOUR } from '../core/lifts';
import { boardingsPerHour, maxPerHour, usageLevel, usageText } from '../core/lift-usage';
import { LIFT_TYPE_SPECS } from '../resort';
import { baseLiftId, DESCENT_LIFT_TYPES, descentId, hasDescent, isDescentId } from '../core/lift-ids';
import { polylineLength } from '../core/geometry';
import { expectedWait, pisteCapacity, type PisteUsage } from '../skiers';
import { NUMBER_FORMAT } from '../core/format';
import { conditionRowLevel, DIFFICULTY_NAMES, type InfoLevel } from './text';

export { conditionRowLevel };

/** Eine Zeile der Info-Fenster: Beschriftung, Wert und optional die Ampelstufe der Farbe. */
export interface InfoRow {
  label: string;
  value: string;
  level?: InfoLevel;
}

/** Zeile „Verbunden mit“: Namen der angebundenen Anlagen, höchstens MAX_CONNECTIONS, sonst „…“. */
const MAX_CONNECTIONS = 6;
export function connectionsRow(names: readonly string[]): { label: string; value: string } {
  const shown = names.slice(0, MAX_CONNECTIONS).join(', ');
  return { label: 'Verbunden mit', value: names.length === 0 ? 'nichts' : names.length > MAX_CONNECTIONS ? `${shown} …` : shown };
}

/** Gäste der Talfahrt einer Gondel: in den Kabinen und wartend an der Bergstation. */
export interface DescentCounts {
  riding: number;
  waiting: number;
}

/** Hat der Lift einen Schalter „Talfahrt erlaubt“ (nur Typen aus `DESCENT_LIFT_TYPES`)? */
export function hasDescentSwitch(lift: Pick<Lift, 'type'>): boolean {
  return DESCENT_LIFT_TYPES.includes(lift.type);
}

/**
 * Zählt die Gäste an einem Lift: `queue` = Wartende der Bergfahrt (Tal- und Mittelstation, ohne Talfahrt),
 * `descent` = Fahrende und Wartende der Talfahrt (`<id>:down`).
 */
export function liftGuestCounts(guests: readonly Pick<Guest, 'activity'>[], liftId: string): { queue: number; descent: DescentCounts } {
  let queue = 0;
  const descent: DescentCounts = { riding: 0, waiting: 0 };
  const down = descentId(liftId);
  for (const { activity } of guests) {
    if (activity.kind === 'queueing') {
      if (activity.liftId === down) descent.waiting++;
      else if (!isDescentId(activity.liftId) && baseLiftId(activity.liftId) === liftId) queue++;
    } else if (activity.kind === 'riding' && activity.liftId === down) descent.riding++;
  }
  return { queue, descent };
}

/** Zeile „Talfahrt“ einer Gondel: gesperrt oder Gäste in den Kabinen, Wartende oben und Wartezeit. */
export function descentRow(lift: Lift, counts: DescentCounts): { label: string; value: string } {
  if (!hasDescent(lift)) return { label: 'Talfahrt', value: 'gesperrt' };
  const wait = expectedWait(counts.waiting, lift.capacityPerMinute);
  const waitText = counts.waiting > 0 ? (Number.isFinite(wait) ? `, ca. ${Math.round(wait / 60)} Min. Wartezeit` : ', Wartezeit unbegrenzt') : '';
  return { label: 'Talfahrt', value: `${counts.riding} in Kabinen, ${counts.waiting} warten oben${waitText}` };
}

/** Zeilen eines Lifts (reine Daten, testbar). Bei Gondeln kommt mit `descent` die Zeile „Talfahrt“ dazu. */
export function liftInfoRows(lift: Lift, time: number, queueLength: number, connections: readonly string[] = [], descent?: DescentCounts): InfoRow[] {
  const actual = boardingsPerHour(lift.usage, time);
  const max = maxPerHour(lift);
  const wait = expectedWait(queueLength, lift.capacityPerMinute);
  return [
    { label: 'Typ', value: LIFT_TYPE_SPECS[lift.type].name },
    ...(lift.middle ? [{ label: 'Mittelstation', value: 'ja (Gäste können dort ein- und aussteigen)' }] : []),
    { label: 'Beförderung', value: usageText(actual, max), level: usageLevel(actual, max) },
    { label: 'Kapazität max.', value: `${NUMBER_FORMAT.format(max)} P/h` },
    { label: 'Betrieb', value: `${formatMoney(LIFT_OPERATING_COST_PER_HOUR[lift.type])} / h (nur im Skitag)` },
    { label: 'Schlange', value: `${queueLength} Gäste` },
    { label: 'Wartezeit', value: Number.isFinite(wait) ? `${Math.round(wait / 60)} Min.` : '–' },
    ...(descent && hasDescentSwitch(lift) ? [descentRow(lift, descent)] : []),
    connectionsRow(connections),
  ];
}

/** Zeilen einer Piste (reine Daten, testbar). */
export function pisteInfoRows(piste: Piste, time: number, skiers: number, connections: readonly string[] = [], cats = 0, inGarageRange = true, coveringCats = cats, usage?: PisteUsage): InfoRow[] {
  const length = polylineLength(piste.points);
  // Auslastung des Pistenverbunds (aneinander anschließende Pisten zählen als eine Einheit), sonst der Piste allein.
  const capacity = usage?.capacity ?? pisteCapacity(piste);
  const guests = usage?.guests ?? skiers;
  const joint = usage && usage.parts > 1 ? ` (Verbund aus ${usage.parts} Pisten)` : '';
  const runs = piste.usage ? boardingsPerHour(piste.usage, time) : 0;
  return [
    { label: 'Art', value: `Piste (${DIFFICULTY_NAMES[piste.difficulty]})` },
    { label: 'Länge', value: `${NUMBER_FORMAT.format(length)} m` },
    { label: 'Breite', value: `${NUMBER_FORMAT.format(piste.width)} m` },
    { label: 'Zustand', value: `${NUMBER_FORMAT.format(Math.round(pisteCondition(piste)))} % (${conditionLabel(conditionLevel(pisteCondition(piste)))})`, level: conditionRowLevel(pisteCondition(piste)) },
    { label: 'Pflege', value: cats <= 0 ? 'keine Raupe: Piste wird nicht gepflegt' : inGarageRange ? `${coveringCats} ${coveringCats === 1 ? 'Raupe' : 'Raupen'} präparieren nachts` : 'außerhalb der Garagen-Reichweite: wird nicht gepflegt' },
    { label: 'Fahrten', value: `${NUMBER_FORMAT.format(runs)} / h` },
    { label: 'Auslastung', value: `${guests} / ${NUMBER_FORMAT.format(capacity)} Gäste${joint}`, level: usageLevel(guests, capacity) },
    connectionsRow(connections),
  ];
}

/**
 * Zeilen einer Garage (reine Daten, testbar). Mit `loadRows` (siehe `garageLoadRows` in garage-load.ts) stehen Auslastung,
 * Pflegefläche und Pistenlisten direkt unter den Raupen.
 */
export function garageInfoRows(garage: Garage, loadRows: readonly GarageRow[] = []): GarageRow[] {
  return [
    { label: 'Raupen', value: `${garage.cats} / ${GARAGE_CAPACITY}` },
    ...loadRows,
    { label: 'Radius', value: garage.cats > 0 ? `${NUMBER_FORMAT.format(Math.round(garageRadius(garage.cats)))} m (${Math.round(garageRadiusShare(garage.cats) * 100)} %)` : 'keine Raupe: kein Arbeitsbereich' },
    { label: 'Leistung', value: `${NUMBER_FORMAT.format(garage.cats * CAT_METERS_PER_NIGHT)} Pistenmeter pro Nacht` },
    { label: 'Betrieb', value: `${formatMoney(garageDailyCost([garage]))} / Tag` },
  ];
}

/** Hinweistext im Info-Fenster der Garage. */
export const GARAGE_HINT = `Raupen präparieren nachts die schlechtesten Pisten im Arbeitsradius zuerst (ganze Piste, wenn ein Teil im Radius liegt); jede Raupe vergrößert ihn um ${GARAGE_STEP_PERCENT} %.`;

/** Zeilen des Parkplatzes (reine Daten, testbar). */
export function parkingInfoRows(parking: ParkingLot, guestCount: number): InfoRow[] {
  const cars = parkedCars(guestCount);
  return [
    { label: 'Belegung', value: `${NUMBER_FORMAT.format(cars)} / ${NUMBER_FORMAT.format(parking.capacity)} Plätze`, level: usageLevel(cars, parking.capacity) },
    { label: 'Plätze', value: `${NUMBER_FORMAT.format(parking.capacity)} (max. ${NUMBER_FORMAT.format(PARKING_MAX_CAPACITY)})` },
    { label: 'Gebühr', value: `${formatMoney(PARKING_FEE)} je Auto (${GUESTS_PER_CAR} Gäste)` },
    { label: 'Betrieb', value: `${formatMoney(PARKING_OPERATING_COST_PER_HOUR)} / h (nur im Skitag)` },
  ];
}

/** Zeilen eines Hotels (reine Daten, testbar): `occupied` belegte Betten dieses Hotels, `villageOccupied`/`villageBeds` im ganzen Dorf. */
export function hotelInfoRows(hotel: Hotel, occupied: number, villageOccupied: number, villageBeds: number): InfoRow[] {
  const used = Math.min(occupied, hotel.beds);
  return [
    { label: 'Belegung', value: `${NUMBER_FORMAT.format(used)} / ${NUMBER_FORMAT.format(hotel.beds)} Betten`, level: usageLevel(used, hotel.beds) },
    { label: 'Ausbaustufe', value: `${hotelStage(hotel)} von ${HOTEL_MAX_UPGRADES} (${hotelFloors(hotel)} Stockwerke, max. ${NUMBER_FORMAT.format(HOTEL_MAX_BEDS)} Betten)` },
    { label: 'Übernachtung', value: `${formatMoney(HOTEL_NIGHT_PRICE)} je belegtem Bett (bei Betriebsschluss)` },
    { label: 'Betrieb', value: `${formatMoney(hotelOperatingCostPerHour([hotel]))} / h (nur im Skitag)` },
    { label: 'Dorf gesamt', value: `${NUMBER_FORMAT.format(villageOccupied)} / ${NUMBER_FORMAT.format(villageBeds)} Betten` },
  ];
}

/**
 * Zeilen einer Hütte (reine Daten, testbar): Typ, Belegung der Sitzplätze (`occupied` Gäste kehren gerade ein), bei
 * ausbaubaren Hütten die Stufe, Ausgabe je Gast, Aufenthalt, Betrieb und Gewinn-Richtwert bei voller Hütte.
 */
export function hutInfoRows(hut: Pick<Hut, 'type' | 'level'>, occupied: number): InfoRow[] {
  const spec = hutSpec(hut.type);
  const seats = hutSeats(hut.type, hut.level);
  const used = Math.min(occupied, seats);
  const maxLevel = hutMaxLevel(hut.type);
  const rows: InfoRow[] = [
    { label: 'Typ', value: spec.name },
    { label: 'Belegung', value: `${NUMBER_FORMAT.format(used)} / ${NUMBER_FORMAT.format(seats)} Plätze`, level: usageLevel(used, seats) },
  ];
  if (maxLevel > 1) rows.push({ label: 'Ausbaustufe', value: `${hut.level} von ${maxLevel} (max. ${NUMBER_FORMAT.format(hutSeats(hut.type, maxLevel))} Plätze)` });
  rows.push(
    { label: 'Ausgabe je Gast', value: formatMoney(spec.spend) },
    { label: 'Aufenthalt', value: stayText(hut.type) },
    { label: 'Betrieb', value: `${formatMoney(hutOperatingCostPerHour(hut.type, hut.level))} / h (nur im Skitag)` },
    { label: 'Gewinn', value: `bis zu ${formatMoney(hutDailyProfit(hut.type, hut.level))} / Tag bei voller Hütte` },
  );
  return rows;
}
