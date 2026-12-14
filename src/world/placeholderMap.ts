import {
  Color3,
  Mesh,
  MeshBuilder,
  Scene,
  StandardMaterial,
  Vector3,
} from '@babylonjs/core';
import type { MapData, MapProvider, MapResourceData, MapResourceKind, MapView } from './mapTypes';

/**
 * A simple flat stand-in map with forests, rocks and berry bushes around each
 * base, mirrored so both players get the same layout.
 */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AMOUNTS: Record<MapResourceKind, number> = { tree: 120, rock: 300, berry: 150, animal: 200, iron: 200 };

export function generatePlaceholderMap(seed = 1): MapData {
  const size = 160;
  const rand = mulberry32(seed);
  const resources: MapResourceData[] = [];
  const taken = new Set<string>();
  let nextId = 1;
  const base = { x: 30, z: 30 };

  const tryPlace = (type: MapResourceKind, x: number, z: number) => {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    const mx = size - 1 - cx;
    const mz = size - 1 - cz;
    if (cx < 2 || cz < 2 || cx > size - 3 || cz > size - 3) return;
    // keep base areas clear
    if (Math.hypot(cx - base.x, cz - base.z) < 11) return;
    if (Math.hypot(mx - base.x, mz - base.z) < 11) return;
    // stay off the mirror diagonal's own cell
    if (cx === mx && cz === mz) return;
    if (taken.has(`${cx},${cz}`) || taken.has(`${mx},${mz}`)) return;
    taken.add(`${cx},${cz}`);
    taken.add(`${mx},${mz}`);
    resources.push({ id: nextId++, type, x: cx + 0.5, z: cz + 0.5, amount: AMOUNTS[type] });
    resources.push({ id: nextId++, type, x: mx + 0.5, z: mz + 0.5, amount: AMOUNTS[type] });
  };

  const blob = (type: MapResourceKind, cx: number, cz: number, count: number, radius: number, density = 0.75) => {
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * radius;
      if (rand() > density) continue;
      tryPlace(type, cx + Math.cos(a) * r, cz + Math.sin(a) * r);
    }
  };

  // Near-base resources (mirrored automatically for the other base).
  blob('tree', base.x - 16, base.z + 8, 90, 7);
  blob('tree', base.x + 10, base.z - 17, 70, 6);
  blob('rock', base.x + 16, base.z + 6, 8, 2.2, 1);
  blob('berry', base.x - 6, base.z - 14, 8, 2.5, 1);
  blob('animal', base.x + 4, base.z + 17, 4, 2.5, 1);
  // Contested middle of the map.
  blob('tree', 80 - 22, 80 + 22, 120, 10);
  blob('tree', 80 - 35, 80 - 5, 80, 7);
  blob('rock', 80 - 8, 80 + 4, 14, 3, 1);
  blob('berry', 80 + 2, 80 - 12, 10, 3, 1);
  blob('tree', 20, 120, 150, 14);
  blob('rock', 50, 105, 10, 2.5, 1);
  // Scattered trees for variety.
  for (let i = 0; i < 60; i++) tryPlace('tree', 5 + rand() * 150, 5 + rand() * 150);

  const byId = new Map(resources.map((r) => [r.id, r]));
  return {
    size,
    cellSize: 1,
    baseSpots: [
      { player: 0, x: base.x, z: base.z },
      { player: 1, x: size - base.x, z: size - base.z },
    ],
    resources,
    heightAt: () => 0,
    isWalkable: (x, z) => x >= 0.5 && z >= 0.5 && x < size - 0.5 && z < size - 0.5,
    takeResource(id, n) {
      const r = byId.get(id);
      if (!r) return 0;
      const got = Math.min(n, r.amount);
      r.amount -= got;
      return got;
    },
  };
}

