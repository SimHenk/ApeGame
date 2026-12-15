import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  Quaternion,
  Scene,
  StandardMaterial,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import type { GameMap } from './GameMap';
import { WATER_LEVEL } from './GameMap';
import { fbm, smoothstep } from './noise';
import { getTexture, type TextureKind } from '../style/textures';
import { tone } from '../style/tone';
import type { MapResource } from './types';

/** Meshes created for a map. Dispose with `view.dispose()`. */
export interface MapView {
  /** Terrain mesh. Use it for picking ground clicks (scene.pick ... mesh === view.ground). */
  ground: Mesh;
  water: Mesh;
  /** Hide a resource (e.g. a chopped tree). Called automatically when the map depletes it. */
  removeResource(id: number): void;
  /** Shrink a resource as it gets used up. `fill` runs from 1 (untouched) to 0 (empty). */
  updateResource(id: number, fill: number): void;
  dispose(): void;
}

const C = (hex: string) => Color3.FromHexString(hex);
const PALETTE = {
  riverBed: C('#3d6b5e'),
  deepSand: C('#d8c48a'),
  sand: C('#e8d49a'),
  grass: C('#6aa84f'),
  grassDark: C('#4f8a3a'),
  jungle: C('#2f6b2a'),
  rock: C('#8a8178'),
  rockDark: C('#6b635b'),
  snow: C('#f2f4f7'),
  base: C('#a8915f'),
};

/** Build all meshes for the map in a Babylon scene. */
export function createMapMeshes(scene: Scene, map: GameMap): MapView {
  const ground = buildGround(scene, map);
  const water = buildWater(scene, map);
  const resources = buildResources(scene, map);
  const unsubscribe = map.onResourceDepleted((r) => resources.remove(r.id));
  return {
    ground,
    water,
    removeResource: (id) => resources.remove(id),
    updateResource: (id, fill) => resources.setFill(id, fill),
    dispose() {
      unsubscribe();
      ground.dispose();
      water.dispose();
      resources.dispose();
    },
  };
}

// ---------------------------------------------------------------- ground

function groundColor(map: GameMap, x: number, z: number, jitter: number): Color3 {
  const h = map.heightAt(x, z);
  const slope = Math.max(
    Math.abs(map.heightAt(x + 1, z) - map.heightAt(x - 1, z)),
    Math.abs(map.heightAt(x, z + 1) - map.heightAt(x, z - 1)),
  ) / 2;
  let c: Color3;
  if (h < -0.8) c = PALETTE.riverBed;
  else if (h < 0.15) c = PALETTE.deepSand;
  else if (h < 1.0) c = PALETTE.sand;
  else if (h < 1.5) c = Color3.Lerp(PALETTE.sand, PALETTE.grass, (h - 1.0) / 0.5);
  else {
    const grass = Color3.Lerp(PALETTE.grassDark, PALETTE.grass, jitter);
    c = map.isForest(x, z) ? Color3.Lerp(PALETTE.jungle, grass, 0.25) : grass;
  }
  for (const b of map.baseSpots) {
    const d = Math.hypot(x - b.x, z - b.z);
    if (d < b.radius - 2) c = Color3.Lerp(PALETTE.base, c, Math.max(0, (d - (b.radius - 8)) / 6));
  }
  if (h > 9 || slope > 0.9) c = Color3.Lerp(c, Color3.Lerp(PALETTE.rockDark, PALETTE.rock, jitter), Math.min(1, Math.max((h - 9) / 2, (slope - 0.9) * 2)));
  if (h > 18) c = Color3.Lerp(c, PALETTE.snow, Math.min(1, (h - 18) / 1.5));
  return c;
}

