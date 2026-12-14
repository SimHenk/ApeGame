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

/** Builds simple low-poly placeholder models out of primitive shapes. */
export class MeshFactory {
  private mats = new Map<string, StandardMaterial>();

  constructor(private scene: Scene) {}

  mat(hex: string, emissive = false): StandardMaterial {
    const key = hex + (emissive ? 'e' : '');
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
      this.mats.set(key, m);
    }
    return m;
  }

  private part(mesh: Mesh, parent: TransformNode, hex: string, pos?: Vector3): Mesh {
    mesh.parent = parent;
    mesh.material = this.mat(hex);
    if (pos) mesh.position.copyFrom(pos);
    return mesh;
  }

  unit(look: UnitLook, team: string): { root: TransformNode; body: TransformNode; tool: TransformNode; carry: Mesh } {
    const s = this.scene;
    const root = new TransformNode('unit', s);
    root.scaling.setAll(1.25);
    const body = new TransformNode('body', s);
    body.parent = root;
    const skin = '#c99a6b';
    const hide = '#8a5a33';

    // legs
    for (const side of [-1, 1]) {
      this.part(MeshBuilder.CreateBox('leg', { width: 0.18, height: 0.55, depth: 0.2 }, s), body, '#5b3b22', new Vector3(0.13 * side, 0.28, 0));
    }
    // torso: hide clothing for workers, team-colored for soldiers
    const torsoColor = look === 'worker' ? hide : team;
    this.part(MeshBuilder.CreateCylinder('torso', { height: 0.65, diameterTop: 0.42, diameterBottom: 0.52, tessellation: 8 }, s), body, torsoColor, new Vector3(0, 0.85, 0));
    // team sash/belt so every unit shows its color
    this.part(MeshBuilder.CreateCylinder('belt', { height: 0.12, diameter: 0.55, tessellation: 8 }, s), body, team, new Vector3(0, 0.6, 0));
    this.part(MeshBuilder.CreateSphere('head', { diameter: 0.38, segments: 6 }, s), body, skin, new Vector3(0, 1.38, 0));
    // hair
    this.part(MeshBuilder.CreateSphere('hair', { diameter: 0.4, segments: 5, slice: 0.5 }, s), body, '#3b2616', new Vector3(0, 1.42, -0.02));

    const tool = new TransformNode('tool', s);
    tool.parent = body;
    tool.position.set(0.32, 0.95, 0.05);
    if (look === 'worker') {
      this.part(MeshBuilder.CreateCylinder('handle', { height: 0.7, diameter: 0.06, tessellation: 5 }, s), tool, '#6b4a2b', new Vector3(0, 0.1, 0.15)).rotation.x = Math.PI / 2.6;
      this.part(MeshBuilder.CreateBox('axehead', { width: 0.08, height: 0.18, depth: 0.22 }, s), tool, '#8d8d8d', new Vector3(0, 0.25, 0.42));
    } else if (look === 'spear') {
      const shaft = this.part(MeshBuilder.CreateCylinder('spear', { height: 2.0, diameter: 0.06, tessellation: 5 }, s), tool, '#6b4a2b', new Vector3(0, 0.3, 0.1));
      shaft.rotation.x = 0.2;
      this.part(MeshBuilder.CreateCylinder('tip', { height: 0.3, diameterTop: 0, diameterBottom: 0.14, tessellation: 4 }, s), tool, '#d8d2c4', new Vector3(0, 1.4, 0.32)).rotation.x = 0.2;
      // shield on other arm
      const shield = this.part(MeshBuilder.CreateCylinder('shield', { height: 0.06, diameter: 0.55, tessellation: 10 }, s), body, team, new Vector3(-0.33, 0.9, 0.1));
      shield.rotation.z = Math.PI / 2;
    } else {
      const bow = this.part(MeshBuilder.CreateTorus('bow', { diameter: 0.9, thickness: 0.05, tessellation: 12 }, s), tool, '#7a5230', new Vector3(0, 0.1, 0.2));
      bow.rotation.y = Math.PI / 2;
      bow.scaling.set(1, 1, 0.4);
      // quiver
      this.part(MeshBuilder.CreateCylinder('quiver', { height: 0.5, diameter: 0.16, tessellation: 6 }, s), body, '#6b4a2b', new Vector3(-0.1, 1.0, -0.28)).rotation.x = -0.3;
      this.part(MeshBuilder.CreateCylinder('hood', { height: 0.3, diameterTop: 0.0, diameterBottom: 0.44, tessellation: 8 }, s), body, team, new Vector3(0, 1.6, 0));
    }

    const carry = MeshBuilder.CreateBox('carry', { size: 0.32 }, s);
    carry.parent = body;
    carry.position.set(0, 1.0, -0.36);
    carry.isVisible = false;
    return { root, body, tool, carry };
  }

  carryColor(type: ResourceType) {
    return type === 'wood' ? '#8b5a2b' : type === 'stone' ? '#9a9a9e' : '#c0392b';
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
