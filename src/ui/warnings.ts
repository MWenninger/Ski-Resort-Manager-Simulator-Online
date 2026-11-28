// Warnungen für das HUD: lange Schlangen, überfüllte Pistenarten, volle Lifte, Aufgeber, kein Zubringer, Unzufriedenheit.
// Reine Funktion des Zustands (und der zuletzt gemeldeten Aufgeber), kein DOM.
import { CONNECTION_RADIUS } from '../core/connect';
import { pisteInAnyGarageRange, totalCats } from '../core/garage';
import { liftName, pisteName } from '../core/names';
import { pisteCondition } from '../core/piste-condition';
import { NUMBER_FORMAT } from '../core/format';
import { formatSignedMoney } from './stats';
import { DIFFICULTY_ADJECTIVES, DIFFICULTY_TITLES } from './text';
import { metersText } from './rule-text';
import { areBedsFull } from '../core/hotel';
import { isParkingFull } from '../core/parking';
import { SKILLS, type GameState, type Id, type Lift, type Piste, type SkillLevel } from '../core/state';
import type { Terrain } from '../core/terrain';
import { descentId, hasDescent, middleSectionId } from '../core/lift-ids';
import { totalLiftUtilization } from '../core/lift-usage';
import {
  analyzeConnections,
  expectedWait,
  LIFT_FULL_MIN_WAIT,
  liftFullMoodLoss,
  liftsReachableFromFeeders,
  networkFor,
  pisteTypeLoads,
  preferredDifficulties,
  valleyCheck,
  type Network,
  type PisteTypeLoad,
  type StrandedLift,
} from '../skiers';

/**
 * Stufen der Warnungen: `bad` = dringend (rot): kein Zubringer, Gäste geben auf, lange Schlangen
 * (über 20 Min.), überfüllte Pistenart, volle Lifte, niedrige Zufriedenheit; `warn` = Hinweis (gelb): Parkplatz voll,
 * nirgends angebunden, Pisten ungepflegt, längere Schlange (10 bis 20 Min.).
 */
export interface Warning {
  text: string;
  /** warn = Hinweis (gelb), bad = dringend (rot) */
  level: 'warn' | 'bad';
}

export interface GiveUpRecord {
  /** Spielzeit */
  time: number;
  reason: 'wait' | 'nothingSuitable';
  /** Können des Gastes; fehlt bei Meldungen ohne Angabe (dann allgemeiner Text). */
  skill?: SkillLevel;
}

/** Wartezeit (Spielsekunden), ab der eine Schlange gemeldet wird. */
export const LONG_QUEUE_SECONDS = 10 * 60;
/** So weit (Spielsekunden) zurück zählen die Aufgeber. */
export const GIVE_UP_WINDOW = 30 * 60;
/** So viele Aufgeber im Zeitfenster lösen eine Warnung aus. */
export const GIVE_UP_WARNING_COUNT = 3;
/** Unter dieser Zufriedenheit wird gewarnt. */
export const LOW_SATISFACTION = 50;
/** Text der Warnung bei niedriger Zufriedenheit: sie sinkt vor allem, wenn alle Lifte voll sind (inzwischen). */
export const LOW_SATISFACTION_TEXT = 'Gäste unzufrieden – baue mehr Liftkapazität';
/** So viele Warnungen sind höchstens gleichzeitig sichtbar, der Rest steht hinter „+ n weitere“. */
export const MAX_VISIBLE_WARNINGS = 3;

const SKILL_LABELS: Record<SkillLevel, string> = { beginner: 'Anfänger', intermediate: 'Fortgeschrittene', expert: 'Experten' };
/** So viele Namen stehen höchstens in einer Verbindungs-Warnung. */
const MAX_NAMES = 2;

