// Texte zum Andrang (Gäste pro Stunde) für die HUD-Karte und das Bilanz-Fenster. Reine Funktionen ohne DOM:
// Sie machen aus `arrivalsLimits` (src/economy/demand.ts) die Zeile „Andrang begrenzt durch …“ samt Abhilfe-Hinweis
// und die Tabellenzeilen. Die Sichtbarkeitsregel steht hier: Die Zeile erscheint nur, wenn etwas bremst.
import { LODGING_PERCENT } from './rule-text';
import type { ArrivalsLimiter, ArrivalsLimits, DemandFactorKey } from '../economy/demand';

/** Kurzname der Bremse (Wert der HUD-Zeile). */
export const LIMITER_LABEL: Readonly<Record<ArrivalsLimiter, string>> = {
  noFeeder: 'kein Zubringer-Lift',
  lift: 'Liftkapazität',
  piste: 'Pistenlänge',
  feeder: 'Zubringer-Lift',
  parking: 'Parkplatz',
  beds: 'Betten',
  max: 'Höchstandrang',
  variety: 'Pistenvielfalt',
  price: 'Ticketpreis',
  satisfaction: 'Zufriedenheit',
  condition: 'Pistenpflege',
};

/** Ein Satz zur Abhilfe (Tooltip). */
export const LIMITER_HINT: Readonly<Record<ArrivalsLimiter, string>> = {
  noFeeder: 'Einen Zubringer-Lift im Tal bauen (Talstation nahe am Parkplatz).',
  lift: 'Mehr oder leistungsfähigere Lifte bauen.',
  piste: 'Mehr Pistenmeter an die Lifte anbinden oder breitere Pisten bauen.',
  feeder: 'Den Zubringer-Lift ausbauen oder einen weiteren Zubringer bauen.',
  parking: 'Den Parkplatz ausbauen.',
  beds: `Hotels im Dorf ausbauen oder weitere Hotels bauen: rund ${LODGING_PERCENT} % der Gäste übernachten und brauchen ein Bett.`,
  max: 'Der Höchstandrang des Spiels ist erreicht; mehr Gäste kommen nicht.',
  variety: 'Pisten aller Schwierigkeiten bauen (etwa 40 % blau, 40 % rot, 20 % schwarz).',
  price: 'Den Ticketpreis senken.',
  satisfaction: 'Schlangen und volle Lifte vermeiden: mehr Liftkapazität bauen.',
  condition: 'Pisten besser pflegen (Garage mit Raupen).',
};

export interface ArrivalsLine {
  /** Zeile anzeigen? Nur wenn etwas den Andrang bremst. */
  visible: boolean;
  /** Beschriftung, z. B. „Andrang: 144 Gäste/Std. begrenzt durch“. */
  label: string;
  /** Grund, höchstens zwei Bremsen, z. B. „Pistenlänge, Ticketpreis“. */
  value: string;
  /** Tooltip: alle Bremsen mit Abhilfe, je Zeile eine. */
  title: string;
}

/** HUD-Zeile zum Andrang; `visible` ist false, wenn nichts deutlich begrenzt (leere Texte). */
export function arrivalsLine(limits: ArrivalsLimits): ArrivalsLine {
  const { limiters } = limits;
  if (limiters.length === 0) return { visible: false, label: '', value: '', title: '' };
  const value = limiters.slice(0, 2).map((l) => LIMITER_LABEL[l]).join(', ');
  const title = limiters.map((l) => `${LIMITER_LABEL[l]}: ${LIMITER_HINT[l]}`).join('\n');
  return { visible: true, label: `Andrang: ${Math.round(limits.target)} Gäste/Std. begrenzt durch`, value, title };
}

const FACTOR_LABEL: Readonly<Record<DemandFactorKey, string>> = {
  variety: 'Faktor Pistenvielfalt',
  price: 'Faktor Ticketpreis',
  satisfaction: 'Faktor Zufriedenheit',
  condition: 'Faktor Pistenpflege',
  difficulty: 'Faktor Schwierigkeitsgrad',
};

export interface ArrivalsRow {
  label: string;
  value: string;
  /** Diese Zeile ist die Bremse (im Fenster hervorgehoben). */
  limiting: boolean;
}

/** Zahl mit Komma und zwei Stellen, z. B. „×0,88“. */
export function formatFactor(factor: number): string {
  return `×${factor.toFixed(2).replace('.', ',')}`;
}

function perHour(value: number): string {
  return Number.isFinite(value) ? `${Math.round(value).toLocaleString('de-DE')}/Std.` : '–';
}

/** Zeilen des Abschnitts „Andrang“ im Bilanz-Fenster in Rechenreihenfolge; Ergebniszeile liefert `arrivalsResult`. */
export function arrivalsRows(limits: ArrivalsLimits): ArrivalsRow[] {
  const is = (l: ArrivalsLimiter): boolean => limits.limiters.includes(l);
  const rows: ArrivalsRow[] = [
    { label: 'Liftkapazität', value: perHour(limits.liftLimit), limiting: is('lift') },
    { label: 'Pistenlänge (angebunden)', value: perHour(limits.pisteLimit), limiting: is('piste') },
    { label: 'Zubringer-Lift', value: perHour(limits.feederLimit), limiting: is('feeder') || is('noFeeder') },
  ];
  for (const key of ['variety', 'price', 'satisfaction', 'condition', 'difficulty'] as const) {
    rows.push({ label: FACTOR_LABEL[key], value: formatFactor(limits.factors[key]), limiting: key !== 'difficulty' && is(key) });
  }
  rows.push(
    { label: Number.isFinite(limits.bedsLimit) ? 'Parkplatz (Tagesgäste)' : 'Parkplatz', value: Number.isFinite(limits.parkingLimit) ? perHour(limits.parkingLimit) : 'kein Parkplatz', limiting: is('parking') },
    ...(Number.isFinite(limits.bedsLimit) ? [{ label: 'Betten (Hotelgäste)', value: perHour(limits.bedsLimit), limiting: is('beds') }] : []),
    { label: 'Höchstandrang', value: perHour(limits.maxLimit), limiting: is('max') },
  );
  return rows;
}

/** Ergebniszeile: der Zielwert. */
export function arrivalsResult(limits: ArrivalsLimits): string {
  return perHour(limits.target);
}
