import type { MapData } from '../world/mapTypes';

export interface Point {
  x: number;
  z: number;
}

/**
 * Walkability grid used for pathfinding and building placement.
 * Combines the map's terrain with dynamic blockers (resources, buildings).
 */
export class Grid {
  readonly size: number;
  /** 1 = terrain is walkable */
  private terrain: Uint8Array;
  /** count of dynamic blockers on each cell */
  private blockers: Uint8Array;

  constructor(private map: MapData) {
    this.size = Math.round(map.size / map.cellSize);
    this.terrain = new Uint8Array(this.size * this.size);
    this.blockers = new Uint8Array(this.size * this.size);
    for (let z = 0; z < this.size; z++) {
      for (let x = 0; x < this.size; x++) {
        this.terrain[z * this.size + x] = map.isWalkable((x + 0.5) * map.cellSize, (z + 0.5) * map.cellSize) ? 1 : 0;
      }
    }
  }

  /** Re-read terrain for one cell, e.g. after a tree is cut down. */
  refreshCell(cx: number, cz: number) {
    if (!this.inBounds(cx, cz)) return;
    const c = this.map.cellSize;
    this.terrain[cz * this.size + cx] = this.map.isWalkable((cx + 0.5) * c, (cz + 0.5) * c) ? 1 : 0;
  }

  cellOf(x: number, z: number): [number, number] {
    const c = this.map.cellSize;
    return [Math.floor(x / c), Math.floor(z / c)];
  }

  inBounds(cx: number, cz: number) {
    return cx >= 0 && cz >= 0 && cx < this.size && cz < this.size;
  }

  isFree(cx: number, cz: number) {
    if (!this.inBounds(cx, cz)) return false;
    const i = cz * this.size + cx;
    return this.terrain[i] === 1 && this.blockers[i] === 0;
  }

  isFreeAt(x: number, z: number) {
    const [cx, cz] = this.cellOf(x, z);
    return this.isFree(cx, cz);
  }

  block(cx: number, cz: number, w = 1, h = 1, delta = 1) {
    for (let z = cz; z < cz + h; z++) {
      for (let x = cx; x < cx + w; x++) {
        if (!this.inBounds(x, z)) continue;
        const i = z * this.size + x;
        this.blockers[i] = Math.max(0, this.blockers[i] + delta);
      }
    }
  }

  unblock(cx: number, cz: number, w = 1, h = 1) {
    this.block(cx, cz, w, h, -1);
  }

  isAreaFree(cx: number, cz: number, w: number, h: number) {
    for (let z = cz; z < cz + h; z++) for (let x = cx; x < cx + w; x++) if (!this.isFree(x, z)) return false;
    return true;
  }

  cellCenter(cx: number, cz: number): Point {
    const c = this.map.cellSize;
    return { x: (cx + 0.5) * c, z: (cz + 0.5) * c };
  }

