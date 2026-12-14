import {
  Color3,
  Mesh,
  MeshBuilder,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import type { BuildingLook, ResourceType, UnitLook } from '../data/types';
import { getTexture, type TextureKind } from '../style/textures';

/** Animated parts of a unit model (see animate.ts). */
export interface UnitRig {
  body: TransformNode;
  head: TransformNode;
  /** hip pivots, left and right; rotation.x < 0 swings the leg forward */
  legs: [TransformNode, TransformNode];
  /** shoulder pivots, left and right; rotation.x < 0 raises the arm forward */
  arms: [TransformNode, TransformNode];
  axe: TransformNode;
  hammer: TransformNode;
  spear: TransformNode | null;
  /** spare spears on the back (spear units only) */
  backSpears: TransformNode | null;
  loads: Record<ResourceType, TransformNode>;
  walkPhase: number;
  workPhase: number;
  lastBeat: number;
}

const BUILDING_TEX: Record<string, TextureKind> = {
  '#c9a256': 'thatch',
  '#d8c14a': 'thatch',
  '#8b5e34': 'bark',
  '#5b3b22': 'bark',
  '#3d2814': 'bark',
  '#4a3420': 'bark',
  '#8f8a80': 'stone',
  '#6e4a2a': 'ground',
  '#e8e0c8': 'grain',
};

/** Builds simple low-poly placeholder models out of primitive shapes. */
export class MeshFactory {
  private mats = new Map<string, StandardMaterial>();

  constructor(private scene: Scene) {}

  mat(hex: string, emissive = false, tex?: TextureKind): StandardMaterial {
    const key = hex + (emissive ? 'e' : '') + (tex ?? '');
    let m = this.mats.get(key);
    if (!m) {
      m = new StandardMaterial('m' + key, this.scene);
      const c = Color3.FromHexString(hex);
      m.diffuseColor = c;
      m.specularColor = new Color3(0.05, 0.05, 0.05);
      if (emissive) {
        m.emissiveColor = c;
        m.disableLighting = true;
      }
      if (tex) m.diffuseTexture = getTexture(this.scene, tex);
      this.mats.set(key, m);
    }
    return m;
  }

  private part(mesh: Mesh, parent: TransformNode, hex: string, pos?: Vector3, tex?: TextureKind): Mesh {
    mesh.parent = parent;
    mesh.material = this.mat(hex, false, tex);
    if (pos) mesh.position.copyFrom(pos);
    return mesh;
  }

  /** Goofy cave-person: big head, googly eyes, pot belly, long arms and stubby legs, rigged for animation. */
  unit(look: UnitLook, team: string): { root: TransformNode; body: TransformNode; tool: TransformNode; carry: Mesh; rig: UnitRig } {
    const s = this.scene;
    const root = new TransformNode('unit', s);
    root.scaling.setAll(1.25);
    const body = new TransformNode('body', s);
    body.parent = root;
    const node = (name: string, parent: TransformNode, x: number, y: number, z: number) => {
      const n = new TransformNode(name, s);
      n.parent = parent;
      n.position.set(x, y, z);
      return n;
    };
    const skin = '#d4a072';
    const hide = '#9a6a3c';
    const hair = '#3b2616';
    const warrior = look === 'spear' || look === 'archer' || look === 'leader';
    // placeholder until the real model: Leader is a big warrior, Carrier a worker with a bag
    if (look === 'leader') root.scaling.scaleInPlace(1.3);

    // legs: pivot at the hip, short and stubby with big flat feet
    const legs: TransformNode[] = [];
    for (const side of [-1, 1]) {
      const hip = node('hip', body, 0.13 * side, 0.5, 0);
      this.part(MeshBuilder.CreateCylinder('leg', { height: 0.42, diameterTop: 0.17, diameterBottom: 0.13, tessellation: 6 }, s), hip, skin, new Vector3(0, -0.21, 0), 'grain');
      const foot = this.part(MeshBuilder.CreateSphere('foot', { diameter: 0.3, segments: 4 }, s), hip, '#7a5232', new Vector3(0, -0.45, 0.07), 'fur');
      foot.scaling.set(0.75, 0.35, 1.15);
      legs.push(hip);
    }
    // pot belly with a hide wrap and a team-coloured belt
    const torso = this.part(MeshBuilder.CreateSphere('torso', { diameter: 0.66, segments: 6 }, s), body, skin, new Vector3(0, 0.84, 0.02), 'grain');
    torso.scaling.set(1, 1.05, 0.9);
    const wrap = this.part(MeshBuilder.CreateCylinder('wrap', { height: 0.34, diameterTop: 0.62, diameterBottom: 0.66, tessellation: 8 }, s), body, warrior ? '#6e4a2a' : hide, new Vector3(0, 0.62, 0.02), 'fur');
    wrap.scaling.z = 0.92;
    this.part(MeshBuilder.CreateCylinder('belt', { height: 0.09, diameter: 0.66, tessellation: 8 }, s), body, team, new Vector3(0, 0.78, 0.02));
    if (warrior) {
      // team-coloured sash across the chest
      const sash = this.part(MeshBuilder.CreateTorus('sash', { diameter: 0.64, thickness: 0.07, tessellation: 12 }, s), body, team, new Vector3(0, 0.9, 0.02));
      sash.rotation.z = 0.75;
      sash.scaling.set(1, 1, 0.92);
    }

    // head: big, round, with brow ridge, googly eyes, a fat nose and wild hair
    const head = node('head', body, 0, 1.12, 0.02);
    this.part(MeshBuilder.CreateSphere('head', { diameter: 0.6, segments: 6 }, s), head, skin, new Vector3(0, 0.27, 0), 'grain');
    this.part(MeshBuilder.CreateBox('brow', { width: 0.44, height: 0.08, depth: 0.14 }, s), head, '#b98256', new Vector3(0, 0.38, 0.22), 'grain');
    for (const side of [-1, 1]) {
      this.part(MeshBuilder.CreateSphere('eye', { diameter: 0.16, segments: 5 }, s), head, '#fbfbf3', new Vector3(0.1 * side, 0.3, 0.24));
      // slightly cross-eyed pupils
      this.part(MeshBuilder.CreateSphere('pupil', { diameter: 0.07, segments: 4 }, s), head, '#141414', new Vector3(0.085 * side, 0.29, 0.31));
      this.part(MeshBuilder.CreateSphere('ear', { diameter: 0.14, segments: 4 }, s), head, skin, new Vector3(0.3 * side, 0.27, 0), 'grain');
    }
    this.part(MeshBuilder.CreateSphere('nose', { diameter: 0.15, segments: 4 }, s), head, '#c98a62', new Vector3(0, 0.2, 0.3), 'grain');
    this.part(MeshBuilder.CreateBox('mouth', { width: 0.14, height: 0.03, depth: 0.03 }, s), head, '#5a2e1e', new Vector3(0, 0.1, 0.27));
    const cap = this.part(MeshBuilder.CreateSphere('hair', { diameter: 0.63, segments: 5, slice: 0.5 }, s), head, hair, new Vector3(0, 0.31, -0.03), 'fur');
    cap.rotation.x = -0.25;
    for (let i = 0; i < 4; i++) {
      const tuft = this.part(MeshBuilder.CreateCylinder('tuft', { height: 0.22, diameterTop: 0, diameterBottom: 0.12, tessellation: 4 }, s), head, hair, new Vector3(-0.12 + i * 0.08, 0.6, -0.04 + (i % 2) * 0.06), 'fur');
      tuft.rotation.z = (i - 1.5) * 0.35;
      tuft.rotation.x = -0.2;
    }
    if (warrior) {
      this.part(MeshBuilder.CreateTorus('band', { diameter: 0.56, thickness: 0.07, tessellation: 12 }, s), head, team, new Vector3(0, 0.4, 0));
      const feather = this.part(MeshBuilder.CreateBox('feather', { width: 0.04, height: 0.42, depth: 0.12 }, s), head, '#f3efe2', new Vector3(0.22, 0.6, -0.12));
      feather.rotation.z = -0.35;
    }

    // arms: pivot at the shoulder, long and dangly; hands carry the tools
    const arms: TransformNode[] = [];
    const hands: TransformNode[] = [];
    for (const side of [-1, 1]) {
      const shoulder = node('shoulder', body, 0.33 * side, 1.0, 0.02);
      shoulder.rotation.z = 0.12 * side;
      this.part(MeshBuilder.CreateCylinder('arm', { height: 0.5, diameterTop: 0.17, diameterBottom: 0.13, tessellation: 6 }, s), shoulder, skin, new Vector3(0, -0.25, 0), 'grain');
      const hand = node('hand', shoulder, 0, -0.52, 0);
      this.part(MeshBuilder.CreateSphere('fist', { diameter: 0.21, segments: 5 }, s), hand, skin, undefined, 'grain');
      arms.push(shoulder);
      hands.push(hand);
    }
    const tool = hands[1];

    // tools in the right hand; local +z points away from the fist
    const axe = node('axe', tool, 0, 0, 0);
    {
      const h = this.part(MeshBuilder.CreateCylinder('handle', { height: 0.62, diameter: 0.05, tessellation: 5 }, s), axe, '#7a5534', new Vector3(0, 0, 0.24), 'bark');
      h.rotation.x = Math.PI / 2;
      const head = this.part(MeshBuilder.CreateCylinder('axehead', { height: 0.08, diameterTop: 0.3, diameterBottom: 0.3, tessellation: 3 }, s), axe, '#8f8b85', new Vector3(0, 0.1, 0.5), 'stone');
      head.rotation.z = Math.PI / 2;
      head.scaling.set(1, 1, 0.7);
    }
    const hammer = node('hammer', tool, 0, 0, 0);
    {
      const h = this.part(MeshBuilder.CreateCylinder('handle', { height: 0.55, diameter: 0.05, tessellation: 5 }, s), hammer, '#7a5534', new Vector3(0, 0, 0.2), 'bark');
      h.rotation.x = Math.PI / 2;
      const head = this.part(MeshBuilder.CreateSphere('stonehead', { diameter: 0.24, segments: 4 }, s), hammer, '#9a958c', new Vector3(0, 0, 0.48), 'stone');
      head.scaling.set(1.3, 0.85, 0.85);
    }
    let spear: TransformNode | null = null;
    let backSpears: TransformNode | null = null;
    if (warrior) {
      spear = node('spear', tool, 0, 0, 0);
      const shaft = this.part(MeshBuilder.CreateCylinder('shaft', { height: 1.9, diameter: 0.05, tessellation: 5 }, s), spear, '#7a5534', new Vector3(0, 0, 0.3), 'bark');
      shaft.rotation.x = Math.PI / 2;
      const tip = this.part(MeshBuilder.CreateCylinder('tip', { height: 0.26, diameterTop: 0, diameterBottom: 0.12, tessellation: 4 }, s), spear, '#d8d2c4', new Vector3(0, 0, 1.36), 'stone');
      tip.rotation.x = Math.PI / 2;
      // spare spears on the back
      backSpears = node('backspears', body, 0, 0, 0);
      for (const dx of [-0.06, 0.06]) {
        const back = this.part(MeshBuilder.CreateCylinder('backspear', { height: 1.3, diameter: 0.04, tessellation: 4 }, s), backSpears, '#7a5534', new Vector3(dx, 1.05, -0.3), 'bark');
        back.rotation.z = 0.5 + dx * 2;
        back.rotation.x = -0.15;
      }
    }

    if (look === 'carrier') {
      // placeholder: a big hide bag full of spears on the back
      const bag = this.part(MeshBuilder.CreateSphere('bag', { diameter: 0.6, segments: 5 }, s), body, '#7a5232', new Vector3(0, 1.0, -0.32), 'fur');
      bag.scaling.set(1, 1.2, 0.7);
      for (let i = 0; i < 5; i++) {
        const sp = this.part(MeshBuilder.CreateCylinder('bagspear', { height: 1.4, diameter: 0.04, tessellation: 4 }, s), body, '#7a5534', new Vector3(-0.16 + i * 0.08, 1.45, -0.34), 'bark');
        sp.rotation.x = -0.12;
      }
    }

    // carried loads sit on the head, held with both hands (goofy!)
    const carry = new Mesh('carry', s);
    carry.parent = body;
    carry.position.set(0, 1.78, 0.08);
    const loads: Record<ResourceType, TransformNode> = {
      wood: node('load-wood', carry, 0, 0, 0),
      stone: node('load-stone', carry, 0, 0, 0),
      food: node('load-food', carry, 0, 0, 0),
      iron: node('load-iron', carry, 0, 0, 0),
    };
    for (const dz of [-0.07, 0.07]) {
      const log = this.part(MeshBuilder.CreateCylinder('log', { height: 0.8, diameter: 0.15, tessellation: 6 }, s), loads.wood, '#8b5a2b', new Vector3(0, dz === -0.07 ? 0 : 0.11, dz), 'bark');
      log.rotation.z = Math.PI / 2;
    }
    const rock = this.part(MeshBuilder.CreateSphere('rock', { diameter: 0.42, segments: 4 }, s), loads.stone, '#9e9a93', new Vector3(0, 0.08, 0), 'stone');
    rock.scaling.set(1.15, 0.8, 1);
    const ore = this.part(MeshBuilder.CreateSphere('ore', { diameter: 0.4, segments: 4 }, s), loads.iron, '#8e4a1c', new Vector3(0, 0.08, 0), 'stone');
    ore.scaling.set(1.1, 0.8, 1);
    const bundle = this.part(MeshBuilder.CreateSphere('bundle', { diameter: 0.4, segments: 5 }, s), loads.food, '#6c9a3a', new Vector3(0, 0.06, 0), 'leaf');
    bundle.scaling.y = 0.6;
    for (let i = 0; i < 5; i++) {
      const a = i * 1.26;
      this.part(MeshBuilder.CreateSphere('berry', { diameter: 0.12, segments: 4 }, s), loads.food, i % 2 ? '#d81b60' : '#8e24aa', new Vector3(Math.cos(a) * 0.1, 0.17, Math.sin(a) * 0.1));
    }
    for (const n of Object.values(loads)) n.setEnabled(false);

    const rig: UnitRig = { body, head, legs: legs as [TransformNode, TransformNode], arms: arms as [TransformNode, TransformNode], axe, hammer, spear, backSpears, loads, walkPhase: Math.random() * 6, workPhase: Math.random(), lastBeat: 0 };
    return { root, body, tool, carry, rig };
  }

  carryColor(type: ResourceType) {
    return type === 'wood' ? '#8b5a2b' : type === 'stone' ? '#9a9a9e' : type === 'iron' ? '#8e4a1c' : '#c0392b';
  }

  building(look: BuildingLook, size: number, team: string): TransformNode {
    const s = this.scene;
    const root = new TransformNode('building', s);
    const half = size / 2;
    const thatch = '#c9a256';
    const wood = '#8b5e34';
    const stone = '#8f8a80';
    switch (look) {
      case 'mainHut': {
        this.part(MeshBuilder.CreateCylinder('base', { height: 0.4, diameter: size - 0.2, tessellation: 12 }, s), root, stone, new Vector3(0, 0.2, 0));
        this.part(MeshBuilder.CreateCylinder('wall', { height: 2.4, diameter: size - 1.4, tessellation: 12 }, s), root, wood, new Vector3(0, 1.6, 0));
        this.part(MeshBuilder.CreateCylinder('roof', { height: 3.2, diameterTop: 0, diameterBottom: size + 0.2, tessellation: 12 }, s), root, thatch, new Vector3(0, 4.4, 0));
        this.part(MeshBuilder.CreateBox('door', { width: 1.2, height: 1.6, depth: 0.3 }, s), root, '#3d2814', new Vector3(0, 1.2, -(size - 1.4) / 2));
        this.flag(root, team, new Vector3(0, 6.0, 0), 2.2);
        // fire pit in front
        this.part(MeshBuilder.CreateCylinder('pit', { height: 0.2, diameter: 1.1, tessellation: 8 }, s), root, stone, new Vector3(1.8, 0.1, -half + 0.4));
        const fire = MeshBuilder.CreateCylinder('fire', { height: 0.7, diameterTop: 0, diameterBottom: 0.6, tessellation: 6 }, s);
        fire.parent = root;
        fire.material = this.mat('#ff9a2e', true);
        fire.position.set(1.8, 0.5, -half + 0.4);
        break;
      }
      case 'house': {
        this.part(MeshBuilder.CreateBox('wall', { width: size - 1, height: 1.6, depth: size - 1 }, s), root, wood, new Vector3(0, 0.8, 0));
        const roof = this.part(MeshBuilder.CreateCylinder('roof', { height: 1.8, diameterTop: 0, diameterBottom: (size - 0.4) * 1.414, tessellation: 4 }, s), root, thatch, new Vector3(0, 2.5, 0));
        roof.rotation.y = Math.PI / 4;
        this.part(MeshBuilder.CreateBox('door', { width: 0.7, height: 1.1, depth: 0.2 }, s), root, '#3d2814', new Vector3(0, 0.55, -(size - 1) / 2));
        this.flag(root, team, new Vector3(half - 0.6, 2.2, half - 0.6), 1.2);
        break;
      }
      case 'farm': {
        this.part(MeshBuilder.CreateBox('soil', { width: size - 0.4, height: 0.15, depth: size - 0.4 }, s), root, '#6e4a2a', new Vector3(0, 0.08, 0));
        const rows = Math.floor(size - 1);
        for (let i = 0; i < rows; i++) {
          const z = -half + 0.9 + i * ((size - 1.8) / Math.max(1, rows - 1));
          this.part(MeshBuilder.CreateBox('crop', { width: size - 1.4, height: 0.45, depth: 0.35 }, s), root, '#d8c14a', new Vector3(0, 0.35, z));
        }
        // fence posts
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
          this.part(MeshBuilder.CreateCylinder('post', { height: 1, diameter: 0.15, tessellation: 5 }, s), root, wood, new Vector3(Math.cos(a) * half * 1.3, 0.5, Math.sin(a) * half * 1.3));
        }
        this.flag(root, team, new Vector3(-half + 0.3, 1.2, -half + 0.3), 1.0);
        break;
      }
      case 'barracks': {
        this.part(MeshBuilder.CreateBox('wall', { width: size - 0.8, height: 2.0, depth: size - 1.6 }, s), root, wood, new Vector3(0, 1.0, 0));
        const roof = this.part(MeshBuilder.CreateCylinder('roof', { height: size - 0.4, diameter: (size - 0.8) * 0.95, tessellation: 3 }, s), root, thatch, new Vector3(0, 2.6, 0));
        roof.rotation.z = Math.PI / 2;
        this.part(MeshBuilder.CreateBox('door', { width: 1.4, height: 1.5, depth: 0.2 }, s), root, '#3d2814', new Vector3(0, 0.75, -(size - 1.6) / 2));
        // spear rack with team color banners
        for (const side of [-1, 1]) {
          this.part(MeshBuilder.CreateCylinder('totem', { height: 3.2, diameter: 0.35, tessellation: 6 }, s), root, '#5b3b22', new Vector3(side * (half - 0.3), 1.6, -half + 0.4));
          this.part(MeshBuilder.CreateSphere('skull', { diameter: 0.5, segments: 5 }, s), root, '#e8e0c8', new Vector3(side * (half - 0.3), 3.3, -half + 0.4));
        }
        this.flag(root, team, new Vector3(0, 4.2, 0), 1.8);
        break;
      }
      // placeholders until the real models
      case 'tower': {
        for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const leg = this.part(MeshBuilder.CreateCylinder('stilt', { height: 3.6, diameter: 0.22, tessellation: 6 }, s), root, '#5b3b22', new Vector3(x * (half - 0.4), 1.8, z * (half - 0.4)));
          leg.rotation.z = -x * 0.06;
          leg.rotation.x = z * 0.06;
        }
        this.part(MeshBuilder.CreateBox('deck', { width: size - 0.2, height: 0.25, depth: size - 0.2 }, s), root, wood, new Vector3(0, 3.6, 0));
        this.part(MeshBuilder.CreateBox('rail', { width: size - 0.2, height: 0.7, depth: size - 0.2 }, s), root, '#7a5534', new Vector3(0, 4.05, 0)).scaling.set(1, 1, 1);
        const roof = this.part(MeshBuilder.CreateCylinder('roof', { height: 1.3, diameterTop: 0, diameterBottom: size * 1.25, tessellation: 4 }, s), root, thatch, new Vector3(0, 5.3, 0));
        roof.rotation.y = Math.PI / 4;
        for (const x of [-0.35, 0.35]) this.part(MeshBuilder.CreateCylinder('pole', { height: 1.2, diameter: 0.08, tessellation: 4 }, s), root, '#5b3b22', new Vector3(x * size * 0.6, 4.6, x * size * 0.6));
        this.flag(root, team, new Vector3(0, 5.6, 0), 1.2);
        break;
      }
      case 'workshop':
      case 'storage': {
        this.part(MeshBuilder.CreateBox('wall', { width: size - 1, height: 1.8, depth: size - 1 }, s), root, look === 'storage' ? '#7a5534' : wood, new Vector3(0, 0.9, 0));
        const roof = this.part(MeshBuilder.CreateCylinder('roof', { height: 1.6, diameterTop: 0, diameterBottom: (size - 0.4) * 1.414, tessellation: 4 }, s), root, thatch, new Vector3(0, 2.6, 0));
        roof.rotation.y = Math.PI / 4;
        if (look === 'workshop') {
          this.part(MeshBuilder.CreateBox('anvil', { width: 0.9, height: 0.6, depth: 0.6 }, s), root, stone, new Vector3(half - 0.3, 0.3, -half + 0.3));
        } else {
          for (let i = 0; i < 3; i++) this.part(MeshBuilder.CreateCylinder('log', { height: 1.4, diameter: 0.35, tessellation: 6 }, s), root, '#8b5a2b', new Vector3(-half + 0.5, 0.2 + i * 0.32, -0.6 + (i % 2) * 0.3)).rotation.x = Math.PI / 2;
        }
        this.flag(root, team, new Vector3(half - 0.6, 2.2, half - 0.6), 1.2);
        break;
      }
    }
    // a little surface texture on wood, thatch and stone
    for (const m of root.getChildMeshes()) {
      const mat = m.material as StandardMaterial | null;
      const tex = mat && !mat.disableLighting ? BUILDING_TEX[mat.diffuseColor.toHexString().toLowerCase()] : undefined;
      if (tex) m.material = this.mat(mat!.diffuseColor.toHexString(), false, tex);
    }
    return root;
  }

  private flag(parent: TransformNode, team: string, pos: Vector3, pole: number) {
    const s = this.scene;
    this.part(MeshBuilder.CreateCylinder('pole', { height: pole, diameter: 0.08, tessellation: 5 }, s), parent, '#4a3420', pos.add(new Vector3(0, pole / 2 - 0.3, 0)));
    this.part(MeshBuilder.CreateBox('flag', { width: 0.04, height: 0.45, depth: 0.7 }, s), parent, team, pos.add(new Vector3(0, pole - 0.5, 0.35)));
  }

  ring(radius: number, hex: string): Mesh {
    const ring = MeshBuilder.CreateTorus('ring', { diameter: radius * 2, thickness: 0.08, tessellation: 24 }, this.scene);
    ring.material = this.mat(hex, true);
    ring.isPickable = false;
    ring.position.y = 0.06;
    return ring;
  }

  healthBar(width: number): { root: TransformNode; fg: Mesh; set(ratio: number): void } {
    const s = this.scene;
    const root = new TransformNode('hpbar', s);
    root.billboardMode = TransformNode.BILLBOARDMODE_ALL;
    const bg = MeshBuilder.CreatePlane('hpbg', { width: width + 0.08, height: 0.2 }, s);
    bg.parent = root;
    bg.material = this.mat('#1b1b1b', true);
    bg.isPickable = false;
    const fg = MeshBuilder.CreatePlane('hpfg', { width, height: 0.13 }, s);
    fg.parent = root;
    fg.position.z = -0.01;
    fg.isPickable = false;
    const set = (ratio: number) => {
      const r = Math.max(0, Math.min(1, ratio));
      fg.scaling.x = Math.max(0.001, r);
      fg.position.x = -(width * (1 - r)) / 2;
      fg.material = this.mat(r > 0.6 ? '#4cd964' : r > 0.3 ? '#ffcc00' : '#ff3b30', true);
    };
    set(1);
    return { root, fg, set };
  }

  arrow(): Mesh {
    const a = MeshBuilder.CreateBox('arrow', { width: 0.05, height: 0.05, depth: 0.8 }, this.scene);
    a.material = this.mat('#3a2a1a');
    a.isPickable = false;
    return a;
  }

  marker(hex: string): Mesh {
    const m = MeshBuilder.CreateTorus('marker', { diameter: 1.2, thickness: 0.12, tessellation: 16 }, this.scene);
    m.material = this.mat(hex, true);
    m.isPickable = false;
    return m;
  }
}
