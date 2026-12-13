// Höhenvereinbarung der Stationen: Das Deck einer Seilbahnstation liegt nur
// wenige Dezimeter über dem ebenen Gelände (Schnee), nicht mehr 2 m bzw. 2,7 m hoch. Gemeinsame Quelle für die Stationsmaße
// (`station-specs.ts`), das Seilprofil (`geometry.ts`, `cable-planning.ts`) und die Geländeherrichtung (`resort/station-leveling.ts`).

/** Höhe des Decks über dem hergerichteten, ebenen Gelände unter der Station (m). Dahinter fällt die Schneerampe zum Boden ab. */
export const STATION_DECK_RISE = 0.35;

/**
 * Sessellifte: so weit liegt das Deck unter dem Sitzpunkt der Fahrlinie (m). Der Sitz schwebt in Kniehöhe über dem Deck, die
 * Skispitzen der sitzenden Figur (0,37 m unter dem Sitzpunkt) bleiben gut 0,1 m über dem Deck. Mit `STATION_DECK_RISE` liegt der
 * Sitzpunkt in der Station 0,85 m über dem Schnee. Steht hier (inzwischen, vorher `station-specs.ts`, dort weiter
 * re-exportiert), weil die Seilhöhe in der Station (`geometry.ts`) daraus folgt und `station-specs.ts` aus `geometry.ts` liest.
 */
export const CHAIR_DECK_DROP = 0.5;
