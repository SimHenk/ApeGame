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
import { tone } from '../style/tone';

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
  /** Spear Carrier: one node per spear in the bag, shown up to u.spears */
  bagSpears: TransformNode[];
  /** the weapon never runs out (Leader's club) */
  alwaysArmed: boolean;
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
      const c = tone(Color3.FromHexString(hex));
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
    const warrior = look === 'spear' || look === 'archer' || look === 'leader' || look === 'clubber';
    const leader = look === 'leader';
    // Clubber (placeholder look): a stockier warrior with the Leader's club, no spears
    const clubber = look === 'clubber';
    if (clubber) root.scaling.scaleInPlace(1.12);
    if (leader) root.scaling.scaleInPlace(1.35);

    // legs: pivot at the hip, short and stubby with big flat feet
    const legs: TransformNode[] = [];
    for (const side of [-1, 1]) {
      const hip = node('hip', body, 0.13 * side, 0.5, 0);
      this.part(MeshBuilder.CreateCylinder('leg', { height: 0.42, diameterTop: 0.17, diameterBottom: 0.13, tessellation: 16 }, s), hip, skin, new Vector3(0, -0.21, 0), 'grain');
      const foot = this.part(MeshBuilder.CreateSphere('foot', { diameter: 0.3, segments: 10 }, s), hip, '#7a5232', new Vector3(0, -0.45, 0.07), 'fur');
      foot.scaling.set(0.75, 0.35, 1.15);
      legs.push(hip);
    }
    // pot belly with a hide wrap and a team-coloured belt
    const torso = this.part(MeshBuilder.CreateSphere('torso', { diameter: 0.66, segments: 10 }, s), body, skin, new Vector3(0, 0.84, 0.02), 'grain');
    torso.scaling.set(1, 1.05, 0.9);
    const wrap = this.part(MeshBuilder.CreateCylinder('wrap', { height: 0.34, diameterTop: 0.62, diameterBottom: 0.66, tessellation: 16 }, s), body, warrior ? '#6e4a2a' : hide, new Vector3(0, 0.62, 0.02), 'fur');
    wrap.scaling.z = 0.92;
    this.part(MeshBuilder.CreateCylinder('belt', { height: 0.09, diameter: 0.66, tessellation: 16 }, s), body, team, new Vector3(0, 0.78, 0.02));
    if (warrior) {
      // team-coloured sash across the chest
      const sash = this.part(MeshBuilder.CreateTorus('sash', { diameter: 0.64, thickness: 0.07, tessellation: 16 }, s), body, team, new Vector3(0, 0.9, 0.02));
      sash.rotation.z = 0.75;
      sash.scaling.set(1, 1, 0.92);
    }

    // head: big, round, with brow ridge, googly eyes, a fat nose and wild hair
    const head = node('head', body, 0, 1.12, 0.02);
    this.part(MeshBuilder.CreateSphere('head', { diameter: 0.6, segments: 10 }, s), head, skin, new Vector3(0, 0.27, 0), 'grain');
    this.part(MeshBuilder.CreateBox('brow', { width: 0.44, height: 0.08, depth: 0.14 }, s), head, '#b98256', new Vector3(0, 0.38, 0.22), 'grain');
    for (const side of [-1, 1]) {
      this.part(MeshBuilder.CreateSphere('eye', { diameter: 0.16, segments: 10 }, s), head, '#fbfbf3', new Vector3(0.1 * side, 0.3, 0.24));
      // slightly cross-eyed pupils
      this.part(MeshBuilder.CreateSphere('pupil', { diameter: 0.07, segments: 10 }, s), head, '#141414', new Vector3(0.085 * side, 0.29, 0.31));
      this.part(MeshBuilder.CreateSphere('ear', { diameter: 0.14, segments: 10 }, s), head, skin, new Vector3(0.3 * side, 0.27, 0), 'grain');
    }
    this.part(MeshBuilder.CreateSphere('nose', { diameter: 0.15, segments: 10 }, s), head, '#c98a62', new Vector3(0, 0.2, 0.3), 'grain');
    this.part(MeshBuilder.CreateBox('mouth', { width: 0.14, height: 0.03, depth: 0.03 }, s), head, '#5a2e1e', new Vector3(0, 0.1, 0.27));
    const cap = this.part(MeshBuilder.CreateSphere('hair', { diameter: 0.63, segments: 10, slice: 0.5 }, s), head, hair, new Vector3(0, 0.31, -0.03), 'fur');
    cap.rotation.x = -0.25;
    for (let i = 0; i < 4; i++) {
      const tuft = this.part(MeshBuilder.CreateCylinder('tuft', { height: 0.22, diameterTop: 0, diameterBottom: 0.12, tessellation: 4 }, s), head, hair, new Vector3(-0.12 + i * 0.08, 0.6, -0.04 + (i % 2) * 0.06), 'fur');
      tuft.rotation.z = (i - 1.5) * 0.35;
      tuft.rotation.x = -0.2;
    }
    if (leader) {
      // chief's headdress: team band, a fan of big feathers with coloured tips, and a bone
      this.part(MeshBuilder.CreateTorus('band', { diameter: 0.58, thickness: 0.09, tessellation: 16 }, s), head, team, new Vector3(0, 0.4, 0));
      for (let i = 0; i < 7; i++) {
        const a = (i - 3) * 0.32;
        const f = node('plume', head, Math.sin(a) * 0.26, 0.45, -0.06 - Math.cos(a) * 0.08);
        f.rotation.z = -a * 1.1;
        f.rotation.x = -0.25;
        this.part(MeshBuilder.CreateBox('feather', { width: 0.09, height: 0.5, depth: 0.03 }, s), f, '#f3efe2', new Vector3(0, 0.25, 0));
        this.part(MeshBuilder.CreateBox('feathertip', { width: 0.1, height: 0.14, depth: 0.035 }, s), f, i % 2 ? team : '#e8b23a', new Vector3(0, 0.52, 0));
      }
      const bone = this.part(MeshBuilder.CreateCylinder('bone', { height: 0.34, diameter: 0.05, tessellation: 16 }, s), head, '#f2ead8', new Vector3(0, 0.62, 0.1), 'grain');
      bone.rotation.z = Math.PI / 2;
      for (const side of [-1, 1]) this.part(MeshBuilder.CreateSphere('knob', { diameter: 0.08, segments: 10 }, s), head, '#f2ead8', new Vector3(0.17 * side, 0.62, 0.1));
      // big bushy beard
      const beard = this.part(MeshBuilder.CreateSphere('beard', { diameter: 0.36, segments: 10 }, s), head, hair, new Vector3(0, 0.04, 0.2), 'fur');
      beard.scaling.set(1.1, 0.9, 0.6);
      // tooth necklace
      for (let i = 0; i < 7; i++) {
        const a = (i - 3) * 0.32;
        const tooth = this.part(MeshBuilder.CreateCylinder('tooth', { height: 0.1, diameterTop: 0.05, diameterBottom: 0, tessellation: 4 }, s), body, '#f2ead8', new Vector3(Math.sin(a) * 0.27, 1.05 - Math.abs(a) * 0.05, 0.22 + Math.cos(a) * 0.05));
        tooth.rotation.x = 0.4;
      }
      // fur cape over the shoulders
      const cape = this.part(MeshBuilder.CreateCylinder('cape', { height: 0.55, diameterTop: 0.5, diameterBottom: 0.8, tessellation: 16, arc: 0.6 }, s), body, '#5d4037', new Vector3(0, 0.88, -0.02), 'fur');
      cape.rotation.y = Math.PI * 0.8;
    } else if (warrior) {
      this.part(MeshBuilder.CreateTorus('band', { diameter: 0.56, thickness: 0.07, tessellation: 16 }, s), head, team, new Vector3(0, 0.4, 0));
      const feather = this.part(MeshBuilder.CreateBox('feather', { width: 0.04, height: 0.42, depth: 0.12 }, s), head, '#f3efe2', new Vector3(0.22, 0.6, -0.12));
      feather.rotation.z = -0.35;
    }

    // arms: pivot at the shoulder, long and dangly; hands carry the tools
    const arms: TransformNode[] = [];
    const hands: TransformNode[] = [];
    for (const side of [-1, 1]) {
      const shoulder = node('shoulder', body, 0.33 * side, 1.0, 0.02);
      shoulder.rotation.z = 0.12 * side;
      this.part(MeshBuilder.CreateCylinder('arm', { height: 0.5, diameterTop: 0.17, diameterBottom: 0.13, tessellation: 16 }, s), shoulder, skin, new Vector3(0, -0.25, 0), 'grain');
      const hand = node('hand', shoulder, 0, -0.52, 0);
      this.part(MeshBuilder.CreateSphere('fist', { diameter: 0.21, segments: 10 }, s), hand, skin, undefined, 'grain');
      arms.push(shoulder);
      hands.push(hand);
    }
    const tool = hands[1];

    // tools in the right hand; local +z points away from the fist
    const axe = node('axe', tool, 0, 0, 0);
    {
      const h = this.part(MeshBuilder.CreateCylinder('handle', { height: 0.62, diameter: 0.05, tessellation: 16 }, s), axe, '#7a5534', new Vector3(0, 0, 0.24), 'bark');
      h.rotation.x = Math.PI / 2;
      const head = this.part(MeshBuilder.CreateCylinder('axehead', { height: 0.08, diameterTop: 0.3, diameterBottom: 0.3, tessellation: 3 }, s), axe, '#8f8b85', new Vector3(0, 0.1, 0.5), 'stone');
      head.rotation.z = Math.PI / 2;
      head.scaling.set(1, 1, 0.7);
    }
    const hammer = node('hammer', tool, 0, 0, 0);
    {
      const h = this.part(MeshBuilder.CreateCylinder('handle', { height: 0.55, diameter: 0.05, tessellation: 16 }, s), hammer, '#7a5534', new Vector3(0, 0, 0.2), 'bark');
      h.rotation.x = Math.PI / 2;
      const head = this.part(MeshBuilder.CreateSphere('stonehead', { diameter: 0.24, segments: 10 }, s), hammer, '#9a958c', new Vector3(0, 0, 0.48), 'stone');
      head.scaling.set(1.3, 0.85, 0.85);
    }
    let spear: TransformNode | null = null;
    let backSpears: TransformNode | null = null;
    if (leader || clubber) {
      // a big knobbly club (stored in the spear slot so the spear poses hold it)
      spear = node('club', tool, 0, 0, 0);
      const h = this.part(MeshBuilder.CreateCylinder('clubhandle', { height: 0.8, diameterTop: 0.11, diameterBottom: 0.06, tessellation: 16 }, s), spear, '#6a4a33', new Vector3(0, 0, 0.32), 'bark');
      h.rotation.x = Math.PI / 2;
      const knob = this.part(MeshBuilder.CreateSphere('clubhead', { diameter: 0.3, segments: 10 }, s), spear, '#7a5534', new Vector3(0, 0, 0.75), 'bark');
      knob.scaling.set(1, 1, 1.3);
      for (const [x, y] of [[0.13, 0], [-0.13, 0], [0, 0.13], [0, -0.13]]) {
        const spike = this.part(MeshBuilder.CreateCylinder('spike', { height: 0.12, diameterTop: 0, diameterBottom: 0.07, tessellation: 4 }, s), spear, '#d8d2c4', new Vector3(x, y, 0.8), 'stone');
        spike.rotation.z = x ? -Math.sign(x) * Math.PI / 2 : 0;
        spike.rotation.x = y < 0 ? Math.PI : 0;
      }
    } else if (warrior) {
      spear = node('spear', tool, 0, 0, 0);
      const shaft = this.part(MeshBuilder.CreateCylinder('shaft', { height: 1.9, diameter: 0.05, tessellation: 16 }, s), spear, '#7a5534', new Vector3(0, 0, 0.3), 'bark');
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

    const bagSpears: TransformNode[] = [];
    if (look === 'carrier') {
      // a big hide bag on the back, with one visible spear per spear in it
      const bag = this.part(MeshBuilder.CreateCylinder('bag', { height: 0.75, diameterTop: 0.42, diameterBottom: 0.55, tessellation: 16 }, s), body, '#8a5a33', new Vector3(0, 0.98, -0.36), 'fur');
      bag.rotation.x = -0.12;
      this.part(MeshBuilder.CreateTorus('bagrim', { diameter: 0.44, thickness: 0.06, tessellation: 16 }, s), body, team, new Vector3(0, 1.34, -0.4));
      for (const side of [-1, 1]) {
        const strap = this.part(MeshBuilder.CreateBox('strap', { width: 0.07, height: 0.55, depth: 0.04 }, s), body, '#5d4037', new Vector3(0.17 * side, 0.98, 0.26));
        strap.rotation.x = -0.2;
      }
      for (let i = 0; i < 10; i++) {
        const n = node('bagspear', body, -0.15 + (i % 5) * 0.075, 1.1, -0.43 + Math.floor(i / 5) * 0.09);
        n.rotation.x = -0.16 + (i % 3) * 0.05;
        n.rotation.z = ((i % 5) - 2) * 0.08;
        this.part(MeshBuilder.CreateCylinder('shaft', { height: 1.3, diameter: 0.04, tessellation: 4 }, s), n, '#7a5534', new Vector3(0, 0.5, 0), 'bark');
        this.part(MeshBuilder.CreateCylinder('tip', { height: 0.16, diameterTop: 0, diameterBottom: 0.08, tessellation: 4 }, s), n, '#d8d2c4', new Vector3(0, 1.22, 0));
        bagSpears.push(n);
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
      const log = this.part(MeshBuilder.CreateCylinder('log', { height: 0.8, diameter: 0.15, tessellation: 16 }, s), loads.wood, '#8b5a2b', new Vector3(0, dz === -0.07 ? 0 : 0.11, dz), 'bark');
      log.rotation.z = Math.PI / 2;
    }
    const rock = this.part(MeshBuilder.CreateSphere('rock', { diameter: 0.42, segments: 10 }, s), loads.stone, '#9e9a93', new Vector3(0, 0.08, 0), 'stone');
    rock.scaling.set(1.15, 0.8, 1);
    const ore = this.part(MeshBuilder.CreateSphere('ore', { diameter: 0.4, segments: 10 }, s), loads.iron, '#8e4a1c', new Vector3(0, 0.08, 0), 'stone');
    ore.scaling.set(1.1, 0.8, 1);
    const bundle = this.part(MeshBuilder.CreateSphere('bundle', { diameter: 0.4, segments: 10 }, s), loads.food, '#6c9a3a', new Vector3(0, 0.06, 0), 'leaf');
    bundle.scaling.y = 0.6;
    for (let i = 0; i < 5; i++) {
      const a = i * 1.26;
      this.part(MeshBuilder.CreateSphere('berry', { diameter: 0.12, segments: 10 }, s), loads.food, i % 2 ? '#d81b60' : '#8e24aa', new Vector3(Math.cos(a) * 0.1, 0.17, Math.sin(a) * 0.1));
    }
    for (const n of Object.values(loads)) n.setEnabled(false);

    const rig: UnitRig = { body, head, legs: legs as [TransformNode, TransformNode], arms: arms as [TransformNode, TransformNode], axe, hammer, spear, backSpears, bagSpears, alwaysArmed: leader || clubber, loads, walkPhase: Math.random() * 6, workPhase: Math.random(), lastBeat: 0 };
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
        this.part(MeshBuilder.CreateCylinder('base', { height: 0.4, diameter: size - 0.2, tessellation: 16 }, s), root, stone, new Vector3(0, 0.2, 0));
        this.part(MeshBuilder.CreateCylinder('wall', { height: 2.4, diameter: size - 1.4, tessellation: 16 }, s), root, wood, new Vector3(0, 1.6, 0));
        this.part(MeshBuilder.CreateCylinder('roof', { height: 3.2, diameterTop: 0, diameterBottom: size + 0.2, tessellation: 16 }, s), root, thatch, new Vector3(0, 4.4, 0));
        this.part(MeshBuilder.CreateBox('door', { width: 1.2, height: 1.6, depth: 0.3 }, s), root, '#3d2814', new Vector3(0, 1.2, -(size - 1.4) / 2));
        this.flag(root, team, new Vector3(0, 6.0, 0), 2.2);
        // fire pit in front
        this.part(MeshBuilder.CreateCylinder('pit', { height: 0.2, diameter: 1.1, tessellation: 16 }, s), root, stone, new Vector3(1.8, 0.1, -half + 0.4));
        const fire = MeshBuilder.CreateCylinder('fire', { height: 0.7, diameterTop: 0, diameterBottom: 0.6, tessellation: 16 }, s);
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
          this.part(MeshBuilder.CreateCylinder('post', { height: 1, diameter: 0.15, tessellation: 16 }, s), root, wood, new Vector3(Math.cos(a) * half * 1.3, 0.5, Math.sin(a) * half * 1.3));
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
          this.part(MeshBuilder.CreateCylinder('totem', { height: 3.2, diameter: 0.35, tessellation: 16 }, s), root, '#5b3b22', new Vector3(side * (half - 0.3), 1.6, -half + 0.4));
          this.part(MeshBuilder.CreateSphere('skull', { diameter: 0.5, segments: 10 }, s), root, '#e8e0c8', new Vector3(side * (half - 0.3), 3.3, -half + 0.4));
        }
        this.flag(root, team, new Vector3(0, 4.2, 0), 1.8);
        break;
      }
      case 'armory': {
        // placeholder: an open-sided shed with a workbench and a big rack of spears
        for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          this.part(MeshBuilder.CreateCylinder('post', { height: 2.2, diameter: 0.25, tessellation: 16 }, s), root, wood, new Vector3(x * (half - 0.5), 1.1, z * (half - 0.5)));
        }
        const roof = this.part(MeshBuilder.CreateCylinder('roof', { height: 1.4, diameterTop: 0, diameterBottom: (size - 0.2) * 1.414, tessellation: 4 }, s), root, thatch, new Vector3(0, 2.9, 0));
        roof.rotation.y = Math.PI / 4;
        this.part(MeshBuilder.CreateBox('bench', { width: size - 2, height: 0.6, depth: 0.9 }, s), root, '#6e4a2a', new Vector3(0, 0.3, 0.6));
        this.part(MeshBuilder.CreateSphere('flint', { diameter: 0.5, segments: 10 }, s), root, stone, new Vector3(0.6, 0.75, 0.6));
        // spear rack at the front: a cross bar and a row of leaning spears
        const rackZ = -half + 0.7;
        const bar = this.part(MeshBuilder.CreateCylinder('rackbar', { height: size - 1.4, diameter: 0.14, tessellation: 16 }, s), root, wood, new Vector3(0, 1.2, rackZ));
        bar.rotation.z = Math.PI / 2;
        for (let i = 0; i < 7; i++) {
          const x = -half + 1 + i * ((size - 2) / 6);
          const shaft = this.part(MeshBuilder.CreateCylinder('rackspear', { height: 2.2, diameter: 0.07, tessellation: 4 }, s), root, '#7a5534', new Vector3(x, 1.05, rackZ - 0.15));
          shaft.rotation.x = -0.2;
          const tip = this.part(MeshBuilder.CreateCylinder('racktip', { height: 0.3, diameterTop: 0, diameterBottom: 0.14, tessellation: 4 }, s), root, '#d8d2c4', new Vector3(x, 2.2, rackZ - 0.38));
          tip.rotation.x = -0.2;
        }
        this.flag(root, team, new Vector3(half - 0.5, 3.2, half - 0.5), 1.4);
        break;
      }
      case 'tower': {
        // stilted lookout: log legs with cross braces, a stake railing, a ladder and a thatch hat
        const deckY = 3.6;
        const inset = half - 0.4;
        for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const leg = this.part(MeshBuilder.CreateCylinder('stilt', { height: deckY + 1.6, diameterTop: 0.2, diameterBottom: 0.3, tessellation: 16 }, s), root, '#5b3b22', new Vector3(x * inset, (deckY + 1.6) / 2, z * inset));
          leg.rotation.z = -x * 0.05;
          leg.rotation.x = z * 0.05;
        }
        for (const [x, z, ry] of [[0, -1, 0], [0, 1, 0], [-1, 0, Math.PI / 2], [1, 0, Math.PI / 2]]) {
          const brace = this.part(MeshBuilder.CreateCylinder('brace', { height: inset * 2.6, diameter: 0.1, tessellation: 16 }, s), root, '#6a4a33', new Vector3(x * inset, 1.7, z * inset));
          brace.rotation.y = ry;
          brace.rotation.z = 0.95;
        }
        this.part(MeshBuilder.CreateBox('deck', { width: size - 0.1, height: 0.22, depth: size - 0.1 }, s), root, wood, new Vector3(0, deckY, 0));
        const n = 7;
        for (let i = 0; i < n; i++) {
          const f = -inset + (i / (n - 1)) * inset * 2;
          for (const [x, z] of [[f, -inset - 0.05], [f, inset + 0.05], [-inset - 0.05, f], [inset + 0.05, f]]) {
            const stake = this.part(MeshBuilder.CreateCylinder('stake', { height: 0.8 + (i % 2) * 0.12, diameterTop: 0.02, diameterBottom: 0.12, tessellation: 4 }, s), root, '#7a5534', new Vector3(x, deckY + 0.45, z));
            stake.rotation.y = i;
          }
        }
        // ladder on the front
        for (const side of [-1, 1]) {
          const rail = this.part(MeshBuilder.CreateCylinder('ladder', { height: deckY + 0.3, diameter: 0.08, tessellation: 4 }, s), root, '#8b5e34', new Vector3(side * 0.3, deckY / 2, -half - 0.35));
          rail.rotation.x = -0.18;
        }
        for (let i = 0; i < 6; i++) {
          const y = 0.4 + i * 0.58;
          const rung = this.part(MeshBuilder.CreateCylinder('rung', { height: 0.66, diameter: 0.06, tessellation: 4 }, s), root, '#8b5e34', new Vector3(0, y, -half - 0.35 - (deckY / 2 - y) * 0.18));
          rung.rotation.z = Math.PI / 2;
        }
        for (const [x, z] of [[-1, -1], [1, 1]]) this.part(MeshBuilder.CreateCylinder('roofpole', { height: 1.6, diameter: 0.1, tessellation: 4 }, s), root, '#5b3b22', new Vector3(x * inset, deckY + 0.9, z * inset));
        const roof = this.part(MeshBuilder.CreateCylinder('roof', { height: 1.4, diameterTop: 0.1, diameterBottom: size * 1.45, tessellation: 16 }, s), root, thatch, new Vector3(0, deckY + 2.2, 0));
        roof.rotation.y = 0.3;
        // stone pile on the deck (shown while stones are loaded)
        const pile = new TransformNode('stonepile', s);
        pile.parent = root;
        for (let i = 0; i < 5; i++) this.part(MeshBuilder.CreateSphere('pilestone', { diameter: 0.3, segments: 10 }, s), pile, '#9e9a93', new Vector3(0.55 + (i % 3) * 0.2 - 0.2, deckY + 0.25 + Math.floor(i / 3) * 0.18, 0.55 - (i % 2) * 0.2), 'stone');
        // a little lookout figure (shown while someone sits inside)
        const guard = new TransformNode('guard', s);
        guard.parent = root;
        guard.position.set(-0.35, deckY + 0.1, -0.3);
        const gb = this.part(MeshBuilder.CreateSphere('guardbody', { diameter: 0.62, segments: 10 }, s), guard, '#d4a072', new Vector3(0, 0.55, 0), 'grain');
        gb.scaling.y = 1.1;
        this.part(MeshBuilder.CreateSphere('guardhead', { diameter: 0.58, segments: 10 }, s), guard, '#d4a072', new Vector3(0, 1.12, 0), 'grain');
        this.part(MeshBuilder.CreateSphere('guardhair', { diameter: 0.6, segments: 10, slice: 0.5 }, s), guard, '#3b2616', new Vector3(0, 1.17, -0.02), 'fur');
        this.part(MeshBuilder.CreateTorus('guardband', { diameter: 0.54, thickness: 0.07, tessellation: 16 }, s), guard, team, new Vector3(0, 1.25, 0));
        for (const side of [-1, 1]) {
          this.part(MeshBuilder.CreateSphere('guardeye', { diameter: 0.15, segments: 10 }, s), guard, '#fbfbf3', new Vector3(0.1 * side, 1.15, -0.24));
          this.part(MeshBuilder.CreateSphere('guardpupil', { diameter: 0.07, segments: 10 }, s), guard, '#141414', new Vector3(0.09 * side, 1.14, -0.31));
        }
        const gs = this.part(MeshBuilder.CreateCylinder('guardspear', { height: 2, diameter: 0.05, tessellation: 4 }, s), guard, '#7a5534', new Vector3(0.38, 1.0, -0.1), 'bark');
        gs.rotation.x = 0.15;
        guard.setEnabled(false);
        this.flag(root, team, new Vector3(0, deckY + 2.9, 0), 1.2);
        root.metadata = { guard, pile };
        break;
      }
      case 'workshop': {
        // Tool Maker: open lean-to with a workbench, a stone anvil, tools on the posts and a little fire
        const w = size - 0.6;
        for (const [x, z, h] of [[-1, -1, 2.0], [1, -1, 2.0], [-1, 1, 2.8], [1, 1, 2.8]]) this.part(MeshBuilder.CreateCylinder('post', { height: h, diameter: 0.24, tessellation: 16 }, s), root, '#5b3b22', new Vector3(x * w / 2, h / 2, z * w / 2));
        const roof = this.part(MeshBuilder.CreateBox('roof', { width: w + 0.8, height: 0.25, depth: w + 1.0 }, s), root, thatch, new Vector3(0, 2.5, 0));
        roof.rotation.x = -0.2;
        // back wall of horizontal logs
        for (let i = 0; i < 5; i++) {
          const log = this.part(MeshBuilder.CreateCylinder('log', { height: w, diameter: 0.32, tessellation: 16 }, s), root, i % 2 ? wood : '#7a5534', new Vector3(0, 0.18 + i * 0.3, w / 2));
          log.rotation.z = Math.PI / 2;
        }
        this.part(MeshBuilder.CreateBox('bench', { width: 1.8, height: 0.15, depth: 0.7 }, s), root, wood, new Vector3(-0.4, 0.75, 0.6));
        for (const x of [-1.15, 0.35]) this.part(MeshBuilder.CreateBox('benchleg', { width: 0.12, height: 0.7, depth: 0.5 }, s), root, '#5b3b22', new Vector3(x, 0.35, 0.6));
        // tools laid out on the bench
        for (let i = 0; i < 3; i++) {
          const h = this.part(MeshBuilder.CreateCylinder('toolhandle', { height: 0.5, diameter: 0.05, tessellation: 4 }, s), root, '#7a5534', new Vector3(-1 + i * 0.45, 0.86, 0.55));
          h.rotation.x = Math.PI / 2;
          this.part(MeshBuilder.CreateBox('toolhead', { width: 0.18, height: 0.08, depth: 0.12 }, s), root, i === 1 ? '#8e4a1c' : '#8f8b85', new Vector3(-1 + i * 0.45, 0.88, 0.82));
        }
        // stone anvil out front and a pile of flint
        const anvil = this.part(MeshBuilder.CreateCylinder('anvil', { height: 0.6, diameterTop: 0.7, diameterBottom: 0.95, tessellation: 16 }, s), root, stone, new Vector3(half - 0.9, 0.3, -half + 0.9));
        anvil.rotation.y = 0.4;
        for (let i = 0; i < 4; i++) this.part(MeshBuilder.CreateSphere('flint', { diameter: 0.22, segments: 10 }, s), root, '#6b635b', new Vector3(half - 1.7 + i * 0.15, 0.1, -half + 0.5 + (i % 2) * 0.2));
        // fire pit
        this.part(MeshBuilder.CreateCylinder('pit', { height: 0.18, diameter: 0.8, tessellation: 16 }, s), root, stone, new Vector3(-half + 0.8, 0.09, -half + 0.8));
        const fire = MeshBuilder.CreateCylinder('fire', { height: 0.5, diameterTop: 0, diameterBottom: 0.45, tessellation: 16 }, s);
        fire.parent = root;
        fire.material = this.mat('#ff9a2e', true);
        fire.position.set(-half + 0.8, 0.4, -half + 0.8);
        this.flag(root, team, new Vector3(half - 0.4, 2.6, half - 0.4), 1.2);
        break;
      }
      case 'storage': {
        // storehouse on stumps: log walls, a big thatch roof, baskets, barrels and stacked goods outside
        const w = size - 1.0;
        for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1]]) this.part(MeshBuilder.CreateCylinder('stump', { height: 0.5, diameter: 0.35, tessellation: 16 }, s), root, '#5b3b22', new Vector3(x * w / 2.2, 0.25, z * w / 2.2));
        this.part(MeshBuilder.CreateBox('floor', { width: w + 0.2, height: 0.18, depth: w + 0.2 }, s), root, wood, new Vector3(0, 0.55, 0));
        for (let i = 0; i < 5; i++) {
          for (const [z, ry] of [[-w / 2, 0], [w / 2, 0]]) {
            const log = this.part(MeshBuilder.CreateCylinder('log', { height: w + 0.3, diameter: 0.3, tessellation: 16 }, s), root, i % 2 ? wood : '#7a5534', new Vector3(0, 0.78 + i * 0.28, z));
            log.rotation.z = Math.PI / 2;
            log.rotation.y = ry;
          }
          for (const x of [-w / 2, w / 2]) {
            const log = this.part(MeshBuilder.CreateCylinder('log', { height: w + 0.3, diameter: 0.3, tessellation: 16 }, s), root, i % 2 ? '#7a5534' : wood, new Vector3(x, 0.92 + i * 0.28, 0));
            log.rotation.x = Math.PI / 2;
          }
        }
        this.part(MeshBuilder.CreateBox('door', { width: 0.9, height: 1.1, depth: 0.12 }, s), root, '#3d2814', new Vector3(0, 1.2, -w / 2 - 0.18));
        const roof = this.part(MeshBuilder.CreateCylinder('roof', { height: w + 1.0, diameter: w * 1.15, tessellation: 3 }, s), root, thatch, new Vector3(0, 2.75, 0));
        roof.rotation.z = Math.PI / 2;
        roof.rotation.y = Math.PI / 2;
        // goods outside: a basket of berries, a barrel, a log stack and a rock pile
        this.part(MeshBuilder.CreateCylinder('basket', { height: 0.45, diameterTop: 0.7, diameterBottom: 0.5, tessellation: 16 }, s), root, '#c9a256', new Vector3(-half + 0.45, 0.22, -half + 0.4));
        for (let i = 0; i < 4; i++) this.part(MeshBuilder.CreateSphere('berry', { diameter: 0.2, segments: 10 }, s), root, i % 2 ? '#d81b60' : '#8e24aa', new Vector3(-half + 0.35 + (i % 2) * 0.2, 0.48, -half + 0.3 + Math.floor(i / 2) * 0.2));
        this.part(MeshBuilder.CreateCylinder('barrel', { height: 0.7, diameter: 0.55, tessellation: 16 }, s), root, '#7a5534', new Vector3(half - 0.4, 0.35, -half + 0.4));
        for (let i = 0; i < 3; i++) {
          const log = this.part(MeshBuilder.CreateCylinder('stacklog', { height: 1.3, diameter: 0.3, tessellation: 16 }, s), root, '#8b5a2b', new Vector3(half - 0.35, 0.15 + (i === 2 ? 0.26 : 0), -0.2 + (i % 2) * 0.32 + (i === 2 ? -0.16 : 0)));
          log.rotation.z = Math.PI / 2;
          log.rotation.y = Math.PI / 2;
        }
        for (let i = 0; i < 4; i++) this.part(MeshBuilder.CreateSphere('pilestone', { diameter: 0.35, segments: 10 }, s), root, '#9e9a93', new Vector3(-half + 0.4 + (i % 2) * 0.3, 0.15 + Math.floor(i / 3) * 0.2, half - 0.5 + Math.floor(i / 2) * 0.25), 'stone');
        this.flag(root, team, new Vector3(half - 0.3, 2.4, half - 0.3), 1.4);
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
    this.part(MeshBuilder.CreateCylinder('pole', { height: pole, diameter: 0.08, tessellation: 16 }, s), parent, '#4a3420', pos.add(new Vector3(0, pole / 2 - 0.3, 0)));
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

  /** A thrown spear, pointing along +z (projectiles lookAt their target). */
  spear(): Mesh {
    const s = this.scene;
    const shaft = MeshBuilder.CreateCylinder('pspear', { height: 1.6, diameter: 0.06, tessellation: 16 }, s);
    shaft.rotation.x = Math.PI / 2;
    shaft.material = this.mat('#7a5534', false, 'bark');
    const tip = MeshBuilder.CreateCylinder('ptip', { height: 0.25, diameterTop: 0, diameterBottom: 0.13, tessellation: 4 }, s);
    tip.rotation.x = Math.PI / 2;
    tip.position.z = 0.9;
    tip.material = this.mat('#d8d2c4', false, 'stone');
    const m = Mesh.MergeMeshes([shaft, tip], true, true, undefined, false, true)!;
    m.name = 'thrownSpear';
    m.isPickable = false;
    return m;
  }

  /** A thrown stone (from towers). */
  stone(): Mesh {
    const m = MeshBuilder.CreateSphere('pstone', { diameter: 0.42, segments: 10 }, this.scene);
    m.scaling.set(1.15, 0.85, 1);
    m.material = this.mat('#9e9a93', false, 'stone');
    m.isPickable = false;
    return m;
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