/** Meldung „Anfänger finden keine blaue Piste“ samt Handlungsanweisung; `lifts` sind die Lifte, an deren Bergstation es fehlt. */
export function missingPisteText(skill: SkillLevel, lifts: readonly Lift[] = []): string {
  const wanted = preferredDifficulties(skill);
  const adjectives = wanted.map((d) => DIFFICULTY_ADJECTIVES[d]);
  const first = adjectives[0] ?? 'passende';
  const where = lifts.length > 0 && lifts.length <= MAX_NAMES ? `ab der Bergstation von ${lifts.map(liftName).join(' oder ')}` : 'ab einer Bergstation';
  return `${SKILL_LABELS[skill]} finden keine ${adjectives.join(' oder ')} Piste – baue eine ${first} Piste ${where}`;
}

/**
 * Warnung „<Können> finden keine … Piste“ mit dem Grund: Gibt es solche Pisten gar nicht, die bisherige Meldung
 * (missingPisteText). Gibt es sie, aber nur an Liften, die vom Zubringer aus nicht erreichbar sind, nennt der Text
 * diese Lifte; beginnen sie an keiner Bergstation, steht das im Text.
 */
export function skillWarningText(skill: SkillLevel, state: GameState, terrain: Terrain, net: Network = networkFor(state, terrain)): string {
  const wanted = preferredDifficulties(skill);
  const adjectives = wanted.map((d) => DIFFICULTY_ADJECTIVES[d]);
  const lead = `${SKILL_LABELS[skill]} finden keine ${adjectives.join(' oder ')} Piste`;
  const reachable = liftsReachableFromFeeders(terrain, net);
  type Entry = Network['boardable'][number];
  // Einstiege: Lifte und Abschnitte ab der Mittelstation; genannt wird immer der echte Lift, jeder nur einmal.
  const fits = (info: Entry): boolean => [...info.pistes, ...info.middlePistes].some((route) => wanted.includes(route.piste.difficulty));
  const liftsOf = (entries: readonly Entry[]): Lift[] => {
    const ids = new Set(entries.map((info) => info.baseId));
    return net.lifts.filter((info) => ids.has(info.lift.id)).map((info) => info.lift);
  };
  const exists = state.pistes.some((p) => wanted.includes(p.difficulty));
  const reachableEntries = net.boardable.filter((info) => reachable.has(info.lift.id));
  const servedIds = new Set(reachableEntries.filter(fits).map((info) => info.baseId));
  if (!exists || servedIds.size > 0) {
    // Ohne passende Piste bzw. wenn sie erreichbar ist: Lifte nennen, an deren Bergstation sie fehlt (nur erreichbare).
    return missingPisteText(skill, liftsOf(reachableEntries.filter((info) => !servedIds.has(info.baseId))));
  }
  const cut = liftsOf(net.boardable.filter((info) => !reachable.has(info.lift.id) && fits(info)));
  if (cut.length === 0) {
    return `${lead} – keine Piste beginnt an einer Bergstation`;
  }
  const names = nameList(cut.map(liftName));
  const verb = cut.length === 1 ? 'ist' : 'sind';
  return `${lead} – ${names} ${verb} vom Zubringer aus nicht erreichbar`;
}

/** Abhilfe-Text eines Lifts ohne Weg ins Tal: knapp verfehlte Talfahrt mit Zahlen, Piste ins Tal, ggf. Talfahrt erlauben. */
function strandedRemedy(lift: StrandedLift, nameOf: (id: Id) => string): string {
  const parts: string[] = [];
  const miss = lift.miss;
  if (miss?.kind === 'tooHigh') {
    parts.push(`Bergstation ${nameOf(miss.liftId)} ist ${metersText(Math.round(miss.distance))} m entfernt, aber ${metersText(miss.rise)} m höher (erlaubt ${metersText(miss.allowed)} m)`);
  } else if (miss?.kind === 'tooFar') {
    parts.push(`Bergstation ${nameOf(miss.liftId)} ist ${metersText(Math.ceil(miss.distance))} m entfernt (erlaubt ${metersText(miss.allowed)} m)`);
  }
  const allow = lift.allowDescentOf !== undefined ? ` oder erlaube die Talfahrt von ${nameOf(lift.allowDescentOf)}` : '';
  parts.push(`baue eine Piste ins Tal${allow}`);
  return parts.join('; ');
}

