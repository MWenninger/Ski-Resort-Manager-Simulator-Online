// Gemeinsame Zahlenformate im deutschen Format, rein und ohne DOM. Die Formate sind dieselben wie die früheren
// lokalen `Intl.NumberFormat`-Konstanten; die Texte ändern sich dadurch nicht.

/** Ganze Zahlen mit Tausenderpunkt, ohne Nachkommastellen: „1.250“. */
export const NUMBER_FORMAT = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

/** Euro ohne Nachkommastellen, deutsches Format: „1.250.000 €“. */
export function formatMoney(euro: number): string {
  return `${(Math.round(euro) + 0).toLocaleString('de-DE')} €`;
}
