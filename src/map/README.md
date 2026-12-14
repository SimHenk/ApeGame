# Map module (`src/map/`)

The 1v1 map "Jungle River": a 240 x 240 jungle split by a winding river with sandy beaches.
The two sides are hand-shaped and NOT mirrored, but each base gets the same guaranteed starting resources.

- **Player 0 (SW, 52, 56):** coastal base, ocean bay behind it.
- **Player 1 (NE, 186, 176):** base on a slightly higher plateau with a lake to the east and a rocky ridge to the north.
- **River:** springs from the big NW mountains and winds to the SE map edge. Four shallow **fords** at uneven spots are walkable.
- **Jungle:** noise-based jungle plus patches placed around the map. `isForest()` marks them (apes hide units here).
- **Resources:** trees and palms (wood), boulders (stone), berry bushes, boars and turtles (food).
  Every base has stone, berries, wood and a boar herd within ~22 to 30 units, each in a different direction.
  More stone sits at the mountain feet, on the hills and near the fords.
- **Look:** smooth-shaded 2 m ground grid with soft colour patches and a subtle tiling texture
  (`src/style/textures.ts`). Gameplay heights are interpolated on the same 2 m grid so units stand on the visible ground.

## Use

```ts
import { generateMap } from './map';
import { createMapMeshes } from './map/render';

const map = generateMap({ seed: 1 });          // pure data, no Babylon
const view = createMapMeshes(scene, map);      // ground, water, trees, rocks, bushes, animals

map.heightAt(x, z);            // ground Y
map.isWalkable(x, z);          // land or ford, not too steep, not inside a tree/rock
map.isBuildable(x, z, radius); // dry, flat, free of resources (game tracks buildings itself)
map.isForest(x, z);            // jungle cell
map.nearestResource('tree', x, z);
map.takeResource(id, 10);      // returns amount taken; at 0 the resource disappears
map.onResourceDepleted((r) => ...); // returns an unsubscribe function
map.walkableGrid;              // Uint8Array size*size, index = cz * size + cx, for pathfinding
```

Coordinates: Y-up, x and z run from 0 to `map.size` (240), 1 unit ~ 1 meter, cell size 1.
`view.ground` is the mesh to pick for ground clicks.

## Preview

With the Vite dev server running, open `/src/map/demo.html` (add `?seed=2` for another variation).
Hover shows height/terrain/walkable info; click near a tree or rock to gather 50 from it.