/**
 * Warnungen zum Weg ins Tal, je Lift genau ein Zustand: rot „<Lift>: kein Weg ins Tal – <Grund und Abhilfe>“
 * (Lifte mit gleichem Text zusammengefasst), gelb „Kein Pistenweg ins Tal – Gäste fahren mit <Gondel> hinunter“ für die
 * Lifte, die nur über eine Talfahrt ins Tal kommen (genannt, wenn das nicht alle erreichbaren Lifte sind; die Gondel mit der Talfahrt selbst nicht). Ein Lift steht
 * nie in beiden Meldungen.
 */
export function valleyWarnings(
  state: GameState,
  terrain: Terrain,
  net: Network = networkFor(state, terrain),
  descentWaits?: ReadonlyMap<Id, number>,
): Warning[] {
  const check = valleyCheck(terrain, net);
  const nameOf = (id: Id): string => {
    const lift = state.lifts.find((l) => l.id === id);
    return lift ? liftName(lift) : id;
  };
  const names = (ids: readonly Id[]): string => nameList([...new Set(ids)].map(nameOf));
  const warnings: Warning[] = [];
  // Rot: je Abhilfe-Text eine Meldung, die Lifte mit gleichem Text darin zusammen.
  const byRemedy = new Map<string, Id[]>();
  for (const lift of check.strandedLifts) {
    const remedy = strandedRemedy(lift, nameOf);
    byRemedy.set(remedy, [...(byRemedy.get(remedy) ?? []), lift.id]);
  }
  for (const [remedy, ids] of byRemedy) warnings.push({ text: `${names(ids)}: kein Weg ins Tal – ${remedy}`, level: 'bad' });
  // Gelb nur, wenn die Talfahrt wirklich ein Engpass ist (Wartezeit ab `LIFT_FULL_MIN_WAIT`, 3 Min., wie bei „Lifte voll“); ohne Angabe der
  // Wartezeiten (`descentWaits` fehlt, z. B. in Tests) immer.
  const worstWait = descentWaits ? Math.max(0, ...check.descentOnly.map((id) => descentWaits.get(id) ?? 0)) : Infinity;
  if (check.descentOnlyLifts.length > 0 && check.descentOnly.length > 0 && worstWait >= LIFT_FULL_MIN_WAIT) {
    // Ohne Namen nur, wenn alle erreichbaren Lifte betroffen sind (dann gibt es auch keine rote Meldung). Sonst werden die
    // betroffenen Lifte genannt, die Gondeln mit der Talfahrt nur, wenn sonst keiner betroffen ist.
    const all = check.reachableLifts.every((id) => check.descentOnlyLifts.includes(id));
    const others = check.descentOnlyLifts.filter((id) => !check.descentOnly.includes(id));
    const which = all ? '' : ` von ${names(others.length > 0 ? others : check.descentOnlyLifts)}`;
    const queue = Number.isFinite(worstWait) ? ` – lange Schlange an der Talfahrt (${Math.round(worstWait / 60)} Min.), baue eine Piste ins Tal` : '';
    warnings.push({ text: `Kein Pistenweg ins Tal${which} – Gäste fahren mit ${names(check.descentOnly)} hinunter${queue}`, level: 'warn' });
  }
  return warnings;
}

function nameList(names: readonly string[]): string {
  return names.length > MAX_NAMES ? `${names.slice(0, MAX_NAMES).join(', ')} u. a.` : names.join(', ');
}

function pisteLabel(piste: Piste): string {
  return `Piste ${pisteName(piste)}`;
}

/** Warnung für eine überfüllte Pistenart, z. B. „Blaue Pisten überfüllt (130 %): baue weitere blaue Pisten oder einen Lift mit blauer Piste“. */
export function pisteTypeWarningText(type: Pick<PisteTypeLoad, 'difficulty' | 'load'>): string {
  const adjective = DIFFICULTY_ADJECTIVES[type.difficulty];
  return `${DIFFICULTY_TITLES[type.difficulty]} Pisten überfüllt (${Math.round(type.load * 100)} %) – baue mehr ${adjective} Pisten`;
}

