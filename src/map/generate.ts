import { GameMap, WATER_LEVEL } from './GameMap';
import { fbm, lerp, mulberry32, smoothstep } from './noise';
import type { BaseSpot, MapOptions, MapResource, ResourceKind, TerrainKind } from './types';

/**
 * Layout ("Jungle River", 1v1, hand-shaped and NOT mirrored):
 *
 *   NW: a big mountain range where the river springs.
 *   A winding jungle river runs from the NW mountains down to the SE map edge,
 *   splitting the map in two. Four shallow fords cross it at uneven spots.
 *   SW: player 0 base on a sea coast (ocean bay in the SW corner, beach behind the base).
 *   NE: player 1 base on high ground next to a lake, with a rocky ridge to the north.
 *
 * The two sides look different, but each base gets the same guaranteed starting
 * resources (stone, berries, wood, a boar herd) at similar walking distances.
 */

const DEFAULT_SIZE = 240;

const AMOUNTS: Record<ResourceKind, number> = { tree: 100, rock: 400, berry: 150, animal: 200, iron: 250 };
const BLOCK: Record<ResourceKind, number> = { tree: 0.45, rock: 1.1, berry: 0.6, animal: 0, iron: 1.1 };

type P = { x: number; z: number };

function distToSegment(px: number, pz: number, a: P, b: P): { d: number; t: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / len2)) : 0;
  return { d: Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t)), t };
}

