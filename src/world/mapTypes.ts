import type { Mesh, Scene } from '@babylonjs/core';

/**
 * The shape of map the game needs. The real map module (src/map) is built in a
 * separate branch; anything matching this interface can be plugged in.
 * Coordinates: Y-up, x and z run from 0 to `size`, one cell = `cellSize` meters.
 */
export type MapResourceKind = 'tree' | 'rock' | 'berry' | 'animal' | 'iron';

export interface MapResourceData {
  id: string | number;
  type: MapResourceKind;
  x: number;
  z: number;
  amount: number;
  /** How far around its centre the resource blocks walking. */
  blockRadius?: number;
}

export interface MapBaseSpot {
  player: number;
  x: number;
  z: number;
}

export interface MapData {
  size: number;
  cellSize: number;
  baseSpots: MapBaseSpot[];
  resources: MapResourceData[];
  heightAt(x: number, z: number): number;
  isWalkable(x: number, z: number): boolean;
  /** Optional: can a building of this radius stand here (flat, dry, no resources)? */
  isBuildable?(x: number, z: number, radius: number): boolean;
  takeResource(id: MapResourceData['id'], n: number): number;
}

export interface MapView {
  ground: Mesh;
  removeResource(id: MapResourceData['id']): void;
  /** Optional: shrink a resource as it is used up. `fill` goes from 1 (full) to 0. */
  updateResource?(id: MapResourceData['id'], fill: number): void;
}

export interface MapProvider {
  generate(seed: number): MapData;
  render(scene: Scene, map: MapData): MapView;
}
