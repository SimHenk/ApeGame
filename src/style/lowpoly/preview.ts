/**
 * Low-poly style preview: builds one small diorama (hut, barracks, tower, units,
 * trees, rocks, bush, boar) with the real game models, then re-renders it in a
 * chosen style. Open preview.html?style=current|faceted|gem|blocky.
 *
 * It does not change the game: each style only swaps MeshBuilder's primitives
 * inside this page before the real MeshFactory / map templates are called.
 */
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
  Matrix,
  Quaternion,
} from '@babylonjs/core';
import { MeshFactory } from '../../game/meshes';
import { templates } from '../../map/render';
import { fbm } from '../../map/noise';
import { getTexture } from '../textures';
import type { UnitLook } from '../../data/types';

type StyleId = 'current' | 'faceted' | 'gem' | 'blocky';

interface StyleDef {
  title: string;
  /** cap sphere segments / cylinder + torus tessellation / icosphere subdivisions */
  sphere: number;
  cyl: number;
  torus: number;
  ico: number;
  /** replace round shapes with boxes */
  boxes: boolean;
  flat: boolean;
  textures: boolean;
  groundStep: number;
  terraces: boolean;
  saturation: number;
  warmth: number;
  sky: string;
}

const STYLES: Record<StyleId, StyleDef> = {
  current: { title: 'Current look', sphere: 99, cyl: 99, torus: 99, ico: 99, boxes: false, flat: false, textures: true, groundStep: 2, terraces: false, saturation: 1, warmth: 0, sky: '#8cbde6' },
  faceted: { title: 'A. Faceted', sphere: 4, cyl: 6, torus: 6, ico: 2, boxes: false, flat: true, textures: false, groundStep: 3, terraces: false, saturation: 1.05, warmth: 0.02, sky: '#9ccbe8' },
  gem: { title: 'B. Ultra-low', sphere: 2, cyl: 5, torus: 4, ico: 1, boxes: false, flat: true, textures: false, groundStep: 5, terraces: false, saturation: 1.3, warmth: 0.06, sky: '#f3d9a8' },
  blocky: { title: 'C. Blocky', sphere: 2, cyl: 4, torus: 4, ico: 1, boxes: true, flat: true, textures: false, groundStep: 2, terraces: true, saturation: 1.2, warmth: 0.03, sky: '#a8dcf0' },
};

const params = new URLSearchParams(location.search);
const styleId = (params.get('style') ?? 'faceted') as StyleId;
const ST = STYLES[styleId] ?? STYLES.faceted;

// ------------------------------------------------------------ primitive swaps

function patchMeshBuilder(st: StyleDef) {
  const MB = MeshBuilder as unknown as Record<string, (...a: any[]) => Mesh>;
  const sphere = MB.CreateSphere;
  const cyl = MB.CreateCylinder;
  const torus = MB.CreateTorus;
  const ico = MB.CreateIcoSphere;
  const box = MB.CreateBox;

  MB.CreateSphere = (name: string, o: any, scene: Scene) => {
    if (st.boxes) {
      const d = (o.diameter ?? 1) * ((o.diameter ?? 1) < 0.2 ? 1 : 0.82);
      if (o.slice) {
        // half sphere (hair caps): a flat slab sitting on top
        const m = box(name, { width: d * 1.02, height: d * 0.42, depth: d * 1.02 }, scene);
        m.bakeTransformIntoVertices(Matrix.Translation(0, d * 0.18, 0));
        return m;
      }
      return box(name, { size: d }, scene);
    }
    return sphere(name, { ...o, segments: Math.min(o.segments ?? 32, st.sphere) }, scene);
  };
  MB.CreateCylinder = (name: string, o: any, scene: Scene) => {
    const t = Math.min(o.tessellation ?? 24, st.cyl);
    if (st.boxes && (o.diameterTop ?? o.diameter ?? 1) > 0.001 && !o.arc) {
      const top = o.diameterTop ?? o.diameter ?? 1;
      const bot = o.diameterBottom ?? o.diameter ?? 1;
      if (o.tessellation === 3) return cyl(name, { ...o, tessellation: 3 }, scene); // keep A-frame roofs
      if (top < bot * 0.3 && o.height > 1) return cyl(name, { ...o, tessellation: 4 }, scene); // tapered roofs: pyramids
      const w = Math.max(top, bot) * 0.8;
      return box(name, { width: w, height: o.height ?? 2, depth: w }, scene);
    }
    return cyl(name, { ...o, tessellation: Math.max(3, t) }, scene);
  };
  MB.CreateTorus = (name: string, o: any, scene: Scene) =>
    torus(name, { ...o, tessellation: Math.max(3, Math.min(o.tessellation ?? 16, st.torus)) }, scene);
  MB.CreateIcoSphere = (name: string, o: any, scene: Scene) => {
    if (st.boxes) {
      const r = o.radius ?? 1;
      return box(name, { size: r * 1.6, updatable: true }, scene);
    }
    return ico(name, { ...o, subdivisions: Math.min(o.subdivisions ?? 4, st.ico) }, scene);
  };
}