export function generateMap(options: MapOptions = {}): GameMap {
  const seed = options.seed ?? 1;
  const S = options.size ?? DEFAULT_SIZE;
  const k = S / DEFAULT_SIZE; // scale layout for other sizes
  const rand = mulberry32(seed * 9301 + 49297);
  const sc = (x: number, z: number): P => ({ x: x * k, z: z * k });

  const baseSpots: BaseSpot[] = [
    { player: 0, ...sc(52, 56), radius: 17 * k },
    { player: 1, ...sc(186, 176), radius: 17 * k },
  ];

  // River centre line, from the NW mountains to the SE edge.
  const river: P[] = [
    sc(14, 226), sc(44, 200), sc(70, 186), sc(88, 158), sc(112, 136), sc(126, 118),
    sc(150, 104), sc(166, 80), sc(184, 64), sc(206, 50), sc(224, 24), sc(246, -6),
  ];
  const segLen = river.slice(1).map((p, i) => Math.hypot(p.x - river[i].x, p.z - river[i].z));
  const riverLen = segLen.reduce((a, b) => a + b, 0);
  /** distance to the river and position along it (0..1) */
  const riverInfo = (x: number, z: number) => {
    let best = { d: 1e9, s: 0 };
    let acc = 0;
    for (let i = 0; i < river.length - 1; i++) {
      const r = distToSegment(x, z, river[i], river[i + 1]);
      if (r.d < best.d) best = { d: r.d, s: (acc + r.t * segLen[i]) / riverLen };
      acc += segLen[i];
    }
    return best;
  };
  const fords = [0.3, 0.47, 0.63, 0.82];
  const riverWidth = (s: number) => (4 + 4 * smoothstep(0.05, 0.5, s)) * k; // narrow near the spring

  const mountains = [
    { ...sc(10, 236), r: 46 * k, h: 26 },
    { ...sc(44, 238), r: 22 * k, h: 15 },
    { ...sc(4, 196), r: 22 * k, h: 14 },
    { ...sc(206, 240), r: 30 * k, h: 13 }, // rocky ridge north of player 1
    { ...sc(236, 214), r: 18 * k, h: 9 },
  ];
  const hills = [
    { ...sc(100, 32), r: 15 * k, h: 8 },
    { ...sc(24, 120), r: 13 * k, h: 7 },
    { ...sc(146, 206), r: 16 * k, h: 9 },
    { ...sc(214, 112), r: 12 * k, h: 6 },
    { ...sc(130, 60), r: 9 * k, h: 5 },
  ];
  const ocean = { ...sc(0, 0), r: 38 * k };
  const lake = { ...sc(228, 160), r: 16 * k };

  function rawHeight(x: number, z: number): number {
    let h = 1.6 + fbm(x / 42, z / 42, seed) * 4.2;
    const bump = (cx: number, cz: number, r: number, hh: number, rough: number) => {
      const d = Math.hypot(x - cx, z - cz);
      if (d < r) {
        const f = 1 - d / r;
        const ridge = 0.75 + rough * fbm(x / 9, z / 9, seed + 7);
        h += hh * f * f * (3 - 2 * f) * ridge;
      }
    };
    for (const hl of hills) bump(hl.x, hl.z, hl.r, hl.h, 0.35);
    // player 1 sits on a slightly higher plateau
    h += 1.2 * (1 - smoothstep(30 * k, 60 * k, Math.hypot(x - baseSpots[1].x, z - baseSpots[1].z)));

    // ocean bay in the SW corner
    {
      const d = Math.hypot(x - ocean.x, z - ocean.z);
      const shore = ocean.r + 4 * k * Math.sin(Math.atan2(z - ocean.z, x - ocean.x) * 5 + 1) + 3 * k * fbm(x / 12, z / 12, seed + 9);
      if (d < shore) h = lerp(-3, 0.3, smoothstep(shore - 16 * k, shore, d));
      else h = lerp(0.3 + 0.5 * smoothstep(shore, shore + 4 * k, d), h, smoothstep(shore + 4 * k, shore + 13 * k, d));
    }
    // lake east of player 1
    {
      const d = Math.hypot(x - lake.x, z - lake.z);
      const shore = lake.r + 3 * k * Math.sin(Math.atan2(z - lake.z, x - lake.x) * 4);
      if (d < shore + 10 * k) {
        const bed = lerp(-2.2, 0.5, smoothstep(shore - 9 * k, shore, d));
        h = lerp(bed, h, smoothstep(shore, shore + 10 * k, d));
      }
    }

    // winding river with fords
    const ri = riverInfo(x, z);
    const w = riverWidth(ri.s);
    const wob = 1.5 * k * (fbm(x / 10, z / 10, seed + 21) - 0.5);
    const dr = ri.d + wob;
    let ford = 0;
    for (const f of fords) ford = Math.max(ford, Math.exp(-(((ri.s - f) * riverLen) ** 2) / (2 * (5 * k) ** 2)));
    const bed = lerp(-2.4, -0.25, ford);
    if (dr < w + 16 * k) {
      const beachH = 0.45 + 0.25 * fbm(x / 5, z / 5, seed + 3);
      const toBeach = smoothstep(w - 3 * k, w + 1 * k, dr);
      const toLand = smoothstep(w + 5 * k, w + 16 * k, dr);
      h = lerp(lerp(bed, beachH, toBeach), h, toLand);
    }

    for (const m of mountains) bump(m.x, m.z, m.r, m.h, 0.7);

    // flatten base plateaus
    for (const b of baseSpots) {
      const d = Math.hypot(x - b.x, z - b.z);
      const target = b.player === 0 ? 3 : 4;
      h = lerp(target, h, smoothstep(b.radius, b.radius + 9 * k, d));
    }
    return h;
  }

  // ---------- heights ----------
  // Sample on a 2 m grid and interpolate in between: the render mesh uses 2 m
  // triangles, so gameplay heights and the visible ground match.
  const V = S + 1;
  const heights = new Float32Array(V * V);
  for (let z = 0; z <= S; z += 2) for (let x = 0; x <= S; x += 2) heights[z * V + x] = rawHeight(x, z);
  if (S % 2 === 1) {
    for (let z = 0; z <= S; z++) heights[z * V + S] = rawHeight(S, z);
    for (let x = 0; x <= S; x++) heights[S * V + x] = rawHeight(x, S);
  }
  const H = (x: number, z: number) => heights[Math.min(S, z) * V + Math.min(S, x)];
  for (let z = 0; z <= S; z++)
    for (let x = 0; x <= S; x++) {
      const oddX = x % 2 === 1 && x < S;
      const oddZ = z % 2 === 1 && z < S;
      if (!oddX && !oddZ) continue;
      if (oddX && !oddZ) heights[z * V + x] = 0.5 * (H(x - 1, z) + H(x + 1, z));
      else if (!oddX && oddZ) heights[z * V + x] = 0.5 * (H(x, z - 1) + H(x, z + 1));
    }
  for (let z = 1; z < S; z += 2)
    for (let x = 1; x < S; x += 2)
      heights[z * V + x] = 0.25 * (H(x - 1, z - 1) + H(x + 1, z - 1) + H(x - 1, z + 1) + H(x + 1, z + 1));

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
  const junglePatches = [
    { ...sc(22, 92), r: 15 * k },
    { ...sc(96, 50), r: 12 * k },
    { ...sc(74, 110), r: 12 * k },
    { ...sc(160, 150), r: 14 * k },
    { ...sc(208, 200), r: 12 * k },
    { ...sc(150, 196), r: 10 * k },
    { ...sc(196, 120), r: 13 * k },
    { ...sc(40, 160), r: 12 * k },
  ];
  const jungleness = (x: number, z: number) => {
    let j = smoothstep(0.45, 0.57, fbm(x / 24, z / 24, seed + 50));
    for (const p of junglePatches) j = Math.max(j, 1 - smoothstep(p.r * 0.6, p.r, Math.hypot(x - p.x, z - p.z)));
    for (const b of baseSpots) j *= smoothstep(b.radius + 4 * k, b.radius + 11 * k, Math.hypot(x - b.x, z - b.z));
    // keep ford approaches open
    const ri = riverInfo(x, z);
    for (const f of fords) j *= smoothstep(6 * k, 10 * k, Math.abs(ri.s - f) * riverLen);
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
  const place = (type: ResourceKind, variant: string, x: number, z: number, spacing: number) => {
    if (x < 1 || z < 1 || x > S - 1 || z > S - 1) return false;
    if (!free(x, z, spacing)) return false;
    resources.push({
      id: resources.length + 1,
      type,
      variant,
      x,
      z,
      amount: AMOUNTS[type],
      maxAmount: AMOUNTS[type],
      blockRadius: BLOCK[type],
      rotation: rand() * Math.PI * 2,
      scale: 0.8 + rand() * 0.45,
    });
    taken.push({ x, z, r: spacing });
    return true;
  };
  const dryFlat = (x: number, z: number, minH: number, maxSlope: number) =>
    hAt(x, z) > minH && slopeAt(x, z) < maxSlope;

  const scatter = (type: ResourceKind, variant: string, cx: number, cz: number, radius: number, count: number, spacing: number) => {
    let placed = 0;
    for (let tries = 0; tries < count * 60 && placed < count; tries++) {
      const a = rand() * Math.PI * 2;
      const d = Math.sqrt(rand()) * radius;
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      if (!dryFlat(x, z, 0.4, 1.0) || nearBase(x, z, 1)) continue;
      if (place(type, variant, x, z, spacing)) placed++;
    }
  };
  /** Cluster at a given distance from a base, in a direction (radians). */
  const aroundBase = (b: BaseSpot, angle: number, dist: number) => ({
    x: b.x + Math.cos(angle) * dist * k,
    z: b.z + Math.sin(angle) * dist * k,
  });

  // Fair starting resources for each base, but in different directions.
  const starts: { b: BaseSpot; stone: number; berry: number; boar: number; wood: number }[] = [
    { b: baseSpots[0], stone: 0.25, berry: 1.75, boar: 0.9, wood: 2.6 },
    { b: baseSpots[1], stone: 4.0, berry: 2.55, boar: 5.4, wood: 0.6 },
  ];
  for (const s of starts) {
    let p = aroundBase(s.b, s.stone, 24);
    scatter('rock', 'boulder', p.x, p.z, 4.5 * k, 6, 1.6);
    p = aroundBase(s.b, s.berry, 22);
    scatter('berry', 'bush', p.x, p.z, 4.5 * k, 6, 1.4);
    p = aroundBase(s.b, s.boar, 30);
    scatter('animal', 'boar', p.x, p.z, 5 * k, 4, 2);
    p = aroundBase(s.b, s.wood, 25);
    scatter('tree', 'jungle', p.x, p.z, 6 * k, 12, 1.7);
  }
  // turtles on the sea beach and the lake shore
  scatter('animal', 'turtle', 46 * k, 10 * k, 7 * k, 3, 2.5);
  scatter('animal', 'turtle', 10 * k, 46 * k, 7 * k, 3, 2.5);
  scatter('animal', 'turtle', 206 * k, 150 * k, 6 * k, 3, 2.5);
  // contested stone: mountain foot, hills and near the fords
  scatter('rock', 'boulder', 58 * k, 216 * k, 7 * k, 9, 1.6);
  scatter('rock', 'boulder', 30 * k, 182 * k, 6 * k, 6, 1.6);
  scatter('rock', 'boulder', 196 * k, 218 * k, 6 * k, 7, 1.6);
  scatter('rock', 'boulder', 118 * k, 150 * k, 5 * k, 5, 1.6);
  scatter('rock', 'boulder', 142 * k, 92 * k, 5 * k, 5, 1.6);
  scatter('rock', 'boulder', 104 * k, 46 * k, 6 * k, 6, 1.6);
  scatter('rock', 'boulder', 212 * k, 100 * k, 5 * k, 5, 1.6);
  // iron ore at the mountain feet: one big contested vein in the NW, and one
  // small vein for each side at the same distance from both bases
  scatter('iron', 'ore', 50 * k, 206 * k, 7 * k, 7, 1.8);
  scatter('iron', 'ore', 26 * k, 160 * k, 5 * k, 4, 1.8);
  scatter('iron', 'ore', 212 * k, 72 * k, 5 * k, 4, 1.8);
  // berries and game around the map
  scatter('berry', 'bush', 84 * k, 92 * k, 5 * k, 6, 1.4);
  scatter('berry', 'bush', 38 * k, 132 * k, 5 * k, 5, 1.4);
  scatter('berry', 'bush', 170 * k, 128 * k, 5 * k, 6, 1.4);
  scatter('berry', 'bush', 228 * k, 76 * k, 5 * k, 5, 1.4);
  scatter('berry', 'bush', 128 * k, 222 * k, 5 * k, 5, 1.4);
  scatter('animal', 'boar', 70 * k, 140 * k, 6 * k, 3, 2);
  scatter('animal', 'boar', 150 * k, 50 * k, 6 * k, 3, 2);
  scatter('animal', 'boar', 120 * k, 190 * k, 6 * k, 3, 2);
  scatter('animal', 'boar', 224 * k, 128 * k, 6 * k, 3, 2);

  // Trees: jungle trees in the jungle mask, palms on beaches. Dart throwing.
  const treeTries = Math.floor(S * S * 0.9);
  for (let i = 0; i < treeTries; i++) {
    const x = 1 + rand() * (S - 2);
    const z = 1 + rand() * (S - 2);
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
    if (h > 12 || slope > 1.0) continue;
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