/** Warnung „Lifte voll“, wenn die Gesamtauslastung der letzten Stunde die Schwelle erreicht, ab der die Stimmung sinkt. */
export function liftFullWarningText(utilization: number): string {
  return `Lifte voll (${Math.round(utilization * 100)} %) – baue mehr Liftkapazität`;
}

/** Unter diesem mittleren Pistenzustand wird „Pisten ungepflegt“ gemeldet. */
export const UNGROOMED_MEAN = 50;
/** Eine einzelne Piste unter diesem Zustand löst die Warnung ebenfalls aus. */
export const UNGROOMED_SINGLE = 30;

/** Warnung „Pisten ungepflegt“ (null, wenn der Zustand in Ordnung ist); der Text sagt, was fehlt. */
export function pisteCareWarning(state: Pick<GameState, 'pistes' | 'garages'>): Warning | null {
  if (state.pistes.length === 0) return null;
  const conditions = state.pistes.map((piste) => pisteCondition(piste));
  const mean = conditions.reduce((sum, value) => sum + value, 0) / conditions.length;
  if (mean >= UNGROOMED_MEAN && !conditions.some((value) => value < UNGROOMED_SINGLE)) return null;
  const cats = totalCats(state.garages);
  const outOfRange = cats > 0 && state.pistes.some((piste) => pisteCondition(piste) < UNGROOMED_SINGLE + 20 && !pisteInAnyGarageRange(piste, state.garages));
  const tail =
    state.garages.length === 0
      ? 'baue eine Garage und kaufe Raupen'
      : cats === 0
        ? 'kaufe Raupen'
        : outOfRange
          ? 'Pisten außerhalb der Garagen-Reichweite, baue eine Garage in der Nähe'
          : 'zu wenige Raupen';
  return { text: `Pisten ungepflegt – ${tail}`, level: 'warn' };
}

/** Reicht das Konto beim Verlust des letzten Skitags nur noch so viele Tage oder weniger, kommt die Geld-Warnung. */
export const LOW_MONEY_DAYS = 3;

/**
 * Geld-Warnungen: rot im Minus (Bauen ist dann gesperrt), gelb, wenn der letzte abgeschlossene Skitag mit Verlust endete
 * und das Konto nur noch für wenige solche Tage reicht. Ohne abgeschlossenen Tag gibt es keine Prognose.
 */
export function moneyWarnings(state: Pick<GameState, 'economy'>): Warning[] {
  const { balance, dayHistory } = state.economy;
  if (balance < 0) {
    return [{ text: 'Konto im Minus – Bauen ist gesperrt. Nimm in der Bank einen Kredit auf oder verdiene erst Geld', level: 'bad' }];
  }
  const last = dayHistory[dayHistory.length - 1];
  if (!last || last.result >= 0) return [];
  const days = balance / -last.result;
  if (days > LOW_MONEY_DAYS) return [];
  const whole = Math.floor(days);
  const left = whole < 1 ? 'weniger als einen Tag' : `etwa ${whole} ${whole === 1 ? 'Tag' : 'Tage'}`;
  return [{ text: `Der letzte Skitag brachte ${formatSignedMoney(last.result)} – das Konto reicht noch ${left}. Preis prüfen oder Kredit in der Bank`, level: 'warn' }];
}

/** Handlungshinweis der Verbindungs-Warnungen: näher bauen, Gäste wechseln nur im Verbindungsradius. */
export const CLOSER_HINT = `baue näher an die Station (höchstens ${CONNECTION_RADIUS} m)`;

