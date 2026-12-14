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
import { mulberry32 } from './noise';
import type { MapResource } from './types';

/** Meshes created for a map. Dispose with `view.dispose()`. */
export interface MapView {
  /** Terrain mesh. Use it for picking ground clicks (scene.pick ... mesh === view.ground). */
  ground: Mesh;
  water: Mesh;
  /** Hide a resource (e.g. a chopped tree). Called automatically when the map depletes it. */
  removeResource(id: number): void;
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
    Math.abs(map.heightAt(x + 0.7, z) - map.heightAt(x - 0.7, z)),
    Math.abs(map.heightAt(x, z + 0.7) - map.heightAt(x, z - 0.7)),
  ) / 1.4;
  let c: Color3;
  if (h < -0.8) c = PALETTE.riverBed;
  else if (h < 0.15) c = PALETTE.deepSand;
  else if (h < 1.0) c = PALETTE.sand;
  else if (h < 1.5) c = Color3.Lerp(PALETTE.sand, PALETTE.grass, (h - 1.0) / 0.5);
  else c = map.isForest(x, z) ? PALETTE.jungle : jitter > 0.5 ? PALETTE.grass : PALETTE.grassDark;
  for (const b of map.baseSpots) {
    const d = Math.hypot(x - b.x, z - b.z);
    if (d < b.radius - 2) c = Color3.Lerp(PALETTE.base, c, Math.max(0, (d - (b.radius - 8)) / 6));
  }
  if (h > 9 || slope > 0.9) c = Color3.Lerp(c, jitter > 0.5 ? PALETTE.rock : PALETTE.rockDark, Math.min(1, Math.max((h - 9) / 2, (slope - 0.9) * 2)));
  if (h > 18) c = Color3.Lerp(c, PALETTE.snow, Math.min(1, (h - 18) / 1.5));
  const j = 0.94 + jitter * 0.12;
  return new Color3(c.r * j, c.g * j, c.b * j);
}