// ------------------------------------------------------------ colour tweak

function tweak(c: Color3): Color3 {
  const g = (c.r + c.g + c.b) / 3;
  const s = ST.saturation;
  const r = g + (c.r - g) * s + ST.warmth;
  const gg = g + (c.g - g) * s + ST.warmth * 0.3;
  const b = g + (c.b - g) * s - ST.warmth;
  return new Color3(Math.min(1, Math.max(0, r)), Math.min(1, Math.max(0, gg)), Math.min(1, Math.max(0, b)));
}

// ------------------------------------------------------------ scene

const canvas = document.getElementById('c') as HTMLCanvasElement;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
const scene = new Scene(engine);
scene.clearColor = Color4.FromColor3(Color3.FromHexString(ST.sky));
scene.ambientColor = new Color3(0.3, 0.3, 0.3);
const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, -0.3), scene);
hemi.intensity = ST.flat ? 0.55 : 0.65;
hemi.groundColor = new Color3(0.35, 0.32, 0.28);
const sun = new DirectionalLight('sun', new Vector3(-0.5, -1, 0.35), scene);
sun.intensity = ST.flat ? 0.95 : 0.75;
if (styleId === 'gem') sun.diffuse = new Color3(1, 0.93, 0.8);
sun.position = new Vector3(30, 60, -20);

if (styleId !== 'current') patchMeshBuilder(ST);

const factory = new MeshFactory(scene);
const teamBlue = '#2f7fe0';
const teamRed = '#d63a3a';

// ground ---------------------------------------------------------------
const SIZE = 64;
const H = (x: number, z: number) => {
  const d = Math.hypot(x, z);
  const hill = Math.max(0, d - 14) * 0.12;
  let h = (fbm(x / 14 + 3, z / 14 + 7, 5) - 0.5) * 3 + hill * (0.5 + fbm(x / 9, z / 9, 9));
  // pond in the front-left
  const pd = Math.hypot(x + 15, z + 13);
  if (pd < 7) h -= (7 - pd) * 0.35;
  return d < 11 ? h * Math.max(0, (d - 7) / 4) : h;
};
const groundCol = (x: number, z: number, h: number): Color3 => {
  const grass = Color3.Lerp(Color3.FromHexString('#4f8a3a'), Color3.FromHexString('#6aa84f'), fbm(x / 7, z / 7, 2));
  let c = grass;
  const d = Math.hypot(x - 1, z + 1);
  if (d < 12) c = Color3.Lerp(Color3.FromHexString('#a8915f'), grass, Math.max(0, (d - 7) / 5));
  if (h < -0.3) c = Color3.FromHexString('#d8c48a');
  if (h > 3.2) c = Color3.Lerp(c, Color3.FromHexString('#8a8178'), Math.min(1, (h - 3.2) / 1.2));
  return tweak(c);
};

