// Render-Statistik: rein rechnende Aufschlüsselung der Szene nach Gruppen. Die Szene wird vorher
// (in `app/dev-hooks.ts`) in eine einfache Objektbeschreibung `NodeInfo` übersetzt; hier steht nur die Zuordnung zu Gruppen und
// die Summenbildung, damit sie ohne three.js und DOM testbar ist. Nur für Messungen, nicht Teil des Spiels.

export type NodeKind = 'group' | 'mesh' | 'instanced' | 'points' | 'lines' | 'other';

/** Beschreibung eines Szenenobjekts (ein Knoten des Szenenbaums). */
export interface NodeInfo {
  readonly name: string;
  readonly kind: NodeKind;
  /** Eigenes Sichtbarkeits-Flag; ein unsichtbarer Knoten nimmt seinen ganzen Teilbaum aus dem Bild. */
  readonly visible: boolean;
  /** Liegt das Objekt im Sichtkegel der Kamera (oder wird nicht aussortiert)? */
  readonly inFrustum: boolean;
  readonly castShadow: boolean;
  /** Dreiecke je Instanz (Mesh: Index/3 bzw. Eckpunkte/3). */
  readonly triangles: number;
  /** Punkte (Points) bzw. Eckpunkte (Linien) je Instanz. */
  readonly vertices: number;
  /** Instanzen (1 bei einfachem Mesh; `InstancedMesh.count`). */
  readonly instances: number;
  /** Zeichenaufrufe je Bild für dieses Objekt (1; bei Materialfeldern mit Gruppen mehrere). */
  readonly draws: number;
  readonly children: readonly NodeInfo[];
}

/** Summen einer Gruppe. Dreiecke zählen nur sichtbare Objekte im Sichtkegel (`triangles`), `trianglesAll` alle sichtbaren. */
export interface GroupStat {
  /** Sichtbare Objekte mit Geometrie (Meshes, Instanz-Meshes, Punkte, Linien). */
  objects: number;
  /** Davon im Sichtkegel (so viele Zeichenaufrufe-Verursacher gibt es; ohne Schattenlauf). */
  drawn: number;
  /** Geschätzte Zeichenaufrufe des Hauptbilds (ohne Schattenlauf). */
  drawCalls: number;
  /** Instanzen der gezeichneten Objekte (einfache Meshes zählen 1). */
  instances: number;
  /** Dreiecke der gezeichneten Objekte (Dreiecke je Instanz mal Instanzen). */
  triangles: number;
  /** Dreiecke aller sichtbaren Objekte, auch außerhalb des Sichtkegels. */
  trianglesAll: number;
  /** Punkte und Linien-Eckpunkte der gezeichneten Objekte. */
  vertices: number;
  /** Objekte, die Schatten werfen, und ihre Dreiecke (Obergrenze für den Schattenlauf). */
  casters: number;
  casterTriangles: number;
}

export interface ObjectStat {
  readonly path: string;
  readonly group: string;
  readonly kind: NodeKind;
  readonly instances: number;
  readonly triangles: number;
  readonly drawn: boolean;
}

export interface SceneBreakdown {
  /** Je Gruppe die Summen, absteigend nach Dreiecken. */
  readonly groups: Readonly<Record<string, GroupStat>>;
  readonly total: GroupStat;
  /** Die schwersten Einzelobjekte (nach Dreiecken, gezeichnet vor ungezeichnet). */
  readonly top: readonly ObjectStat[];
  /** Knoten mit `visible = false` (samt ihrer Teilbäume nicht gezählt). */
  readonly hiddenNodes: number;
}

/** Anzahl der Einträge in `SceneBreakdown.top`. */
export const TOP_OBJECTS = 15;