/** Ground: a smooth-shaded 2 m grid with soft colour patches and a tiling detail texture. */
function buildGround(scene: Scene, map: GameMap): Mesh {
  const S = map.size;
  const V = S + 1;
  const STEP = 2;
  const xs: number[] = [];
  for (let x = 0; x < S; x += STEP) xs.push(x);
  xs.push(S);
  const n = xs.length;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const z of xs)
    for (const x of xs) {
      positions.push(x, map.heights[z * V + x], z);
      const patch = fbm(x / 9, z / 9, map.seed + 77);
      const c = groundColor(map, x, z, smoothstep(0.3, 0.7, patch));
      const j = 0.95 + 0.1 * fbm(x / 3, z / 3, map.seed + 78);
      colors.push(c.r * j, c.g * j, c.b * j, 1);
      uvs.push(x / 7, z / 7);
    }
  for (let iz = 0; iz < n - 1; iz++)
    for (let ix = 0; ix < n - 1; ix++) {
      const a = iz * n + ix;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      if ((ix + iz) % 2 === 0) indices.push(a, b, c, b, d, c);
      else indices.push(a, d, c, a, b, d);
    }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.colors = colors;
  vd.uvs = uvs;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  vd.normals = normals;
  const mesh = new Mesh('map-ground', scene);
  vd.applyToMesh(mesh);
  const mat = new StandardMaterial('map-ground-mat', scene);
  mat.diffuseColor = Color3.White();
  mat.diffuseTexture = getTexture(scene, 'ground');
  mat.specularColor = Color3.Black();
  mesh.material = mat;
  mesh.isPickable = true;
  mesh.freezeWorldMatrix();
  return mesh;
}

function buildWater(scene: Scene, map: GameMap): Mesh {
  const S = map.size;
  const water = MeshBuilder.CreateGround('map-water', { width: S + 400, height: S + 400, subdivisions: 1 }, scene);
  water.position.set(S / 2, WATER_LEVEL - 0.05, S / 2);
  const mat = new StandardMaterial('map-water-mat', scene);
  mat.diffuseColor = C('#2f8fbf');
  mat.emissiveColor = C('#0e3550');
  mat.specularColor = new Color3(0.4, 0.4, 0.4);
  mat.specularPower = 64;
  mat.alpha = 0.78;
  water.material = mat;
  water.isPickable = false;
  return water;
}

// ---------------------------------------------------------------- resources

const texMats = new WeakMap<Scene, Map<TextureKind, StandardMaterial>>();
function texMat(scene: Scene, kind: TextureKind): StandardMaterial {
  let m = texMats.get(scene);
  if (!m) texMats.set(scene, (m = new Map()));
  let mat = m.get(kind);
  if (!mat) {
    mat = new StandardMaterial('res-' + kind, scene);
    mat.diffuseColor = Color3.White();
    mat.diffuseTexture = getTexture(scene, kind);
    mat.specularColor = new Color3(0.04, 0.04, 0.04);
    m.set(kind, mat);
  }
  return mat;
}

/** Give a template part one colour (vertex colours) and a texture. */
function paint(mesh: Mesh, color: Color3, tex: TextureKind, scene: Scene): Mesh {
  color = tone(color);
  const n = mesh.getTotalVertices();
  const cols = new Array(n * 4);
  for (let i = 0; i < n; i++) {
    cols[i * 4] = color.r;
    cols[i * 4 + 1] = color.g;
    cols[i * 4 + 2] = color.b;
    cols[i * 4 + 3] = 1;
  }
  mesh.setVerticesData('color', cols);
  mesh.material = texMat(scene, tex);
  return mesh;
}

function merge(name: string, parts: Mesh[]): Mesh {
  // multiMaterial keeps each part's textured material (bark, leaves, stone...)
  const m = Mesh.MergeMeshes(parts, true, true, undefined, false, true)!;
  m.name = name;
  m.isPickable = false;
  return m;
}

