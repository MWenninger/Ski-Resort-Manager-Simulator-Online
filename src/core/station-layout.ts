// Maße, Anstell-Zone, Koordinaten und Ausstiegsrampe der Liftstationen. Inzwischen aufgeteilt;
// diese Datei führt nur noch die Re-Exporte, damit die bisherigen Importe unverändert bleiben:
//   station-specs.ts  Stationsmaße, Seilversatz, Einstiegslinie (`STATION_SPECS`, `CABLE_OFFSET`, `LOAD_ALONG`, …)
//   queue-zone.ts     Anstell-Zone vor Tal- und Mittelstation (Weg, Plätze, Umriss)
//   station-frame.ts  Stationskoordinaten in Weltkoordinaten (`stationFrame`, `toWorld`, `toWorldDir`)
//   exit-ramp.ts      Ausstieg an der Bergstation (Öffnung, Podest, Rampe)
export * from './station-specs';
export * from './queue-zone';
export * from './station-frame';
export * from './exit-ramp';