/** Regeln der Gruppenzuordnung: der erste Pfadname (von der Wurzel her), der auf ein Muster passt, bestimmt die Gruppe. */
const GROUP_RULES: readonly (readonly [RegExp, string])[] = [
  [/^terrain-ground/, 'gelaende'],
  [/^terrain-trees/, 'wald'],
  [/^terrain-backdrop-trees/, 'kulisse-wald'],
  [/^terrain-backdrop/, 'kulisse'],
  [/^(?:lift-|cables$)/, 'lifte'],
  [/^piste-/, 'pisten'],
  // Die grauen Vorschau-Gebäude des Bau-Werkzeugs heißen `hut-ghost` usw.: vor den echten Gebäuden einordnen.
  [/-ghost$/, 'werkzeug'],
  [/^(?:hut|garage|hotel)-/, 'gebaeude'],
  [/^parking/, 'parkplatz'],
  [/^village/, 'dorf'],
  [/^connection-lines/, 'verbindungen'],
  [/^guests/, 'gaeste'],
  [/^rider/, 'fahrer'],
  [/^(?:tool-|camera-)/, 'werkzeug'],
  [/^sky-dome/, 'himmel'],
];

/** Gruppe eines Objekts nach seinem Pfad (Namen von der Szenenwurzel abwärts, ohne die Wurzel). Ohne Treffer: erster Name oder `(ohne Namen)`. */
export function groupOf(path: readonly string[]): string {
  for (const name of path) {
    for (const [pattern, group] of GROUP_RULES) if (pattern.test(name)) return group;
  }
  const first = path.find((name) => name !== '');
  return first ?? '(ohne Namen)';
}

function emptyStat(): GroupStat {
  return { objects: 0, drawn: 0, drawCalls: 0, instances: 0, triangles: 0, trianglesAll: 0, vertices: 0, casters: 0, casterTriangles: 0 };
}

function addTo(stat: GroupStat, node: NodeInfo): void {
  const instances = Math.max(1, node.instances);
  const allTriangles = node.triangles * instances;
  stat.objects += 1;
  stat.trianglesAll += allTriangles;
  if (node.castShadow) {
    stat.casters += 1;
    stat.casterTriangles += allTriangles;
  }
  if (!node.inFrustum) return;
  stat.drawn += 1;
  stat.drawCalls += Math.max(1, node.draws);
  stat.instances += instances;
  stat.triangles += allTriangles;
  stat.vertices += node.vertices * instances;
}

/** Hat der Knoten etwas Zeichenbares (Geometrie)? Gruppen und Sonstiges zählen nicht. */
function isDrawable(node: NodeInfo): boolean {
  return node.kind === 'mesh' || node.kind === 'instanced' || node.kind === 'points' || node.kind === 'lines';
}

/** Schlüsselt den Szenenbaum nach Gruppen auf. `root` ist die Szene selbst (ihr Name gehört nicht zum Pfad). */
export function summarizeScene(root: NodeInfo, topCount: number = TOP_OBJECTS): SceneBreakdown {
  const groups = new Map<string, GroupStat>();
  const total = emptyStat();
  const objects: ObjectStat[] = [];
  let hiddenNodes = 0;

  const visit = (node: NodeInfo, path: readonly string[]): void => {
    if (!node.visible) {
      hiddenNodes++;
      return;
    }
    if (isDrawable(node)) {
      const group = groupOf(path);
      let stat = groups.get(group);
      if (!stat) {
        stat = emptyStat();
        groups.set(group, stat);
      }
      addTo(stat, node);
      addTo(total, node);
      objects.push({
        path: path.map((name) => name || '(unbenannt)').join('/'),
        group,
        kind: node.kind,
        instances: Math.max(1, node.instances),
        triangles: node.triangles * Math.max(1, node.instances),
        drawn: node.inFrustum,
      });
    }
    for (const child of node.children) visit(child, [...path, child.name]);
  };
  for (const child of root.children) visit(child, [child.name]);

  const sorted = [...groups.entries()].sort((a, b) => b[1].triangles - a[1].triangles || a[0].localeCompare(b[0]));
  const top = objects
    .sort((a, b) => Number(b.drawn) - Number(a.drawn) || b.triangles - a.triangles || a.path.localeCompare(b.path))
    .slice(0, topCount);
  return { groups: Object.fromEntries(sorted), total, top, hiddenNodes };
}
