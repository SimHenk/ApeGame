import type { BaseSpot, MapResource, ResourceKind, TerrainKind } from './types';

export const WATER_LEVEL = 0;
/** Cells whose ground is above this are walkable (fords are shallow enough). */
export const WADE_DEPTH = -0.7;
/** Max height difference between neighbouring vertices (per world unit) a unit can walk. */
export const MAX_WALK_SLOPE = 1.3;
/** Max slope for placing buildings. */
export const MAX_BUILD_SLOPE = 0.45;

export type DepletedListener = (resource: MapResource) => void;

/**
 * The game map: heights, terrain, resources and walkability queries.
 * Pure data, no Babylon dependency. Create one with `generateMap()`.
 */
export class GameMap {
  readonly size: number;
  readonly cellSize = 1;
  readonly seed: number;
  readonly waterLevel = WATER_LEVEL;
  /** Vertex heights, (size+1) x (size+1), index = z * (size+1) + x. */
  readonly heights: Float32Array;
  /** Per-cell terrain kind, size x size, index = z * size + x. */
  readonly terrain: TerrainKind[];
  /** Per-cell: 1 if the cell is jungle (apes can hide here). */
  readonly forestGrid: Uint8Array;
  /** Per-cell: 1 if units can walk here right now (terrain + resource blockers). */
  readonly walkableGrid: Uint8Array;
  readonly baseSpots: BaseSpot[];
  readonly resources: MapResource[];

  /** Per-cell: 1 if terrain itself (water depth, slope) allows walking. */
  private readonly terrainWalkable: Uint8Array;
  /** Per-cell slope (max vertex height difference). */
  private readonly slopeGrid: Float32Array;
  /** Per-cell count of live resources blocking it. */
  private readonly blockCount: Uint8Array;
  private readonly byId = new Map<number, MapResource>();
  private readonly listeners = new Set<DepletedListener>();

  constructor(init: {
    size: number;
    seed: number;
    heights: Float32Array;
    terrain: TerrainKind[];
    forestGrid: Uint8Array;
    baseSpots: BaseSpot[];
    resources: MapResource[];
  }) {
    this.size = init.size;
    this.seed = init.seed;
    this.heights = init.heights;
    this.terrain = init.terrain;
    this.forestGrid = init.forestGrid;
    this.baseSpots = init.baseSpots;
    this.resources = init.resources;
    const n = this.size * this.size;
    this.terrainWalkable = new Uint8Array(n);
    this.slopeGrid = new Float32Array(n);
    this.blockCount = new Uint8Array(n);
    this.walkableGrid = new Uint8Array(n);

    const v = this.size + 1;
    for (let z = 0; z < this.size; z++) {
      for (let x = 0; x < this.size; x++) {
        const a = this.heights[z * v + x];
        const b = this.heights[z * v + x + 1];
        const c = this.heights[(z + 1) * v + x];
        const d = this.heights[(z + 1) * v + x + 1];
        const slope = Math.max(a, b, c, d) - Math.min(a, b, c, d);
        const i = z * this.size + x;
        this.slopeGrid[i] = slope;
        const center = (a + b + c + d) / 4;
        this.terrainWalkable[i] = center > WADE_DEPTH && slope <= MAX_WALK_SLOPE ? 1 : 0;
      }
    }
    for (const r of this.resources) {
      this.byId.set(r.id, r);
      this.stampBlock(r, 1);
    }
    for (let i = 0; i < n; i++) this.walkableGrid[i] = this.terrainWalkable[i] && !this.blockCount[i] ? 1 : 0;
  }

  // ---------- coordinates ----------

  /** Cell index for a world position, or -1 if outside the map. */
  cellIndex(x: number, z: number): number {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    if (cx < 0 || cz < 0 || cx >= this.size || cz >= this.size) return -1;
    return cz * this.size + cx;
  }

  /** Center of a cell in world coordinates. */
  cellCenter(index: number): { x: number; z: number } {
    return { x: (index % this.size) + 0.5, z: Math.floor(index / this.size) + 0.5 };
  }

  isInside(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < this.size && z < this.size;
  }

  // ---------- terrain queries ----------

  /** Ground height (Y) at a world position, bilinear. Clamped at the edges. */
  heightAt(x: number, z: number): number {
    const s = this.size;
    x = Math.min(s, Math.max(0, x));
    z = Math.min(s, Math.max(0, z));
    const ix = Math.min(s - 1, Math.floor(x));
    const iz = Math.min(s - 1, Math.floor(z));
    const fx = x - ix;
    const fz = z - iz;
    const v = s + 1;
    const a = this.heights[iz * v + ix];
    const b = this.heights[iz * v + ix + 1];
    const c = this.heights[(iz + 1) * v + ix];
    const d = this.heights[(iz + 1) * v + ix + 1];
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  }

