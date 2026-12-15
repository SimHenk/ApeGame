import { Color3, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, Vector3, type InstancedMesh } from '@babylonjs/core';
import type { ResourceType } from '../data/types';
import type { Unit } from './entities';
import type { UnitRig } from './meshes';

/** Put a freshly built unit model (from MeshFactory.unit) on a unit. */
export function attachUnitModel(
  u: Unit,
  parts: { root: TransformNode; body: TransformNode; tool: TransformNode; carry: Mesh; rig: UnitRig },
) {
  u.root = parts.root;
  u.body = parts.body;
  u.tool = parts.tool;
  u.carryMesh = parts.carry;
  u.rig = parts.rig;
}

// ------------------------------------------------------------------ chips

type ChipKind = 'wood' | 'stone' | 'iron' | 'berry' | 'dust';
const CHIP_COLORS: Record<ChipKind, string> = { wood: '#c8955a', stone: '#b9b5ad', iron: '#a0522d', berry: '#d81b60', dust: '#a88a5c' };

interface Chip {
  mesh: InstancedMesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

/** Tiny flying bits: wood chips, stone splinters, berries. Pooled instances. */
class Chips {
  private bases = new Map<ChipKind, Mesh>();
  private free = new Map<ChipKind, InstancedMesh[]>();
  private live: { kind: ChipKind; chip: Chip }[] = [];

  constructor(scene: Scene) {
    for (const kind of Object.keys(CHIP_COLORS) as ChipKind[]) {
      const m = kind === 'berry'
        ? MeshBuilder.CreateSphere('chip-' + kind, { diameter: 0.12, segments: 3 }, scene)
        : MeshBuilder.CreateBox('chip-' + kind, { width: 0.12, height: 0.05, depth: 0.08 }, scene);
      const mat = new StandardMaterial('chip-' + kind, scene);
      mat.diffuseColor = Color3.FromHexString(CHIP_COLORS[kind]);
      mat.specularColor = Color3.Black();
      m.material = mat;
      m.isPickable = false;
      m.setEnabled(false);
      this.bases.set(kind, m);
      this.free.set(kind, []);
    }
    scene.onBeforeRenderObservable.add(() => this.update(Math.min(0.1, scene.getEngine().getDeltaTime() / 1000)));
  }

  emit(kind: ChipKind, at: Vector3, n: number, spread = 1) {
    if (this.live.length > 240) return;
    for (let i = 0; i < n; i++) {
      let mesh = this.free.get(kind)!.pop();
      if (!mesh) {
        const base = this.bases.get(kind)!;
        mesh = base.createInstance('chip');
        mesh.isPickable = false;
      }
      mesh.setEnabled(true);
      mesh.position.copyFrom(at);
      mesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      const a = Math.random() * Math.PI * 2;
      const sp = (1 + Math.random() * 1.5) * spread;
      this.live.push({
        kind,
        chip: { mesh, vx: Math.cos(a) * sp, vy: 2.5 + Math.random() * 2.5, vz: Math.sin(a) * sp, life: 0.55 + Math.random() * 0.3 },
      });
    }
  }

  private update(dt: number) {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const { kind, chip } = this.live[i];
      chip.life -= dt;
      chip.vy -= 14 * dt;
      chip.mesh.position.x += chip.vx * dt;
      chip.mesh.position.y += chip.vy * dt;
      chip.mesh.position.z += chip.vz * dt;
      chip.mesh.rotation.x += 9 * dt;
      chip.mesh.rotation.z += 7 * dt;
      if (chip.life <= 0) {
        chip.mesh.setEnabled(false);
        this.free.get(kind)!.push(chip.mesh);
        this.live.splice(i, 1);
      }
    }
  }
}

const chipsByScene = new WeakMap<Scene, Chips>();
function chips(scene: Scene) {
  let c = chipsByScene.get(scene);
  if (!c) chipsByScene.set(scene, (c = new Chips(scene)));
  return c;
}

// ------------------------------------------------------------------ poses

type Activity = 'idle' | 'walk' | 'carry' | 'chop' | 'mine' | 'pick' | 'build' | 'throw' | 'stab' | 'punch';

