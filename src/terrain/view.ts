// Darstellung des Geländes: Low-Poly-Mesh mit Vertex-Farben, Bäume als InstancedMesh,
// Schneisen unter Pisten und Liften; Dunst und Nebel über den Baustein aus atmosphere.ts. Liest den Zustand, schreibt nie hinein.
// Inzwischen nur noch das Zusammenstecken: Boden in ground-render.ts, Wald in forest-render.ts, Kulisse in backdrop.ts.
import type { ViewFactory } from '../app/view';
import { setAtmosphereProfile } from '../render/atmosphere';
import { createBackdrop, touchesMapEdge } from './backdrop';
import { createForest, createForestResources } from './forest-render';
import { createGroundMaterial, TileGrid, type Region } from './ground-render';
import { createForestDensity } from './trees';

export { installProfileShader } from './ground-render';

export const createTerrainView: ViewFactory = (ctx) => {
  const { scene, terrain, game } = ctx;

  // Boden-Material mit Dunst, Talnebel und Randfaktor; Bäume, Bildtafeln und Kulisse haben den Baustein ebenfalls.
  const ground = createGroundMaterial(game);
  const forestResources = createForestResources();

  // Boden in Kacheln: bei Terraforming (`terrainChanged`) werden nur Kacheln im Änderungsbereich neu gebaut.
  const tiles = new TileGrid(scene, terrain, createForestDensity(terrain, game.state.seed), ground.material);

  // Kulisse um die Karte (nur Ansicht): Fortsetzung des Berges mit Fernwald.
  const makeBackdrop = () => createBackdrop(scene, terrain, game.state.seed, forestResources.farGeometry, forestResources.backdropMaterial);
  let backdrop = makeBackdrop();

  const forest = createForest(ctx, forestResources);

  // Änderungsbereiche seit dem letzten Bild; Revisionswechsel ohne Ereignis baut alles neu.
  let pending: Region[] = [];
  let drawnRevision = terrain.revision;
  const off = game.events.on('terrainChanged', (event) => pending.push(event.bounds));

  const applyTerrainChanges = (): void => {
    if (drawnRevision === terrain.revision) return;
    drawnRevision = terrain.revision;
    const halfX = terrain.width / 2;
    const halfZ = terrain.depth / 2;
    const regions = pending.length > 0 ? pending : [{ x0: -halfX, z0: -halfZ, x1: halfX, z1: halfZ }];
    pending = [];
    tiles.rebuild(regions);
    // Die Kulisse wächst aus der Randhöhe der Karte: nur bei Änderungen am Rand neu aufbauen.
    if (touchesMapEdge(terrain, regions)) {
      const treesVisible = !ctx.profile.active;
      backdrop.dispose();
      backdrop = makeBackdrop();
      backdrop.setTreesVisible(treesVisible);
    }
    forest.applyRegions(regions);
  };

  // Höhenprofil (Taste H): Bodenfarben und Höhenlinien über den Schalter im Shader, Bäume per `visible`; nichts wird neu gebaut.
  const applyProfile = (on: boolean): void => {
    ground.profileUniform.value = on ? 1 : 0;
    // Im Höhenprofil schwächerer Dunst (der Randfaktor bleibt voll); läuft auch beim Start, setzt also jede Sitzung neu.
    setAtmosphereProfile(on);
    forest.setTreesVisible(!on);
    backdrop.setTreesVisible(!on);
  };
  applyProfile(ctx.profile.active);
  const offProfile = ctx.profile.onChange(applyProfile);

  return {
    name: 'terrain',
    update: () => {
      applyTerrainChanges();
      forest.refresh();
    },
    dispose: () => {
      off();
      offProfile();
      backdrop.dispose();
      tiles.dispose();
      forest.dispose();
      ground.dispose();
      forestResources.dispose();
      setAtmosphereProfile(false);
    },
  };
};