/** Wobble the vertices of a sphere-ish mesh a little so it looks hand-made, not perfect. */
function lumpy(mesh: Mesh, amount: number, seed: number): Mesh {
  const pos = mesh.getVerticesData('position')!;
  const rand = (i: number) => {
    const v = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  // move vertices that share a position by the same amount, so no cracks open
  const key = (i: number) => `${pos[i].toFixed(3)},${pos[i + 1].toFixed(3)},${pos[i + 2].toFixed(3)}`;
  const offs = new Map<string, number>();
  for (let i = 0; i < pos.length; i += 3) {
    const kk = key(i);
    if (!offs.has(kk)) offs.set(kk, 1 + (rand(offs.size) - 0.5) * amount);
    const f = offs.get(kk)!;
    pos[i] *= f;
    pos[i + 1] *= f;
    pos[i + 2] *= f;
  }
  mesh.updateVerticesData('position', pos);
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, mesh.getIndices()!, normals);
  // smooth: vertices at the same spot share one averaged normal
  const sum = new Map<string, [number, number, number]>();
  for (let i = 0; i < pos.length; i += 3) {
    const kk = key(i);
    const acc = sum.get(kk) ?? [0, 0, 0];
    acc[0] += normals[i];
    acc[1] += normals[i + 1];
    acc[2] += normals[i + 2];
    sum.set(kk, acc);
  }
  for (let i = 0; i < pos.length; i += 3) {
    const [x, y, z] = sum.get(key(i))!;
    const l = Math.hypot(x, y, z) || 1;
    normals[i] = x / l;
    normals[i + 1] = y / l;
    normals[i + 2] = z / l;
  }
  mesh.updateVerticesData('normal', normals);
  return mesh;
}

