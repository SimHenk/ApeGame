import type { Scene } from '@babylonjs/core';
import { GameMap, generateMap } from '../map';
import { createMapMeshes } from '../map/render';
import type { MapData, MapProvider, MapView } from './mapTypes';

/** Adapter for the "Jungle River" map from src/map. */
export const jungleMapProvider: MapProvider = {
  generate: (seed) => generateMap({ seed }),
  render(scene: Scene, map: MapData): MapView {
    const view = createMapMeshes(scene, map as GameMap);
    return {
      ground: view.ground,
      // the map view hides depleted resources by itself
      removeResource: () => {},
      updateResource: (id, fill) => view.updateResource(Number(id), fill),
    };
  },
};