interface Pose {
  legs: [number, number];
  legsZ: number;
  arms: [number, number];
  armsZ: [number, number];
  bodyY: number;
  /** step forward towards the work */
  bodyZ: number;
  lean: number;
  waddle: number;
  headX: number;
  headY: number;
}

const ease = (t: number) => t * t * (3 - 2 * t);
const frac = (x: number) => x - Math.floor(x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function activityOf(u: Unit): Activity {
  const carrying = u.carryAmount > 0 && !!u.carryType;
  if (u.action === 'attack') return u.attackStyle;
  if (u.action === 'work') {
    const o = u.order;
    if (o.type === 'gather') {
      const t = o.node.data.type;
      return t === 'rock' || t === 'iron' ? 'mine' : t === 'berry' ? 'pick' : 'chop';
    }
    return 'build';
  }
  if (u.moving) return carrying ? 'carry' : 'walk';
  return carrying ? 'carry' : 'idle';
}

/** Where the unit's work hits, for chips: the edge of the resource it works on. */
function workSpot(u: Unit, y: number, height: number): Vector3 {
  const o = u.order;
  if (o.type === 'gather') {
    const n = o.node;
    const dx = u.x - n.x;
    const dz = u.z - n.z;
    const d = Math.hypot(dx, dz) || 1;
    const r = Math.min(d, Math.max(0.35, n.data.blockRadius ?? 0.5));
    return new Vector3(n.x + (dx / d) * r, y + height, n.z + (dz / d) * r);
  }
  const f = u.root.rotation.y;
  return new Vector3(u.x + Math.sin(f) * 1.1, y + height, u.z + Math.cos(f) * 1.1);
}

/**
 * Animate a unit's rig for this frame: walk cycle with swinging legs and arms,
 * chopping, mining, berry picking (and snacking), building, spear throwing,
 * carrying loads on the head, and a fidgety idle.
 */
export function animateUnit(u: Unit, dt: number) {
  const rig = u.rig;
  if (!rig) return;
  const act = activityOf(u);
  const t = u.animTime + u.id * 1.37;
  const p: Pose = { legs: [0, 0], legsZ: 0, arms: [-0.05, -0.05], armsZ: [-0.12, 0.12], bodyY: 0, bodyZ: 0, lean: 0, waddle: 0, headX: 0, headY: 0 };
  // spear units that threw their spear walk around empty-handed
  const hasSpear = !!rig.spear && (rig.alwaysArmed || u.spears > 0);
  let tool: 'axe' | 'hammer' | 'spear' | 'none' = rig.spear ? (hasSpear ? 'spear' : 'none') : 'axe';
  let beat = -1; // >= 0: chips fly this frame
  const y = u.root.position.y;

  switch (act) {
    case 'walk':
    case 'carry': {
      rig.walkPhase += dt * u.def.speed * 3.3;
      const ph = rig.walkPhase;
      const s = Math.sin(ph);
      const c = Math.cos(ph);
      // goofy strut: leaning back, legs kicking out in front, bow-legged waddle,
      // bouncy steps, flappy arms and a wobbly head
      p.legs = [-0.45 - s * 0.8, -0.45 + s * 0.8];
      p.legsZ = 0.16;
      p.arms = [s * 0.9, -s * 0.9];
      p.armsZ = [-0.45 - Math.abs(s) * 0.35, 0.45 + Math.abs(c) * 0.35];
      p.bodyY = Math.abs(c) * 0.2;
      p.waddle = s * 0.26;
      p.lean = -0.28;
      p.headX = 0.12 + Math.sin(ph * 2 + 1.2) * 0.15;
      p.headY = Math.sin(ph - 0.9) * 0.22;
      if (hasSpear) {
        p.arms[1] = -1.0 - s * 0.2;
        p.armsZ[1] = 0.3;
      }
      if (act === 'carry') {
        p.arms = [-2.75 + s * 0.06, -2.75 - s * 0.06];
        p.armsZ = [-0.22, 0.22];
        p.lean = -0.12;
        tool = 'none';
      }
      break;
    }
    case 'chop': {
      rig.workPhase += dt / 1.0;
      const c = frac(rig.workPhase);
      let a: number;
      if (c < 0.6) a = mix(-0.4, -2.75, ease(c / 0.6));
      else if (c < 0.72) a = mix(-2.75, -0.35, (c - 0.6) / 0.12);
      else a = -0.35;
      p.arms = [a + 0.15, a];
      p.armsZ = [0.15, -0.1];
      p.lean = c > 0.6 && c < 0.9 ? 0.32 : -0.05;
      p.bodyZ = c > 0.55 && c < 0.9 ? 0.32 : 0.1;
      p.legs = [-0.3, 0.3];
      p.headX = c > 0.6 ? 0.2 : -0.1;
      tool = 'axe';
      if (c >= 0.72 && rig.lastBeat !== Math.floor(rig.workPhase)) beat = 0.72;
      if (u.order.type === 'gather' && u.order.node.data.type === 'animal') tool = hasSpear ? 'spear' : 'axe';
      break;
    }
    case 'mine': {
      rig.workPhase += dt / 0.85;
      const c = frac(rig.workPhase);
      let a: number;
      if (c < 0.55) a = mix(-0.15, -2.5, ease(c / 0.55));
      else if (c < 0.68) a = mix(-2.5, -0.1, (c - 0.55) / 0.13);
      else a = -0.1;
      p.arms = [a, a];
      p.armsZ = [0.2, -0.2];
      p.lean = 0.42;
      p.bodyZ = 0.25;
      p.bodyY = -0.07;
      p.legs = [-0.5, 0.35];
      p.legsZ = 0.25;
      p.headX = 0.15;
      tool = 'hammer';
      if (c >= 0.68 && rig.lastBeat !== Math.floor(rig.workPhase)) beat = 0.68;
      break;
    }
    case 'pick': {
      rig.workPhase += dt / 0.55;
      const n = Math.floor(rig.workPhase);
      const c = frac(rig.workPhase);
      const reach = Math.sin(c * Math.PI);
      const hand = n % 2;
      if (n % 5 === 4) {
        // snack time: one hand to the mouth, chew
        p.arms = [-0.3, -0.3];
        p.arms[hand] = -2.25;
        p.armsZ[hand] = hand ? -0.55 : 0.55;
        p.headX = -0.15 + Math.sin(c * Math.PI * 6) * 0.08;
      } else {
        p.arms = [-0.4, -0.4];
        p.arms[hand] = -0.4 - reach * 1.15;
        p.headX = 0.25;
        p.headY = (hand ? 0.15 : -0.15) * reach;
      }
      p.lean = 0.22;
      p.bodyZ = 0.2;
      p.legs = [-0.15, 0.15];
      tool = 'none';
      if (n % 5 !== 4 && c >= 0.5 && rig.lastBeat !== n) beat = 0.5;
      break;
    }
    case 'build': {
      rig.workPhase += dt / 0.45;
      const c = frac(rig.workPhase);
      const a = c < 0.7 ? mix(-0.4, -1.9, ease(c / 0.7)) : mix(-1.9, -0.4, (c - 0.7) / 0.3);
      p.arms = [-0.9, a];
      p.lean = 0.3;
      p.legs = [-0.35, 0.25];
      p.headX = 0.2;
      tool = 'hammer';
      if (c >= 0.97 && rig.lastBeat !== Math.floor(rig.workPhase) && Math.random() < 0.5) beat = 0.97;
      break;
    }
    case 'throw': {
      const ph = Math.max(0, Math.min(1, u.attackTimer / u.cooldownNow)); // 1 right after a throw, 0 when ready
      let a: number;
      let showSpear = true;
      if (ph > 0.8) {
        a = mix(-0.7, -1.4, (ph - 0.8) / 0.2); // follow-through
        showSpear = false;
        p.lean = 0.2;
      } else if (ph > 0.35) {
        a = -1.0;
      } else {
        a = mix(-3.0, -1.0, ease(ph / 0.35)); // wind up behind the head
        p.lean = -0.15 * (1 - ph / 0.35);
      }
      p.arms = [-1.5, a];
      p.legs = [-0.35, 0.3];
      tool = showSpear ? 'spear' : 'none';
      break;
    }
    case 'stab': {
      const ph = Math.max(0, Math.min(1, u.attackTimer / u.cooldownNow));
      const a = ph > 0.75 ? -1.4 : mix(-2.6, -1.4, ease(ph / 0.75));
      p.arms = [a + 0.2, a];
      p.lean = ph > 0.75 ? 0.25 : 0;
      p.legs = [-0.35, 0.3];
      break;
    }
    case 'punch': {
      // no spear left: goofy alternating fist jabs
      const ph = Math.max(0, Math.min(1, u.attackTimer / u.cooldownNow));
      const hand = Math.floor(u.animTime / Math.max(0.2, u.cooldownNow)) % 2;
      const jab = ph > 0.7 ? Math.sin(((ph - 0.7) / 0.3) * Math.PI) : 0;
      p.arms = [-0.9, -0.9];
      p.arms[hand] = -0.9 - jab * 0.75;
      p.armsZ = [0.25, -0.25];
      p.lean = 0.12 + jab * 0.15;
      p.bodyZ = jab * 0.15;
      p.legs = [-0.35, 0.3];
      p.bodyY = Math.abs(Math.sin(t * 9)) * 0.04; // bouncing on the toes
      tool = 'none';
      break;
    }
    case 'idle': {
      p.bodyY = Math.sin(t * 2.2) * 0.012;
      p.arms = [-0.05 + Math.sin(t * 1.3) * 0.05, -0.05 - Math.sin(t * 1.3) * 0.05];
      p.headY = Math.sin(t * 0.6) * 0.45;
      p.headX = Math.sin(t * 0.9) * 0.06;
      if (hasSpear) p.arms[1] = -0.55;
      // every few seconds, scratch the head
      if (frac(t / 9) < 0.13) {
        p.arms[0] = -2.9;
        p.armsZ[0] = 0.45 + Math.sin(t * 22) * 0.12;
        p.headX = 0.1;
        p.headY = -0.2;
      }
      break;
    }
  }

  // blend towards the pose: quick, but no hard pops between activities
  const k = Math.min(1, dt * 22);
  const sm = (n: TransformNode, axis: 'x' | 'y' | 'z', v: number) => {
    n.rotation[axis] += (v - n.rotation[axis]) * k;
  };
  sm(rig.legs[0], 'x', p.legs[0]);
  sm(rig.legs[1], 'x', p.legs[1]);
  sm(rig.legs[0], 'z', -p.legsZ);
  sm(rig.legs[1], 'z', p.legsZ);
  sm(rig.arms[0], 'x', p.arms[0]);
  sm(rig.arms[1], 'x', p.arms[1]);
  sm(rig.arms[0], 'z', p.armsZ[0]);
  sm(rig.arms[1], 'z', p.armsZ[1]);
  sm(rig.body, 'x', p.lean);
  sm(rig.body, 'z', p.waddle);
  sm(rig.head, 'x', p.headX);
  sm(rig.head, 'y', p.headY);
  rig.body.position.y += (p.bodyY - rig.body.position.y) * k;
  rig.body.position.z += (p.bodyZ - rig.body.position.z) * k;

  rig.axe.setEnabled(tool === 'axe');
  rig.hammer.setEnabled(tool === 'hammer');
  rig.spear?.setEnabled(tool === 'spear' && hasSpear);
  rig.backSpears?.setEnabled(hasSpear);
  for (let i = 0; i < rig.bagSpears.length; i++) rig.bagSpears[i].setEnabled(i < u.spears);
  // the load only shows once they stop working and head home
  const load: ResourceType | null = u.carryAmount > 0 && u.action !== 'work' ? u.carryType : null;
  for (const [type, node] of Object.entries(rig.loads) as [ResourceType, TransformNode][]) node.setEnabled(type === load);

  if (beat >= 0) {
    rig.lastBeat = Math.floor(rig.workPhase);
    const fx = chips(u.root.getScene());
    if (act === 'chop') fx.emit(u.order.type === 'gather' && u.order.node.data.type === 'animal' ? 'dust' : 'wood', workSpot(u, y, 1.0), 4);
    else if (act === 'mine') fx.emit(u.order.type === 'gather' && u.order.node.data.type === 'iron' ? 'iron' : 'stone', workSpot(u, y, 0.35), 5);
    else if (act === 'pick') fx.emit('berry', workSpot(u, y, 0.6), 1, 0.4);
    else if (act === 'build') fx.emit('dust', workSpot(u, y, 0.3), 2, 0.6);
  }
}
