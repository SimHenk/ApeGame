import { GameMap, WATER_LEVEL } from './GameMap';
import { fbm, lerp, mulberry32, smoothstep } from './noise';
import type { BaseSpot, MapOptions, MapResource, ResourceKind, TerrainKind } from './types';

/**
 * Layout ("Jungle River", 1v1):
 *
 *   NW corner: mountain range, source of the river        NE: player 1 base + beach cove
 *   A jungle river runs diagonally from the NW mountains to the SE mountains,
 *   splitting the map. Three shallow fords cross it (one in the middle, two near the ends),
 *   all lined with sandy beaches.
 *   SW: player 0 base with an ocean cove + beach behind it.
 *
 * Everything is point-symmetric around the map center, so both players get the same map.
 */

const DEFAULT_SIZE = 160;

const AMOUNTS: Record<ResourceKind, number> = { tree: 100, rock: 400, berry: 150, animal: 200 };
const BLOCK: Record<ResourceKind, number> = { tree: 0.45, rock: 1.1, berry: 0.6, animal: 0 };

export function generateMap(options: MapOptions = {}): GameMap {
  const seed = options.seed ?? 1;
  const S = options.size ?? DEFAULT_SIZE;
  const k = S / DEFAULT_SIZE; // scale layout for other sizes
  const rand = mulberry32(seed * 9301 + 49297);

  const baseSpots: BaseSpot[] = [
    { player: 0, x: 40 * k, z: 40 * k, radius: 16 * k },
    { player: 1, x: S - 40 * k, z: S - 40 * k, radius: 16 * k },
  ];
  const mountains = [
    { x: 14 * k, z: S - 14 * k, r: 34 * k, h: 24 },
    { x: 34 * k, z: S - 6 * k, r: 18 * k, h: 14 },
    { x: 6 * k, z: S - 36 * k, r: 18 * k, h: 14 },
  ];
  const hills = [
    { x: 62 * k, z: 116 * k, r: 13 * k, h: 10 }, // small rocky peak (mirrored near player 0)
    { x: 4 * k, z: 84 * k, r: 12 * k, h: 7 },
  ];
  const fordsT = [-52 * k, 0, 52 * k];
  const riverHalfWidth = 6 * k;

  const SQ2 = Math.SQRT2;
  const mirror = (x: number, z: number) => [S - x, S - z] as const;

  /** River center offset from the anti-diagonal, an odd function of t so the map stays symmetric. */
  const riverWobble = (t: number) => 7 * k * Math.sin(t / (20 * k)) + 3 * k * Math.sin(t / (8 * k));

  function rawHeight(x: number, z: number): number {
    // gentle rolling ground, symmetrised noise
    const [mx, mz] = mirror(x, z);
    const n = 0.5 * (fbm(x / 38, z / 38, seed) + fbm(mx / 38, mz / 38, seed));
    let h = 1.6 + n * 4;

    // hills and mountains (and their mirrors)
    const bump = (cx: number, cz: number, r: number, hh: number, rough: number) => {
      for (const [px, pz] of [[cx, cz], mirror(cx, cz)]) {
        const d = Math.hypot(x - px, z - pz);
        if (d < r) {
          const f = 1 - d / r;
          const ridge = 0.75 + rough * fbm(x / 9, z / 9, seed + 7);
          h += hh * f * f * (3 - 2 * f) * ridge;
        }
      }
    };
    for (const hl of hills) bump(hl.x, hl.z, hl.r, hl.h, 0.3);

    // ocean coves behind each base (SW and NE corners)
    for (const [cx, cz] of [[0, 0], [S, S]]) {
      const d = Math.hypot(x - cx, z - cz);
      const shore = 24 * k + 2.5 * k * Math.sin(Math.atan2(z - cz, x - cx) * 6);
      if (d < shore) h = lerp(-3, 0.3, smoothstep(shore - 14 * k, shore, d));
      else h = lerp(0.3 + 0.5 * smoothstep(shore, shore + 4 * k, d), h, smoothstep(shore + 4 * k, shore + 12 * k, d));
    }

    // river along the anti-diagonal (x + z = S)
    const u = (x + z - S) / SQ2;
    const t = (x - z) / SQ2;
    const dr = Math.abs(u - riverWobble(t));
    let ford = 0;
    for (const ft of fordsT) ford = Math.max(ford, Math.exp(-((t - ft) ** 2) / (2 * (5 * k) ** 2)));
    const bed = lerp(-2.4, -0.25, ford);
    if (dr < riverHalfWidth + 16 * k) {
      const beachH = 0.45 + 0.25 * fbm(x / 5, z / 5, seed + 3);
      // bed -> shore -> beach -> normal terrain
      const toBeach = smoothstep(riverHalfWidth - 3 * k, riverHalfWidth + 1 * k, dr);
      const toLand = smoothstep(riverHalfWidth + 5 * k, riverHalfWidth + 16 * k, dr);
      const shoreH = lerp(bed, beachH, toBeach);
      h = lerp(shoreH, h, toLand);
    }

    // mountains (they rise above the river: it springs from them)
    for (const m of mountains) bump(m.x, m.z, m.r, m.h, 0.7);

    // flatten base plateaus
    for (const b of baseSpots) {
      const d = Math.hypot(x - b.x, z - b.z);
      const f = smoothstep(b.radius, b.radius + 8 * k, d);
      h = lerp(3, h, f);
    }
    return h;
  }

  // ---------- heights ----------
  const V = S + 1;
  const heights = new Float32Array(V * V);
  for (let z = 0; z <= S; z++) for (let x = 0; x <= S; x++) heights[z * V + x] = rawHeight(x, z);
  // enforce exact symmetry (float noise can differ slightly)
  for (let z = 0; z <= S; z++)
    for (let x = 0; x <= S; x++) {
      const a = z * V + x;
      const b = (S - z) * V + (S - x);
      if (a < b) heights[b] = heights[a];
    }

  const hAt = (x: number, z: number) => {
    const ix = Math.min(S - 1, Math.max(0, Math.floor(x)));
    const iz = Math.min(S - 1, Math.max(0, Math.floor(z)));
    const fx = x - ix;
    const fz = z - iz;
    const a = heights[iz * V + ix];
    const b = heights[iz * V + ix + 1];
    const c = heights[(iz + 1) * V + ix];
    const d = heights[(iz + 1) * V + ix + 1];
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  };
  const slopeAt = (x: number, z: number) =>
    Math.max(Math.abs(hAt(x + 0.5, z) - hAt(x - 0.5, z)), Math.abs(hAt(x, z + 0.5) - hAt(x, z - 0.5)));

  // ---------- jungle mask ----------
  // Dense jungle where symmetrised noise is high, plus guaranteed patches next to each base.
  const junglePatches = [
    { x: 18 * k, z: 66 * k, r: 13 * k },
    { x: 66 * k, z: 16 * k, r: 12 * k },
    { x: 52 * k, z: 84 * k, r: 10 * k },
    { x: 88 * k, z: 46 * k, r: 9 * k },
  ];
  const jungleness = (x: number, z: number) => {
    const [mx, mz] = mirror(x, z);
    let j = 0.5 * (fbm(x / 22, z / 22, seed + 50) + fbm(mx / 22, mz / 22, seed + 50));
    j = smoothstep(0.44, 0.56, j);
    for (const p of junglePatches)
      for (const [px, pz] of [[p.x, p.z], mirror(p.x, p.z)]) {
        const d = Math.hypot(x - px, z - pz);
        j = Math.max(j, 1 - smoothstep(p.r * 0.6, p.r, d));
      }
    // keep bases and ford approaches open
    for (const b of baseSpots) j *= smoothstep(b.radius + 4 * k, b.radius + 10 * k, Math.hypot(x - b.x, z - b.z));
    const t = (x - z) / SQ2;
    for (const ft of fordsT) j *= smoothstep(5 * k, 9 * k, Math.abs(t - ft));
    return j;
  };

  // ---------- resources ----------
  const resources: MapResource[] = [];
  const taken: { x: number; z: number; r: number }[] = [];
  const free = (x: number, z: number, r: number) => {
    for (const o of taken) if ((o.x - x) ** 2 + (o.z - z) ** 2 < (o.r + r) ** 2) return false;
    return true;
  };
  const nearBase = (x: number, z: number, pad: number) =>
    baseSpots.some((b) => Math.hypot(x - b.x, z - b.z) < b.radius + pad);
  /** Place on player 0's half (x + z < S) and mirror to player 1's half. */
  const place = (type: ResourceKind, variant: string, x: number, z: number, spacing: number) => {
    if (x + z >= S - 0.5) return false; // only generate on one half, mirror the other
    if (x < 1 || z < 1 || x > S - 1 || z > S - 1) return false;
    if (!free(x, z, spacing)) return false;
    const [mx, mz] = mirror(x, z);
    const rot = rand() * Math.PI * 2;
    const scale = 0.8 + rand() * 0.45;
    for (const [px, pz] of [[x, z], [mx, mz]]) {
      resources.push({
        id: resources.length + 1,
        type,
        variant,
        x: px,
        z: pz,
        amount: AMOUNTS[type],
        maxAmount: AMOUNTS[type],
        blockRadius: BLOCK[type],
        rotation: rot + (px === x ? 0 : Math.PI),
        scale,
      });
      taken.push({ x: px, z: pz, r: spacing });
    }
    return true;
  };
  const dryFlat = (x: number, z: number, minH: number, maxSlope: number) =>
    hAt(x, z) > minH && slopeAt(x, z) < maxSlope;

  // Clusters near each base: stone, berries, a little wood (guaranteed for a fair start).
  const scatter = (
    type: ResourceKind,
    variant: string | ((x: number, z: number) => string),
    cx: number,
    cz: number,
    radius: number,
    count: number,
    spacing: number,
  ) => {
    let placed = 0;
    for (let tries = 0; tries < count * 40 && placed < count; tries++) {
      const a = rand() * Math.PI * 2;
      const d = Math.sqrt(rand()) * radius;
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      if (!dryFlat(x, z, 0.4, 1.0) || nearBase(x, z, 1)) continue;
      const v = typeof variant === 'string' ? variant : variant(x, z);
      if (place(type, v, x, z, spacing)) placed++;
    }
  };

  const b0 = baseSpots[0];
  scatter('rock', 'boulder', b0.x + 22 * k, b0.z + 4 * k, 4 * k, 6, 1.6); // starting stone
  scatter('berry', 'bush', b0.x + 2 * k, b0.z + 21 * k, 4 * k, 6, 1.4); // starting food
  scatter('animal', 'boar', b0.x + 26 * k, b0.z + 24 * k, 5 * k, 4, 2); // boar herd
  scatter('animal', 'turtle', 26 * k, 8 * k, 6 * k, 3, 2.5); // turtles on the beach
  scatter('animal', 'turtle', 8 * k, 26 * k, 6 * k, 3, 2.5);
  // stone at the foot of the mountains (contested, near the river)
  scatter('rock', 'boulder', 40 * k, 118 * k, 6 * k, 8, 1.6);
  scatter('rock', 'boulder', 26 * k, 104 * k, 5 * k, 6, 1.6);
  // stone near the middle ford (contested)
  scatter('rock', 'boulder', 70 * k, 70 * k, 5 * k, 5, 1.6);
  // berries along the jungle edges
  scatter('berry', 'bush', 70 * k, 32 * k, 5 * k, 5, 1.4);
  scatter('berry', 'bush', 32 * k, 70 * k, 5 * k, 5, 1.4);
  scatter('animal', 'boar', 46 * k, 96 * k, 5 * k, 3, 2);

  // Trees: jungle trees in the jungle mask, palms on beaches. Poisson-ish dart throwing.
  const treeTries = Math.floor(S * S * 0.9);
  for (let i = 0; i < treeTries; i++) {
    const x = 1 + rand() * (S - 2);
    const z = 1 + rand() * (S - 2);
    if (x + z >= S - 0.5) continue;
    const h = hAt(x, z);
    if (h < WATER_LEVEL + 0.25) continue;
    const slope = slopeAt(x, z);
    const isBeach = h < 1.1;
    if (isBeach) {
      if (rand() < 0.93) continue; // sparse palms
      if (slope > 0.6 || nearBase(x, z, 3)) continue;
      place('tree', 'palm', x, z, 2.6);
      continue;
    }
    if (h > 11 || slope > 1.0) continue;
    const j = jungleness(x, z);
    if (j <= 0.05) {
      if (rand() < 0.995 || nearBase(x, z, 6)) continue; // lone trees in the open
      place('tree', 'jungle', x, z, 2.2);
      continue;
    }
    if (rand() > j) continue;
    place('tree', rand() < 0.2 ? 'fern' : 'jungle', x, z, 1.55);
  }

  // ---------- terrain kinds + forest grid ----------
  const terrain: TerrainKind[] = new Array(S * S);
  const forestGrid = new Uint8Array(S * S);
  const treeCount = new Uint16Array(S * S);
  for (const r of resources) {
    if (r.type !== 'tree' || r.variant === 'palm') continue;
    for (let cz = Math.floor(r.z - 2.5); cz <= Math.floor(r.z + 2.5); cz++)
      for (let cx = Math.floor(r.x - 2.5); cx <= Math.floor(r.x + 2.5); cx++) {
        if (cx < 0 || cz < 0 || cx >= S || cz >= S) continue;
        if ((cx + 0.5 - r.x) ** 2 + (cz + 0.5 - r.z) ** 2 <= 2.5 * 2.5) treeCount[cz * S + cx]++;
      }
  }
  for (let z = 0; z < S; z++)
    for (let x = 0; x < S; x++) {
      const i = z * S + x;
      const h = hAt(x + 0.5, z + 0.5);
      const slope = slopeAt(x + 0.5, z + 0.5);
      forestGrid[i] = treeCount[i] >= 2 ? 1 : 0;
      let t: TerrainKind;
      if (h < -1.0) t = 'deepWater';
      else if (h < WATER_LEVEL) t = 'shallowWater';
      else if (h < 1.1) t = 'sand';
      else if (h > 18) t = 'snow';
      else if (slope > 1.0 || h > 10) t = 'rock';
      else if (forestGrid[i]) t = 'jungle';
      else t = 'grass';
      terrain[i] = t;
    }

  return new GameMap({ size: S, seed, heights, terrain, forestGrid, baseSpots, resources });
}