function buildGround(scene: Scene, map: GameMap): Mesh {
  const S = map.size;
  const V = S + 1;
  const rand = mulberry32(map.seed + 17);
  // Flat-shaded low-poly: every triangle gets its own vertices and one colour.
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const P = (x: number, z: number) => [x, map.heights[z * V + x], z] as const;
  let vi = 0;
  const tri = (a: readonly number[], b: readonly number[], c: readonly number[]) => {
    const cx = (a[0] + b[0] + c[0]) / 3;
    const cz = (a[2] + b[2] + c[2]) / 3;
    const col = groundColor(map, cx, cz, rand());
    for (const p of [a, b, c]) {
      positions.push(p[0], p[1], p[2]);
      colors.push(col.r, col.g, col.b, 1);
    }
    indices.push(vi, vi + 1, vi + 2);
    vi += 3;
  };
  for (let z = 0; z < S; z++)
    for (let x = 0; x < S; x++) {
      const a = P(x, z), b = P(x + 1, z), c = P(x, z + 1), d = P(x + 1, z + 1);
      // alternate the diagonal for a less regular look; winding chosen so faces point up
      if ((x + z) % 2 === 0) {
        tri(a, b, c);
        tri(b, d, c);
      } else {
        tri(a, d, c);
        tri(a, b, d);
      }
    }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.colors = colors;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  vd.normals = normals;
  const mesh = new Mesh('map-ground', scene);
  vd.applyToMesh(mesh);
  const mat = new StandardMaterial('map-ground-mat', scene);
  mat.diffuseColor = Color3.White();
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

function paint(mesh: Mesh, color: Color3): Mesh {
  const n = mesh.getTotalVertices();
  const cols = new Array(n * 4);
  for (let i = 0; i < n; i++) {
    cols[i * 4] = color.r;
    cols[i * 4 + 1] = color.g;
    cols[i * 4 + 2] = color.b;
    cols[i * 4 + 3] = 1;
  }
  mesh.setVerticesData('color', cols);
  return mesh;
}

function merge(name: string, parts: Mesh[], scene: Scene): Mesh {
  const m = Mesh.MergeMeshes(parts, true, true)!;
  m.name = name;
  m.convertToFlatShadedMesh();
  const mat = new StandardMaterial(name + '-mat', scene);
  mat.diffuseColor = Color3.White();
  mat.specularColor = Color3.Black();
  m.material = mat;
  m.isPickable = false;
  return m;
}

function templates(scene: Scene): Record<string, Mesh> {
  const t: Record<string, Mesh> = {};
  const opts = { updatable: false };

  // jungle tree: trunk + two leafy blobs
  {
    const trunk = paint(MeshBuilder.CreateCylinder('t', { height: 3.2, diameterTop: 0.25, diameterBottom: 0.45, tessellation: 6, ...opts }, scene), C('#6b4a2b'));
    trunk.position.y = 1.6;
    const l1 = paint(MeshBuilder.CreateIcoSphere('l', { radius: 1.5, subdivisions: 1 }, scene), C('#2e7d32'));
    l1.position.y = 3.4;
    l1.scaling.y = 0.75;
    const l2 = paint(MeshBuilder.CreateIcoSphere('l', { radius: 1.05, subdivisions: 1 }, scene), C('#43a047'));
    l2.position.set(0.5, 4.3, 0.2);
    l2.scaling.y = 0.8;
    t['tree:jungle'] = merge('tree-jungle', [trunk, l1, l2], scene);
  }
  // fern / bush tree: low and wide
  {
    const trunk = paint(MeshBuilder.CreateCylinder('t', { height: 1.2, diameter: 0.3, tessellation: 5 }, scene), C('#5d4037'));
    trunk.position.y = 0.6;
    const l = paint(MeshBuilder.CreateCylinder('f', { height: 1.4, diameterTop: 0, diameterBottom: 3.0, tessellation: 7 }, scene), C('#388e3c'));
    l.position.y = 1.7;
    const l2 = paint(MeshBuilder.CreateCylinder('f', { height: 1.2, diameterTop: 0, diameterBottom: 2.2, tessellation: 7 }, scene), C('#4caf50'));
    l2.position.y = 2.5;
    t['tree:fern'] = merge('tree-fern', [trunk, l, l2], scene);
  }
  // palm: leaning trunk + flat fronds
  {
    const trunk = paint(MeshBuilder.CreateCylinder('t', { height: 4.5, diameterTop: 0.2, diameterBottom: 0.35, tessellation: 5 }, scene), C('#8d6e4a'));
    trunk.position.set(0.35, 2.2, 0);
    trunk.rotation.z = -0.15;
    const parts: Mesh[] = [trunk];
    for (let i = 0; i < 6; i++) {
      const f = paint(MeshBuilder.CreateBox('f', { width: 2.2, height: 0.08, depth: 0.5 }, scene), C(i % 2 ? '#558b2f' : '#689f38'));
      const a = (i / 6) * Math.PI * 2;
      f.position.set(0.7 + Math.cos(a) * 1.0, 4.35, Math.sin(a) * 1.0);
      f.rotation.y = -a;
      f.rotation.z = -0.35;
      parts.push(f);
    }
    t['tree:palm'] = merge('tree-palm', parts, scene);
  }
  // boulder
  {
    const r = paint(MeshBuilder.CreateIcoSphere('r', { radius: 1.2, subdivisions: 1 }, scene), C('#9e9e9e'));
    r.scaling.set(1.1, 0.75, 0.9);
    r.position.y = 0.4;
    const r2 = paint(MeshBuilder.CreateIcoSphere('r', { radius: 0.6, subdivisions: 1 }, scene), C('#bdbdbd'));
    r2.position.set(0.8, 0.25, 0.5);
    t['rock:boulder'] = merge('rock-boulder', [r, r2], scene);
  }
  // berry bush
  {
    const b = paint(MeshBuilder.CreateIcoSphere('b', { radius: 0.8, subdivisions: 1 }, scene), C('#33691e'));
    b.position.y = 0.55;
    b.scaling.y = 0.8;
    const parts: Mesh[] = [b];
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4;
      const berry = paint(MeshBuilder.CreateIcoSphere('be', { radius: 0.13, subdivisions: 1 }, scene), C(i % 3 ? '#d81b60' : '#8e24aa'));
      berry.position.set(Math.cos(a) * 0.72, 0.45 + (i % 3) * 0.22, Math.sin(a) * 0.72);
      parts.push(berry);
    }
    t['berry:bush'] = merge('berry-bush', parts, scene);
  }
  // boar
  {
    const body = paint(MeshBuilder.CreateBox('a', { width: 1.3, height: 0.7, depth: 0.7 }, scene), C('#6d4c41'));
    body.position.y = 0.65;
    const head = paint(MeshBuilder.CreateBox('a', { width: 0.5, height: 0.5, depth: 0.5 }, scene), C('#5d4037'));
    head.position.set(0.85, 0.6, 0);
    const snout = paint(MeshBuilder.CreateBox('a', { width: 0.2, height: 0.25, depth: 0.3 }, scene), C('#f8bbd0'));
    snout.position.set(1.15, 0.5, 0);
    const parts = [body, head, snout];
    for (const [lx, lz] of [[0.4, 0.22], [0.4, -0.22], [-0.4, 0.22], [-0.4, -0.22]]) {
      const leg = paint(MeshBuilder.CreateBox('a', { width: 0.15, height: 0.35, depth: 0.15 }, scene), C('#4e342e'));
      leg.position.set(lx, 0.17, lz);
      parts.push(leg);
    }
    t['animal:boar'] = merge('animal-boar', parts, scene);
  }
  // turtle
  {
    const shell = paint(MeshBuilder.CreateIcoSphere('s', { radius: 0.7, subdivisions: 1 }, scene), C('#558b2f'));
    shell.scaling.y = 0.5;
    shell.position.y = 0.3;
    const head = paint(MeshBuilder.CreateIcoSphere('h', { radius: 0.2, subdivisions: 1 }, scene), C('#9ccc65'));
    head.position.set(0.8, 0.25, 0);
    t['animal:turtle'] = merge('animal-turtle', [shell, head], scene);
  }
  return t;
}