export function templates(scene: Scene): Record<string, Mesh> {
  const t: Record<string, Mesh> = {};
  const P = (m: Mesh, hex: string, tex: TextureKind) => paint(m, C(hex), tex, scene);
  const blob = (r: number, seed: number) =>
    lumpy(MeshBuilder.CreateIcoSphere('b', { radius: r, subdivisions: 2, flat: false, updatable: true }, scene), 0.22, seed);

  // jungle tree: chunky curved trunk with round, puffy leaf blobs
  {
    const trunk = P(MeshBuilder.CreateCylinder('t', { height: 3.2, diameterTop: 0.32, diameterBottom: 0.6, tessellation: 16 }, scene), '#7a5634', 'bark');
    trunk.position.y = 1.6;
    trunk.rotation.z = 0.06;
    const l1 = P(blob(1.55, 1), '#3f8f3a', 'leaf');
    l1.position.set(0, 3.6, 0);
    l1.scaling.y = 0.8;
    const l2 = P(blob(1.05, 2), '#57a845', 'leaf');
    l2.position.set(0.6, 4.55, 0.25);
    const l3 = P(blob(0.85, 3), '#4b9b3f', 'leaf');
    l3.position.set(-0.75, 4.2, -0.35);
    t['tree:jungle'] = merge('tree-jungle', [trunk, l1, l2, l3]);
  }
  // fern / bush tree: low, wide, three stacked cones
  {
    const trunk = P(MeshBuilder.CreateCylinder('t', { height: 1.2, diameter: 0.34, tessellation: 16 }, scene), '#6a4a33', 'bark');
    trunk.position.y = 0.6;
    const parts = [trunk];
    [[3.0, 1.5, 1.6, '#3f8f3a'], [2.3, 1.3, 2.35, '#4ea544'], [1.5, 1.1, 3.0, '#5cb24f']].forEach(([d, h, y, c]) => {
      const l = P(MeshBuilder.CreateCylinder('f', { height: h as number, diameterTop: 0.1, diameterBottom: d as number, tessellation: 16 }, scene), c as string, 'leaf');
      l.position.y = y as number;
      parts.push(l);
    });
    t['tree:fern'] = merge('tree-fern', parts);
  }
  // palm: bendy trunk + drooping fronds + coconuts
  {
    const parts: Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const seg = P(MeshBuilder.CreateCylinder('t', { height: 1.25, diameterTop: 0.26 - i * 0.02, diameterBottom: 0.36 - i * 0.03, tessellation: 16 }, scene), i % 2 ? '#9a7a52' : '#8d6e4a', 'bark');
      seg.position.set(0.12 * i * i * 0.5, 0.6 + i * 1.12, 0);
      seg.rotation.z = -0.12 * i;
      parts.push(seg);
    }
    for (let i = 0; i < 7; i++) {
      const f = P(MeshBuilder.CreateBox('f', { width: 2.3, height: 0.06, depth: 0.55 }, scene), i % 2 ? '#5b9a32' : '#71b03f', 'leaf');
      const a = (i / 7) * Math.PI * 2;
      f.position.set(0.9 + Math.cos(a) * 1.0, 4.4, Math.sin(a) * 1.0);
      f.rotation.y = -a;
      f.rotation.z = -0.45;
      parts.push(f);
    }
    for (let i = 0; i < 3; i++) {
      const nut = P(MeshBuilder.CreateSphere('c', { diameter: 0.3, segments: 10 }, scene), '#6b4a2b', 'grain');
      nut.position.set(0.85 + Math.cos(i * 2.1) * 0.25, 4.15, Math.sin(i * 2.1) * 0.25);
      parts.push(nut);
    }
    t['tree:palm'] = merge('tree-palm', parts);
  }
  // boulder: round lumpy stones
  {
    const r = P(blob(1.2, 4), '#9c9a94', 'stone');
    r.scaling.set(1.1, 0.72, 0.95);
    r.position.y = 0.4;
    const r2 = P(blob(0.62, 5), '#b4b0a8', 'stone');
    r2.position.set(0.85, 0.25, 0.5);
    const r3 = P(blob(0.4, 6), '#8b8780', 'stone');
    r3.position.set(-0.7, 0.15, -0.75);
    t['rock:boulder'] = merge('rock-boulder', [r, r2, r3]);
  }
  // iron ore: dark rusty boulder with orange-brown streaks
  {
    const r = P(blob(1.1, 11), '#5a4c46', 'stone');
    r.scaling.set(1.05, 0.8, 0.95);
    r.position.y = 0.4;
    const parts: Mesh[] = [r];
    for (let i = 0; i < 5; i++) {
      const a = i * 1.3;
      const vein = P(blob(0.28, 12 + i), i % 2 ? '#b5651d' : '#8e4a1c', 'stone');
      vein.position.set(Math.cos(a) * 0.75, 0.35 + (i % 3) * 0.2, Math.sin(a) * 0.7);
      parts.push(vein);
    }
    const r2 = P(blob(0.5, 18), '#4a3f3a', 'stone');
    r2.position.set(-0.8, 0.2, 0.55);
    parts.push(r2);
    t['iron:ore'] = merge('iron-ore', parts);
  }
  // berry bush: puffy bush with big shiny berries
  {
    const b = P(blob(0.85, 7), '#3e7a24', 'leaf');
    b.position.y = 0.6;
    b.scaling.y = 0.82;
    const b2 = P(blob(0.55, 8), '#4b8d2c', 'leaf');
    b2.position.set(0.45, 0.45, 0.35);
    const parts: Mesh[] = [b, b2];
    for (let i = 0; i < 8; i++) {
      const a = i * 2.4;
      const berry = P(MeshBuilder.CreateSphere('be', { diameter: 0.28, segments: 10 }, scene), i % 3 ? '#e0245e' : '#8e24aa', 'grain');
      berry.position.set(Math.cos(a) * 0.75, 0.4 + (i % 3) * 0.22, Math.sin(a) * 0.75);
      parts.push(berry);
    }
    t['berry:bush'] = merge('berry-bush', parts);
  }
  // boar: round body, big snout, tusks, stubby legs
  {
    const body = P(blob(0.62, 9), '#6d4c41', 'fur');
    body.scaling.set(1.25, 0.85, 0.9);
    body.position.y = 0.7;
    const head = P(MeshBuilder.CreateSphere('a', { diameter: 0.62, segments: 10 }, scene), '#5d4037', 'fur');
    head.position.set(0.8, 0.72, 0);
    const snout = P(MeshBuilder.CreateCylinder('a', { height: 0.22, diameter: 0.3, tessellation: 16 }, scene), '#f4a7b9', 'grain');
    snout.rotation.z = Math.PI / 2;
    snout.position.set(1.12, 0.66, 0);
    const parts = [body, head, snout];
    for (const side of [-1, 1]) {
      const tusk = P(MeshBuilder.CreateCylinder('a', { height: 0.22, diameterTop: 0, diameterBottom: 0.07, tessellation: 4 }, scene), '#f2ead8', 'grain');
      tusk.position.set(1.08, 0.6, side * 0.13);
      tusk.rotation.z = -0.5;
      const ear = P(MeshBuilder.CreateCylinder('a', { height: 0.18, diameterTop: 0, diameterBottom: 0.16, tessellation: 4 }, scene), '#4e342e', 'fur');
      ear.position.set(0.72, 1.02, side * 0.17);
      parts.push(tusk, ear);
    }
    for (const [lx, lz] of [[0.38, 0.22], [0.38, -0.22], [-0.38, 0.22], [-0.38, -0.22]]) {
      const leg = P(MeshBuilder.CreateCylinder('a', { height: 0.4, diameter: 0.16, tessellation: 16 }, scene), '#4e342e', 'fur');
      leg.position.set(lx, 0.2, lz);
      parts.push(leg);
    }
    t['animal:boar'] = merge('animal-boar', parts);
  }
  // turtle
  {
    const shell = P(blob(0.7, 10), '#5f8f31', 'stone');
    shell.scaling.y = 0.55;
    shell.position.y = 0.3;
    const head = P(MeshBuilder.CreateSphere('h', { diameter: 0.42, segments: 10 }, scene), '#9ccc65', 'grain');
    head.position.set(0.8, 0.3, 0);
    t['animal:turtle'] = merge('animal-turtle', [shell, head]);
  }
  return t;
}

