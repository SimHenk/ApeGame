/**
 * Map data types shared with the rest of the game.
 *
 * Coordinates: Babylon.js Y-up. The map spans x and z from 0 to `size`
 * (origin at a corner), 1 world unit ~ 1 meter, cellSize 1.
 */

export type ResourceKind = 'tree' | 'rock' | 'berry' | 'animal' | 'iron';

/** What a resource gives when gathered. */
export const RESOURCE_YIELD: Record<ResourceKind, 'wood' | 'stone' | 'food' | 'iron'> = {
  tree: 'wood',
  rock: 'stone',
  berry: 'food',
  animal: 'food',
  iron: 'iron',
};

export interface MapResource {
  id: number;
  type: ResourceKind;
  /** Visual flavour only: 'palm' | 'jungle' for trees, 'boar' | 'turtle' for animals, etc. */
  variant: string;
  x: number;
  z: number;
  /** Remaining amount. 0 means depleted (tree/rock is gone). */
  amount: number;
  /** Starting amount. */
  maxAmount: number;
  /** Radius (world units) of ground the resource blocks for walking. 0 = does not block. */
  blockRadius: number;
  /** Random rotation/scale for rendering (radians / multiplier). */
  rotation: number;
  scale: number;
}

export interface BaseSpot {
  player: 0 | 1;
  x: number;
  z: number;
  /** Radius of the flattened, buildable area around the spot. */
  radius: number;
}

export type TerrainKind = 'deepWater' | 'shallowWater' | 'sand' | 'grass' | 'jungle' | 'rock' | 'snow';

export interface MapOptions {
  seed?: number;
  /** Map width and depth in world units. Default 240. */
  size?: number;
}