function buildGround() {
  const half = SIZE / 2;
  if (ST.terraces) {
    // voxel tiles: one box per cell, height snapped to 0.5 m
    const cell = ST.groundStep;
    const tile = MeshBuilder.CreateBox('tile', { size: 1 }, scene);
    const mat = new StandardMaterial('tile-m', scene);
    mat.specularColor = Color3.Black();
    tile.material = mat;
    const mats: number[] = [];
    const cols: number[] = [];
    for (let z = -half; z < half; z += cell)
      for (let x = -half; x < half; x += cell) {
        const h = Math.round(H(x + cell / 2, z + cell / 2) * 2) / 2;
        const bottom = -4;
        const m = Matrix.Compose(new Vector3(cell, h - bottom, cell), Quaternion.Identity(), new Vector3(x + cell / 2, (h + bottom) / 2, z + cell / 2));
        mats.push(...m.asArray());
        const c = groundCol(x, z, h);
        const v = 0.94 + ((Math.abs(x * 7 + z * 13) % 5) / 5) * 0.08;
        cols.push(c.r * v, c.g * v, c.b * v, 1);
      }
    tile.thinInstanceSetBuffer('matrix', new Float32Array(mats), 16, true);
    tile.thinInstanceSetBuffer('color', new Float32Array(cols), 4, true);
    tile.receiveShadows = true;
    return tile;
  }
  const step = ST.groundStep;
  const xs: number[] = [];
  for (let v = -half; v <= half; v += step) xs.push(v);
  const n = xs.length;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const z of xs)
    for (const x of xs) {
      const jx = ST.flat ? (fbm(x * 3.1, z * 1.7, 4) - 0.5) * step * 0.5 : 0;
      const jz = ST.flat ? (fbm(x * 1.3, z * 2.9, 6) - 0.5) * step * 0.5 : 0;
      const edge = Math.abs(x) === half || Math.abs(z) === half;
      const px = edge ? x : x + jx;
      const pz = edge ? z : z + jz;
      const h = H(px, pz);
      positions.push(px, h, pz);
      const c = groundCol(px, pz, h);
      colors.push(c.r, c.g, c.b, 1);
      uvs.push(px / 7, pz / 7);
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
  const mesh = new Mesh('ground', scene);
  vd.applyToMesh(mesh, true);
  const mat = new StandardMaterial('ground-m', scene);
  mat.specularColor = Color3.Black();
  if (ST.textures) mat.diffuseTexture = getTexture(scene, 'ground');
  mesh.material = mat;
  if (ST.flat) mesh.convertToFlatShadedMesh();
  mesh.receiveShadows = true;
  return mesh;
}
const ground = buildGround();

const water = MeshBuilder.CreateGround('water', { width: 18, height: 18 }, scene);
water.position.set(-15, -0.45, -13);
const wm = new StandardMaterial('water-m', scene);
wm.diffuseColor = tweak(Color3.FromHexString('#2f8fbf'));
wm.emissiveColor = ST.flat ? Color3.FromHexString('#082638') : Color3.FromHexString('#0e3550');
wm.specularColor = new Color3(0.4, 0.4, 0.4);
wm.alpha = ST.flat ? 0.9 : 0.78;
water.material = wm;

// models ------------------------------------------------------------------
const placed: TransformNode[] = [];
function put(node: TransformNode, x: number, z: number, ry = 0) {
  node.position.set(x, H(x, z), z);
  node.rotation.y = ry;
  placed.push(node);
}

put(factory.building('mainHut', 7, teamBlue), 0, 0, 0.3);
put(factory.building('barracks', 6, teamBlue), 10, 5, -0.4);
put(factory.building('tower', 3, teamBlue), -8, 7, 0.2);
put(factory.building('storage', 4, teamBlue), 9, -6, 0.5);

const units: [UnitLook, number, number, number, string?][] = [
  ['worker', -2.5, -6, 2.6, 'axe'],
  ['worker', 3, -7, -2.8, 'hammer'],
  ['spear', -5.5, -3.5, 2.2],
  ['carrier', -7, -1, 1.9],
  ['leader', 4.5, -4.5, -2.5],
  ['archer', 6.5, 0, -1.4],
];
for (const [look, x, z, ry, tool] of units) {
  const u = factory.unit(look, teamBlue);
  u.rig.axe.setEnabled(tool === 'axe');
  u.rig.hammer.setEnabled(tool === 'hammer');
  if (tool === 'axe') u.rig.loads.wood.setEnabled(false);
  // slight pose so they are not stiff
  u.rig.arms[1].rotation.x = tool ? -0.9 : -0.3;
  u.rig.legs[0].rotation.x = -0.25;
  u.rig.legs[1].rotation.x = 0.25;
  put(u.root, x, z, ry);
}
// a rival scout at the edge
{
  const u = factory.unit('spear', teamRed);
  u.rig.axe.setEnabled(false);
  u.rig.hammer.setEnabled(false);
  put(u.root, 17, -12, -0.9);
}