function buildResources(scene: Scene, map: GameMap) {
  const tmpl = templates(scene);
  // where each live resource sits in its template's thin-instance buffer
  const slots = new Map<number, { mesh: Mesh; index: number; fill?: number }>();
  // reverse lookup: which resource id is at each index of each mesh
  const idsAt = new Map<Mesh, number[]>();
  const groups = new Map<string, MapResource[]>();
  for (const r of map.resources) {
    const key = `${r.type}:${r.variant}`;
    if (!tmpl[key]) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  const matrixFor = (r: MapResource, fill = 1) =>
    Matrix.Compose(
      new Vector3(r.scale * (0.45 + 0.55 * fill), r.scale * (0.35 + 0.65 * fill), r.scale * (0.45 + 0.55 * fill)),
      Quaternion.FromEulerAngles(0, r.rotation, 0),
      new Vector3(r.x, map.heightAt(r.x, r.z) - 0.05, r.z),
    );
  for (const [key, mesh] of Object.entries(tmpl)) {
    const list = groups.get(key) ?? [];
    if (!list.length) {
      mesh.setEnabled(false);
      continue;
    }
    const live = list.filter((r) => r.amount > 0);
    const buf = new Float32Array(Math.max(1, live.length) * 16);
    live.forEach((r, i) => {
      matrixFor(r).copyToArray(buf, i * 16);
      slots.set(r.id, { mesh, index: i });
    });
    idsAt.set(mesh, live.map((r) => r.id));
    mesh.thinInstanceSetBuffer('matrix', buf, 16, false);
    mesh.thinInstanceCount = live.length;
  }
  return {
    /**
     * Take a resource off the map for good. The last instance of the same
     * template moves into its slot and the instance count drops by one, so the
     * mesh, its shadow and its picking all forget it. (Scaling the instance to
     * zero hid the mesh but the shadow map kept drawing it.)
     */
    remove(id: number) {
      const s = slots.get(id);
      if (!s) return;
      slots.delete(id);
      const { mesh, index } = s;
      const ids = idsAt.get(mesh)!;
      const last = ids.length - 1;
      const data = mesh._thinInstanceDataStorage.matrixData!;
      if (index !== last) {
        data.copyWithin(index * 16, last * 16, last * 16 + 16);
        const movedId = ids[last];
        ids[index] = movedId;
        slots.get(movedId)!.index = index;
      }
      ids.pop();
      mesh.thinInstanceCount = ids.length;
      mesh.thinInstanceBufferUpdated('matrix');
      if (!ids.length) mesh.setEnabled(false);
    },
    /** Shrink a half-used resource, in 8 steps so the buffer isn't re-sent for every chop. */
    setFill(id: number, fill: number) {
      const s = slots.get(id);
      const r = map.getResource(id);
      if (!s || !r) return;
      const step = Math.ceil(Math.max(0, Math.min(1, fill)) * 8) / 8;
      if (s.fill === step) return;
      s.fill = step;
      matrixFor(r, step).copyToArray(s.mesh._thinInstanceDataStorage.matrixData!, s.index * 16);
      s.mesh.thinInstanceBufferUpdated('matrix');
    },
    dispose() {
      for (const m of Object.values(tmpl)) m.dispose();
    },
  };
}
