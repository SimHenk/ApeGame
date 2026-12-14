# Map module (`src/map/`)

The 1v1 map "Jungle River": a low-poly 3D jungle split by a river with sandy beaches,
snowy mountains in two corners, and an ocean cove with a beach behind each base.
The layout is point-symmetric, so both players get exactly the same map.

- **Bases:** player 0 at (40, 40), player 1 at (120, 120), each on a flat, buildable plateau.
- **River:** runs from the NW mountain to the SE mountain. Three shallow **fords** (middle and near each end) are walkable.
- **Jungle:** dense patches near each base and around the map. `isForest()` marks them (apes hide units here).
- **Resources:** trees and palms (wood), boulders (stone), berry bushes, boars and beach turtles (food).
  Every base has stone, berries and wood within ~20 units; more stone sits at the mountain feet and the middle ford.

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

Coordinates: Y-up, x and z run from 0 to `map.size` (160), 1 unit ~ 1 meter, cell size 1.
`view.ground` is the mesh to pick for ground clicks.

## Preview

With the Vite dev server running, open `/src/map/demo.html` (add `?seed=2` for another variation).
Hover shows height/terrain/walkable info; click near a tree or rock to gather 50 from it.