/** Warnungen zu losen Enden (nirgends angebunden), mit „näher an die Station bauen“ als Lösung. */
function connectionWarnings(state: GameState, terrain: Terrain): Warning[] {
  const warnings: Warning[] = [];
  const report = analyzeConnections(state, terrain);
  if (report.unreachableLifts.length > 0) {
    const names = report.unreachableLifts.map(liftName);
    warnings.push({ text: `${nameList(names)} ${names.length === 1 ? 'ist' : 'sind'} nirgends angebunden – ${CLOSER_HINT}`, level: 'warn' });
  }
  const byIssue = (issue: 'start' | 'end' | 'both'): string[] => report.pistes.filter((p) => p.issue === issue).map((p) => pisteLabel(p.piste));
  const both = byIssue('both');
  if (both.length > 0) warnings.push({ text: `${nameList(both)} ${both.length === 1 ? 'ist' : 'sind'} nirgends angebunden – ${CLOSER_HINT}`, level: 'warn' });
  const start = byIssue('start');
  if (start.length > 0) {
    warnings.push({
      text: `${nameList(start)} ${start.length === 1 ? 'hat' : 'haben'} oben keinen Anschluss – Anfang höchstens ${CONNECTION_RADIUS} m neben die Bergstation`,
      level: 'warn',
    });
  }
  const end = byIssue('end');
  if (end.length > 0) {
    warnings.push({
      text: `${nameList(end)} ${end.length === 1 ? 'endet' : 'enden'} im Nichts – bis auf ${CONNECTION_RADIUS} m an eine Talstation oder ins Tal führen`,
      level: 'warn',
    });
  }
  if (report.noExitLifts.length > 0) {
    const names = report.noExitLifts.map(liftName);
    warnings.push({ text: `${nameList(names)} ${names.length === 1 ? 'hat' : 'haben'} oben keine Piste – baue eine ab der Bergstation`, level: 'warn' });
  }
  return warnings;
}

/**
 * Warnungen fürs HUD. Mit `terrain` kommen die Verbindungs-Warnungen (lose Enden) und die Namen der Lifte dazu,
 * an denen für ein Können die Pisten fehlen.
 */
export function computeWarnings(state: GameState, giveUps: readonly GiveUpRecord[], terrain?: Terrain): Warning[] {
  const warnings: Warning[] = [];
  if (!state.lifts.some((lift) => lift.feeder)) {
    warnings.push({
      text: state.lifts.length === 0
        ? 'Kein Lift – baue einen Zubringer-Lift: Talstation im Tal nahe am Parkplatz, sonst kommen keine Gäste'
        : 'Kein Zubringer-Lift – ohne ihn kommen keine Gäste. Baue eine Talstation im Tal nahe am Parkplatz',
      level: 'bad',
    });
  }
  warnings.push(...moneyWarnings(state));
  if (isParkingFull(state)) warnings.push({ text: 'Parkplatz voll – weitere Gäste kommen nicht', level: 'warn' });
  if (areBedsFull(state)) warnings.push({ text: 'Betten voll – weitere Hotelgäste kommen nicht', level: 'warn' });
  if (terrain) warnings.push(...connectionWarnings(state, terrain));
  const queued = new Map<Id, number>();
  for (const guest of state.guests) {
    if (guest.activity.kind === 'queueing') queued.set(guest.activity.liftId, (queued.get(guest.activity.liftId) ?? 0) + 1);
  }
  if (terrain) {
    const descentWaits = new Map<Id, number>();
    for (const lift of state.lifts) {
      if (hasDescent(lift)) descentWaits.set(lift.id, expectedWait(queued.get(descentId(lift.id)) ?? 0, lift.capacityPerMinute));
    }
    warnings.push(...valleyWarnings(state, terrain, undefined, descentWaits));
  }
  let longestWait = 0;
  for (const lift of state.lifts) {
    // Bei einer Gondel mit Mittelstation zählt die längere der beiden Schlangen (Tal und Mitte).
    const waiting = Math.max(queued.get(lift.id) ?? 0, queued.get(middleSectionId(lift.id)) ?? 0);
    const wait = expectedWait(waiting, lift.capacityPerMinute);
    if (waiting > 0) longestWait = Math.max(longestWait, expectedWait(waiting - 1, lift.capacityPerMinute));
    if (wait > LONG_QUEUE_SECONDS) {
      const minutes = Number.isFinite(wait) ? `${Math.round(wait / 60)} Min.` : 'unbegrenzt';
      warnings.push({ text: `Lange Schlange an ${liftName(lift)} (${minutes})`, level: wait > 2 * LONG_QUEUE_SECONDS ? 'bad' : 'warn' });
    }
  }
  // Überfüllt ist eine Pistenart erst, wenn alle ihre Pisten zusammen voll sind (ersetzt inzwischen die Warnung je Piste).
  for (const type of pisteTypeLoads(state.guests, state.pistes)) {
    if (type.status === 'full') warnings.push({ text: pisteTypeWarningText(type), level: 'bad' });
  }
  // Volle Lifte: dieselbe Bedingung wie für den Stimmungsverlust in src/skiers/sim.ts (liftFullMoodLoss).
  const utilization = totalLiftUtilization(state.lifts, state.time);
  if (liftFullMoodLoss(utilization, longestWait) > 0) warnings.push({ text: liftFullWarningText(utilization), level: 'bad' });
  const recent = giveUps.filter((g) => g.time >= state.time - GIVE_UP_WINDOW);
  // Nach Können zusammengefasst: welche Gäste finden welche Pisten nicht.
  const noPiste = recent.filter((g) => g.reason === 'nothingSuitable');
  const net = terrain ? networkFor(state, terrain) : null;
  for (const skill of SKILLS) {
    if (noPiste.filter((g) => g.skill === skill).length < GIVE_UP_WARNING_COUNT) continue;
    warnings.push({ text: terrain && net ? skillWarningText(skill, state, terrain, net) : missingPisteText(skill), level: 'bad' });
  }
  if (noPiste.filter((g) => g.skill === undefined).length >= GIVE_UP_WARNING_COUNT) {
    warnings.push({ text: 'Gäste finden keine passende Piste – baue Pisten ab den Bergstationen', level: 'bad' });
  }
  if (recent.filter((g) => g.reason === 'wait').length >= GIVE_UP_WARNING_COUNT) {
    warnings.push({ text: 'Gäste geben wegen langer Wartezeit auf', level: 'bad' });
  }
  const care = pisteCareWarning(state);
  if (care) warnings.push(care);
  if (state.satisfaction < LOW_SATISFACTION) warnings.push({ text: LOW_SATISFACTION_TEXT, level: 'bad' });
  // Dringende zuerst (stabil sortiert); gekürzt wird erst bei der Anzeige (visibleWarnings).
  return sortWarnings(warnings);
}