export function renderPlaceholderMap(scene: Scene, map: MapData): MapView {
  const ground = MeshBuilder.CreateGround('ground', { width: map.size, height: map.size, subdivisions: 1 }, scene);
  ground.position.set(map.size / 2, 0, map.size / 2);
  const gm = new StandardMaterial('groundMat', scene);
  gm.diffuseColor = new Color3(0.42, 0.6, 0.27);
  gm.specularColor = Color3.Black();
  ground.material = gm;
  ground.receiveShadows = true;

  // Darker patches for some ground variety.
  const patchMat = new StandardMaterial('patchMat', scene);
  patchMat.diffuseColor = new Color3(0.36, 0.53, 0.23);
  patchMat.specularColor = Color3.Black();
  const rand = mulberry32(99);
  for (let i = 0; i < 40; i++) {
    const p = MeshBuilder.CreateDisc('patch', { radius: 3 + rand() * 7, tessellation: 9 }, scene);
    p.rotation.x = Math.PI / 2;
    p.position.set(rand() * map.size, 0.01, rand() * map.size);
    p.material = patchMat;
    p.isPickable = false;
    p.receiveShadows = true;
    p.freezeWorldMatrix();
  }

  const mat = (name: string, c: Color3) => {
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = c;
    m.specularColor = Color3.Black();
    return m;
  };

  // Template meshes for instancing.
  const trunk = MeshBuilder.CreateCylinder('trunkT', { height: 1.6, diameterTop: 0.25, diameterBottom: 0.4, tessellation: 6 }, scene);
  trunk.material = mat('trunkMat', new Color3(0.45, 0.3, 0.17));
  const leaves = MeshBuilder.CreateCylinder('leavesT', { height: 2.8, diameterTop: 0, diameterBottom: 2.0, tessellation: 7 }, scene);
  leaves.material = mat('leavesMat', new Color3(0.16, 0.42, 0.18));
  const leaves2 = MeshBuilder.CreateSphere('leaves2T', { diameter: 2.2, segments: 4 }, scene);
  leaves2.material = mat('leaves2Mat', new Color3(0.26, 0.5, 0.2));
  const rock = MeshBuilder.CreatePolyhedron('rockT', { type: 2, size: 0.8 }, scene);
  rock.material = mat('rockMat', new Color3(0.55, 0.55, 0.58));
  const bush = MeshBuilder.CreateSphere('bushT', { diameter: 1.3, segments: 4 }, scene);
  bush.material = mat('bushMat', new Color3(0.2, 0.38, 0.17));
  const berry = MeshBuilder.CreateSphere('berryT', { diameter: 0.25, segments: 3 }, scene);
  berry.material = mat('berryMat', new Color3(0.8, 0.1, 0.25));
  const deerBody = MeshBuilder.CreateBox('deerT', { width: 0.5, height: 0.5, depth: 1.1 }, scene);
  deerBody.material = mat('deerMat', new Color3(0.62, 0.42, 0.24));
  const deerHead = MeshBuilder.CreateBox('deerHeadT', { width: 0.3, height: 0.35, depth: 0.4 }, scene);
  deerHead.material = deerBody.material;
  const templates = [trunk, leaves, leaves2, rock, bush, berry, deerBody, deerHead];
  for (const t of templates) {
    t.isVisible = false;
    t.isPickable = false;
  }

  const parts = new Map<MapResourceData['id'], Mesh[]>();
  const add = (id: MapResourceData['id'], tmpl: Mesh, pos: Vector3, scale = 1, rotY = 0) => {
    const inst = tmpl.createInstance(`res${id}`) as unknown as Mesh;
    inst.position.copyFrom(pos);
    inst.scaling.setAll(scale);
    inst.rotation.y = rotY;
    inst.isPickable = false;
    inst.metadata = { resourceId: id };
    let list = parts.get(id);
    if (!list) parts.set(id, (list = []));
    list.push(inst);
  };

  for (const r of map.resources) {
    const s = 0.85 + rand() * 0.35;
    const p = new Vector3(r.x, 0, r.z);
    switch (r.type) {
      case 'tree':
        add(r.id, trunk, p.add(new Vector3(0, 0.8 * s, 0)), s);
        if (rand() < 0.65) add(r.id, leaves, p.add(new Vector3(0, 2.6 * s, 0)), s, rand() * 6);
        else add(r.id, leaves2, p.add(new Vector3(0, 2.3 * s, 0)), s);
        break;
      case 'rock':
        add(r.id, rock, p.add(new Vector3(0, 0.35, 0)), 0.9 + rand() * 0.5, rand() * 6);
        break;
      case 'berry':
        add(r.id, bush, p.add(new Vector3(0, 0.5, 0)), s);
        for (let i = 0; i < 4; i++) {
          const a = rand() * Math.PI * 2;
          add(r.id, berry, p.add(new Vector3(Math.cos(a) * 0.55, 0.5 + rand() * 0.4, Math.sin(a) * 0.55)));
        }
        break;
      case 'animal': {
        const rot = rand() * Math.PI * 2;
        add(r.id, deerBody, p.add(new Vector3(0, 0.75, 0)), 1, rot);
        add(r.id, deerHead, p.add(new Vector3(Math.sin(rot) * 0.6, 1.1, Math.cos(rot) * 0.6)), 1, rot);
        break;
      }
    }
  }

  return {
    ground,
    removeResource(id) {
      for (const m of parts.get(id) ?? []) m.dispose();
      parts.delete(id);
    },
  };
}

export const placeholderMapProvider: MapProvider = {
  generate: generatePlaceholderMap,
  render: renderPlaceholderMap,
};
