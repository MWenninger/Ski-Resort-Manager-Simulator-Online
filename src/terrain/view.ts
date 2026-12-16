// Darstellung des Geländes: Low-Poly-Mesh mit Vertex-Farben, Bäume als InstancedMesh,
// Schneisen unter Pisten und Liften; Dunst und Nebel über den Baustein aus atmosphere.ts. Liest den Zustand, schreibt nie hinein.
// Inzwischen nur noch das Zusammenstecken: Boden in ground-render.ts, Wald in forest-render.ts, Kulisse in backdrop.ts.
import type { ViewFactory } from '../app/view';
import { setAtmosphereProfile } from '../render/atmosphere';
import { createQualityMaterial, createSnowMaterial, createSurfaceMaterial } from '../render/surface-material';
import { createBackdrop, touchesMapEdge } from './backdrop';
import { createNearDetail, type NearDetail } from './detail-render';
import { createForest, createForestResources } from './forest-render';
import { createGroundMaterial, TileGrid, type Region } from './ground-render';
import { createForestDensity } from './trees';

export { installProfileShader } from './ground-render';

export const createTerrainView: ViewFactory = (ctx) => {
  const { scene, terrain, game } = ctx;

  // Boden-Material mit Dunst, Talnebel und Randfaktor; Bäume, Bildtafeln und Kulisse haben den Baustein ebenfalls.
  const ground = createGroundMaterial(game);
  const forestResources = createForestResources();
  // Boden der Kulisse: wie der Boden der Karte Lambert auf „niedrig“, sonst Schneematerial (ohne Profil-Shader).
  const backdropGround = createQualityMaterial((kind) =>
    kind === 'standard' ? createSnowMaterial({ vertexColors: true }, 'terrain') : createSurfaceMaterial({ vertexColors: true }),
  );

  // Boden in Kacheln: bei Terraforming (`terrainChanged`) werden nur Kacheln im Änderungsbereich neu gebaut.
  // Wechselt der Fein-Bereich, meldet das Gitter es synchron: Auflagen (Pistenband) setzen ihre Höhen im selben Bild neu.
  // Nahes Detail (G2: Brocken, Büsche) hängt am Boden: seine Höhen folgen der gezeichneten Fläche, auch wenn das Fein-Gelände wechselt.
  let detail: NearDetail | null = null;
  const tiles = new TileGrid(scene, terrain, createForestDensity(terrain, game.state.seed), ground.material, {
    onSurfaceChange: (regions) => {
      ctx.drive.groundChanged(regions);
      detail?.surfaceChanged();
    },
  });

  // Fahrmodus: Physik und Zeichnung fahren auf derselben Fläche (feines Netz um den Fahrer, sonst das 20-m-Netz).
  ctx.drive.setGroundHeight((x, z) => tiles.groundHeightAt(x, z));

  // Kulisse um die Karte (nur Ansicht): Fortsetzung des Berges mit Fernwald.
  const makeBackdrop = () => createBackdrop(scene, terrain, game.state.seed, forestResources.farGeometry, forestResources.backdropMaterial, backdropGround.current);
  let backdrop = makeBackdrop();

  const forest = createForest(ctx, forestResources);
  detail = createNearDetail(ctx, (x, z) => tiles.groundHeightAt(x, z));
  // Entwicklungsserver: Messhilfe für Paket G2 (Fahrer an eine Stelle setzen, Detail ein-/ausschalten); im Build entfällt der Block.
  if (import.meta.env.DEV) {
    const probe = {
      enter: (x: number, z: number, heading: number) => {
        ctx.drive.exit();
        ctx.tools.set('none');
        ctx.drive.enter({ x, z, heading });
      },
      parts: (parts: { rocks?: boolean; bushes?: boolean }) => detail?.setPartsVisible(parts),
      counts: () => detail?.counts(),
      terrain,
      state: () => game.state,
    };
    (window as unknown as { __g2?: typeof probe }).__g2 = probe;
  }

  // Qualitätswechsel zur Laufzeit: Boden und Kulisse bekommen das Material der neuen Stufe, das alte wird freigegeben.
  const offGroundSwap = ground.onSwap((material) => tiles.setMaterial(material));
  const offBackdropSwap = backdropGround.onSwap((material) => backdrop.setGroundMaterial(material));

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
    detail?.invalidate();
  };

  // Höhenprofil (Taste H): Bodenfarben und Höhenlinien über den Schalter im Shader, Bäume per `visible`; nichts wird neu gebaut.
  const applyProfile = (on: boolean): void => {
    ground.profileUniform.value = on ? 1 : 0;
    // Im Höhenprofil schwächerer Dunst (der Randfaktor bleibt voll); läuft auch beim Start, setzt also jede Sitzung neu.
    setAtmosphereProfile(on);
    forest.setTreesVisible(!on);
    backdrop.setTreesVisible(!on);
    detail?.setHidden(on);
  };
  applyProfile(ctx.profile.active);
  const offProfile = ctx.profile.onChange(applyProfile);
  // Im Fahrmodus ist der Höhenprofil-Modus aus und gesperrt (Taste H und Knopf wirkungslos); nach dem Verlassen kommt er nicht zurück.
  ctx.profile.setLocked(ctx.drive.active);
  const offDriveLock = ctx.drive.onChange((active) => ctx.profile.setLocked(active));

  return {
    name: 'terrain',
    update: () => {
      applyTerrainChanges();
      // Feines Netz um den Fahrer (nur im Fahrmodus; baut höchstens eine Kachel je Bild).
      const { x, z } = ctx.drive.telemetry;
      if (ctx.drive.active && x !== null && z !== null) tiles.setFocus(x, z);
      else tiles.clearFocus();
      tiles.update();
      forest.refresh();
      detail?.update();
    },
    dispose: () => {
      ctx.drive.setGroundHeight(null);
      off();
      offProfile();
      offDriveLock();
      ctx.profile.setLocked(false);
      offGroundSwap();
      offBackdropSwap();
      backdrop.dispose();
      tiles.dispose();
      forest.dispose();
      detail?.dispose();
      detail = null;
      if (import.meta.env.DEV) delete (window as unknown as { __g2?: unknown }).__g2;
      ground.dispose();
      backdropGround.dispose();
      forestResources.dispose();
      setAtmosphereProfile(false);
    },
  };
};