/** Dringende (`bad`) vor Hinweisen (`warn`), sonst in der bisherigen Reihenfolge. */
function sortWarnings(warnings: readonly Warning[]): Warning[] {
  return [...warnings.filter((w) => w.level === 'bad'), ...warnings.filter((w) => w.level !== 'bad')];
}

/**
 * Welche Warnungen das HUD zeigt: dringende zuerst, höchstens `max` sichtbar, der Rest als Zähler („+ n weitere“).
 * Aufgeklappt (`expanded`) sind alle sichtbar und `hidden` ist 0.
 */
export function visibleWarnings(all: readonly Warning[], expanded: boolean, max = MAX_VISIBLE_WARNINGS): { shown: Warning[]; hidden: number } {
  const sorted = sortWarnings(all);
  if (expanded || sorted.length <= max) return { shown: sorted, hidden: 0 };
  return { shown: sorted.slice(0, max), hidden: sorted.length - max };
}

/** Text der Zufriedenheit fürs HUD, z. B. „74 %“. */
export function satisfactionText(satisfaction: number): string {
  return `${Math.round(satisfaction)} %`;
}

/** Schwellen der Farbstufen der Zufriedenheit. */
export const SATISFACTION_GOOD = 65;
export const SATISFACTION_OK = 40;

/** Farbstufe der Zufriedenheit: good ab 65, ok ab 40, sonst bad. */
export function satisfactionLevel(satisfaction: number): 'good' | 'ok' | 'bad' {
  return satisfaction >= SATISFACTION_GOOD ? 'good' : satisfaction >= SATISFACTION_OK ? 'ok' : 'bad';
}

/** Text der HUD-Meldung nach der Nachtarbeit der Raupen, z. B. „Raupen haben 3 Pisten präpariert (4.500 m)“. */
export function groomedToastText(pistes: number, meters: number): string {
  return `Raupen haben ${pistes} ${pistes === 1 ? 'Piste' : 'Pisten'} präpariert (${NUMBER_FORMAT.format(Math.round(meters))} m)`;
}