  terrainAt(x: number, z: number): TerrainKind | undefined {
    const i = this.cellIndex(x, z);
    return i < 0 ? undefined : this.terrain[i];
  }

  isWater(x: number, z: number): boolean {
    return this.heightAt(x, z) < WATER_LEVEL;
  }

  /** Can a unit stand here right now? (land or shallow ford, not too steep, not inside a tree/rock) */
  isWalkable(x: number, z: number): boolean {
    const i = this.cellIndex(x, z);
    return i >= 0 && this.walkableGrid[i] === 1;
  }

  /** Is this position in the jungle? Apes can hide their units here. */
  isForest(x: number, z: number): boolean {
    const i = this.cellIndex(x, z);
    return i >= 0 && this.forestGrid[i] === 1;
  }

  /**
   * Can a building with this footprint radius go here? Checks dry, flat, walkable ground
   * with no resources. Buildings are not tracked here: the game keeps its own obstacle layer.
   */
  isBuildable(x: number, z: number, radius: number): boolean {
    const r = Math.max(0.5, radius);
    const x0 = Math.floor(x - r);
    const x1 = Math.ceil(x + r) - 1;
    const z0 = Math.floor(z - r);
    const z1 = Math.ceil(z + r) - 1;
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        if (cx < 0 || cz < 0 || cx >= this.size || cz >= this.size) return false;
        const i = cz * this.size + cx;
        if (!this.walkableGrid[i]) return false;
        if (this.slopeGrid[i] > MAX_BUILD_SLOPE) return false;
        const t = this.terrain[i];
        if (t === 'shallowWater' || t === 'deepWater') return false;
      }
    }
    return true;
  }

  // ---------- resources ----------

  getResource(id: number): MapResource | undefined {
    return this.byId.get(id);
  }

  /** Nearest resource of a kind that still has something left, or undefined. */
  nearestResource(type: ResourceKind, x: number, z: number, maxDistance = Infinity): MapResource | undefined {
    let best: MapResource | undefined;
    let bestD = maxDistance * maxDistance;
    for (const r of this.resources) {
      if (r.type !== type || r.amount <= 0) continue;
      const d = (r.x - x) ** 2 + (r.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best;
  }

  /** All live resources within a radius. */
  resourcesNear(x: number, z: number, radius: number, type?: ResourceKind): MapResource[] {
    const r2 = radius * radius;
    return this.resources.filter(
      (r) => r.amount > 0 && (!type || r.type === type) && (r.x - x) ** 2 + (r.z - z) ** 2 <= r2,
    );
  }

  /**
   * Gather up to `n` from a resource. Returns how much was actually taken.
   * When it hits 0 the resource stops blocking the ground and depletion listeners fire.
   */
  takeResource(id: number, n: number): number {
    const r = this.byId.get(id);
    if (!r || r.amount <= 0 || n <= 0) return 0;
    const taken = Math.min(n, r.amount);
    r.amount -= taken;
    if (r.amount <= 0) {
      r.amount = 0;
      this.stampBlock(r, -1);
      for (const l of this.listeners) l(r);
    }
    return taken;
  }

  /** Subscribe to depletion events. Returns an unsubscribe function. */
  onResourceDepleted(listener: DepletedListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Cells a resource blocks (used for walkability). */
  blockedCells(r: MapResource): number[] {
    const out: number[] = [];
    if (r.blockRadius <= 0) return out;
    const rad = r.blockRadius;
    for (let cz = Math.floor(r.z - rad); cz <= Math.floor(r.z + rad); cz++) {
      for (let cx = Math.floor(r.x - rad); cx <= Math.floor(r.x + rad); cx++) {
        if (cx < 0 || cz < 0 || cx >= this.size || cz >= this.size) continue;
        // cell overlaps the circle?
        const nx = Math.max(cx, Math.min(r.x, cx + 1));
        const nz = Math.max(cz, Math.min(r.z, cz + 1));
        if ((nx - r.x) ** 2 + (nz - r.z) ** 2 < rad * rad) out.push(cz * this.size + cx);
      }
    }
    return out;
  }

  private stampBlock(r: MapResource, delta: 1 | -1): void {
    for (const i of this.blockedCells(r)) {
      this.blockCount[i] = Math.max(0, this.blockCount[i] + delta);
      this.walkableGrid[i] = this.terrainWalkable[i] && !this.blockCount[i] ? 1 : 0;
    }
  }
}