  /** Nearest free cell to (cx, cz), searching in growing rings, preferring cells closer to `from`. */
  nearestFree(cx: number, cz: number, from?: Point, maxRadius = 30): [number, number] | null {
    if (this.isFree(cx, cz)) return [cx, cz];
    for (let r = 1; r <= maxRadius; r++) {
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x = cx + dx;
          const z = cz + dz;
          if (!this.isFree(x, z)) continue;
          const p = this.cellCenter(x, z);
          const d = from ? Math.hypot(p.x - from.x, p.z - from.z) + Math.hypot(dx, dz) * 0.01 : Math.hypot(dx, dz);
          if (d < bestD) {
            bestD = d;
            best = [x, z];
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** True when a straight line between two points crosses only free cells. */
  lineOfSight(a: Point, b: Point) {
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.ceil(dist / (this.map.cellSize * 0.35));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      // check a little to each side so paths don't clip corners
      if (!this.isFreeAt(x, z)) return false;
    }
    return true;
  }

  /**
   * A* path from `start` to `goal` (world coords). If the goal is blocked the
   * path ends at the nearest reachable free cell. Returns world waypoints,
   * smoothed, not including the start point.
   */
  findPath(start: Point, goal: Point, maxNodes = 12000): Point[] {
    let [sx, sz] = this.cellOf(start.x, start.z);
    if (!this.isFree(sx, sz)) {
      const n = this.nearestFree(sx, sz, undefined, 6);
      if (!n) return [];
      [sx, sz] = n;
    }
    let [gx, gz] = this.cellOf(goal.x, goal.z);
    const goalWasFree = this.isFree(gx, gz);
    if (!goalWasFree) {
      const n = this.nearestFree(gx, gz, start);
      if (!n) return [];
      [gx, gz] = n;
    }
    if (sx === gx && sz === gz) return [goalWasFree ? goal : this.cellCenter(gx, gz)];

    const N = this.size;
    const startI = sz * N + sx;
    const goalI = gz * N + gx;
    const g = new Float32Array(N * N).fill(Infinity);
    const came = new Int32Array(N * N).fill(-1);
    const closed = new Uint8Array(N * N);
    const heap = new MinHeap();
    const h = (i: number) => {
      const x = i % N;
      const z = (i - x) / N;
      const dx = Math.abs(x - gx);
      const dz = Math.abs(z - gz);
      return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz);
    };
    g[startI] = 0;
    heap.push(startI, h(startI));
    let bestI = startI;
    let bestH = h(startI);
    let expanded = 0;
    while (heap.size > 0) {
      const cur = heap.pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === goalI) {
        bestI = cur;
        break;
      }
      const hc = h(cur);
      if (hc < bestH) {
        bestH = hc;
        bestI = cur;
      }
      if (++expanded > maxNodes) break;
      const cx = cur % N;
      const cz = (cur - cx) / N;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = cx + dx;
          const nz = cz + dz;
          if (!this.isFree(nx, nz)) continue;
          if (dx && dz && (!this.isFree(cx + dx, cz) || !this.isFree(cx, cz + dz))) continue;
          const ni = nz * N + nx;
          if (closed[ni]) continue;
          const ng = g[cur] + (dx && dz ? Math.SQRT2 : 1);
          if (ng < g[ni]) {
            g[ni] = ng;
            came[ni] = cur;
            heap.push(ni, ng + h(ni));
          }
        }
      }
    }

    const cells: number[] = [];
    for (let i = bestI; i !== -1; i = came[i]) cells.push(i);
    cells.reverse();
    const pts = cells.map((i) => this.cellCenter(i % N, Math.floor(i / N)));
    if (bestI === goalI && goalWasFree) pts[pts.length - 1] = { x: goal.x, z: goal.z };
    return this.smooth(start, pts);
  }

  private smooth(start: Point, pts: Point[]): Point[] {
    if (pts.length <= 1) return pts;
    const out: Point[] = [];
    let anchor = start;
    let i = 0;
    while (i < pts.length) {
      let j = pts.length - 1;
      while (j > i && !this.lineOfSight(anchor, pts[j])) j--;
      out.push(pts[j]);
      anchor = pts[j];
      i = j + 1;
    }
    return out;
  }
}

class MinHeap {
  private items: number[] = [];
  private prio: number[] = [];
  get size() {
    return this.items.length;
  }
  push(item: number, p: number) {
    const a = this.items;
    const pr = this.prio;
    a.push(item);
    pr.push(p);
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (pr[parent] <= pr[i]) break;
      [a[i], a[parent]] = [a[parent], a[i]];
      [pr[i], pr[parent]] = [pr[parent], pr[i]];
      i = parent;
    }
  }
  pop(): number {
    const a = this.items;
    const pr = this.prio;
    const top = a[0];
    const lastI = a.pop()!;
    const lastP = pr.pop()!;
    if (a.length > 0) {
      a[0] = lastI;
      pr[0] = lastP;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && pr[l] < pr[m]) m = l;
        if (r < a.length && pr[r] < pr[m]) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        [pr[i], pr[m]] = [pr[m], pr[i]];
        i = m;
      }
    }
    return top;
  }
}