function buildResources(scene: Scene, map: GameMap) {
  const tmpl = templates(scene);
  const slots = new Map<number, { mesh: Mesh; index: number }>();
  const groups = new Map<string, MapResource[]>();
  for (const r of map.resources) {
    const key = `${r.type}:${r.variant}`;
    if (!tmpl[key]) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  const matrixFor = (r: MapResource) =>
    Matrix.Compose(
      new Vector3(r.scale, r.scale, r.scale),
      Quaternion.FromEulerAngles(0, r.rotation, 0),
      new Vector3(r.x, map.heightAt(r.x, r.z) - 0.05, r.z),
    );
  for (const [key, mesh] of Object.entries(tmpl)) {
    const list = groups.get(key) ?? [];
    if (!list.length) {
      mesh.setEnabled(false);
      continue;
    }
    const buf = new Float32Array(list.length * 16);
    list.forEach((r, i) => {
      matrixFor(r).copyToArray(buf, i * 16);
      slots.set(r.id, { mesh, index: i });
    });
    mesh.thinInstanceSetBuffer('matrix', buf, 16, false);
    list.forEach((r, i) => {
      if (r.amount <= 0) mesh.thinInstanceSetMatrixAt(i, Matrix.Scaling(0, 0, 0));
    });
  }
  return {
    remove(id: number) {
      const s = slots.get(id);
      if (!s) return;
      s.mesh.thinInstanceSetMatrixAt(s.index, Matrix.Scaling(0, 0, 0));
      slots.delete(id);
    },
    dispose() {
      for (const m of Object.values(tmpl)) m.dispose();
    },
  };
}