const tmpl = templates(scene);
// one-colour vertex paint: tweak colours there too
for (const m of Object.values(tmpl)) {
  const cols = m.getVerticesData(VertexBuffer.ColorKind);
  if (!cols) continue;
  for (let i = 0; i < cols.length; i += 4) {
    const c = tweak(new Color3(cols[i], cols[i + 1], cols[i + 2]));
    cols[i] = c.r;
    cols[i + 1] = c.g;
    cols[i + 2] = c.b;
  }
  m.setVerticesData(VertexBuffer.ColorKind, cols);
}

// materials: colour tweak + drop textures for the low-poly styles
for (const m of scene.materials) {
  if (!(m instanceof StandardMaterial) || m === wm) continue;
  if (m.name.startsWith('m#')) m.diffuseColor = tweak(m.diffuseColor);
  if (!ST.textures) m.diffuseTexture = null;
  if (ST.flat) m.specularColor = Color3.Black();
}

// flat shading for every real mesh (before instancing)
if (ST.flat)
  for (const m of scene.meshes.slice())
    if (m instanceof Mesh && m !== ground && m !== water && m.getTotalVertices() > 0 && !m.hasThinInstances) m.convertToFlatShadedMesh();

const resources: [string, number, number, number, number][] = [
  ['tree:jungle', 16, 12, 0.3, 1.1],
  ['tree:jungle', 21, 6, 1.4, 0.95],
  ['tree:fern', 13, 17, 2.1, 1],
  ['tree:palm', -17, 3, 0.4, 1.05],
  ['tree:palm', -13, -4, 2.4, 0.9],
  ['tree:jungle', -4, 17, 0.9, 1.15],
  ['tree:fern', -12, 14, 0.2, 0.9],
  ['tree:jungle', 2, 21, 2.6, 1],
  ['tree:fern', 23, -2, 1.1, 0.85],
  ['rock:boulder', -18, -2.5, 0.5, 1.1],
  ['rock:boulder', -21, 9, 2.5, 0.9],
  ['iron:ore', 19, -6, 1.2, 0.9],
  ['berry:bush', -9, -9, 0, 1],
  ['berry:bush', -6.5, -11, 1.8, 0.85],
  ['animal:boar', 13, -12, 2.2, 1],
];
const used = new Set<string>();
for (const [key, x, z, ry, s] of resources) {
  const src = tmpl[key];
  const inst = used.has(key) ? src.createInstance(key + x) : src;
  used.add(key);
  inst.scaling.setAll(s);
  inst.position.set(x, H(x, z) - 0.05, z);
  inst.rotation.y = ry;
}
for (const [k, m] of Object.entries(tmpl)) if (!used.has(k)) m.setEnabled(false);

// shadows -------------------------------------------------------------------
const shadows = new ShadowGenerator(2048, sun);
shadows.bias = 0.0015;
shadows.usePercentageCloserFiltering = true;
shadows.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
for (const m of scene.meshes) if (m !== ground && m !== water && m.isEnabled()) shadows.addShadowCaster(m, false);

// camera: same tilt as the game, a bit closer
const close = params.get('view') === 'close';
const cam = close
  ? new ArcRotateCamera('cam', -Math.PI / 2 - 0.2, 1.1, 16, new Vector3(-0.5, 1.2, -3), scene)
  : new ArcRotateCamera('cam', -Math.PI / 2 - 0.35, 0.92, 36, new Vector3(1, 0, 0), scene);
cam.fov = 0.7;
cam.attachControl(canvas, true);

// triangle count of the models (not ground) for the label
let tris = 0;
for (const m of scene.meshes) {
  if (m === ground || m === water || !m.isEnabled() || !m.isVisible) continue;
  const idx = m.getTotalIndices();
  tris += idx / 3;
}
const label = document.getElementById('label')!;
label.textContent = `${ST.title}  ·  ${Math.round(tris).toLocaleString('en')} triangles in models`;

scene.executeWhenReady(() => {
  scene.render();
  (window as any).__ready = true;
});
engine.runRenderLoop(() => scene.render());
window.addEventListener('resize', () => engine.resize());
