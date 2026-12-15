import type { Mesh, TransformNode } from '@babylonjs/core';
import type { BuildingDef, FactionDef, ResourceType, UnitDef } from '../data/types';
import type { MapResourceData, MapResourceKind } from '../world/mapTypes';
import type { Point } from './Grid';
import type { UnitRig } from './meshes';

export class Player {
  resources: Record<ResourceType, number>;
  upgrades = new Set<string>();
  /** Spear stock: made at the Armory, used to train Spear Throwers, restock and load towers. */
  spears = 0;
  defeated = false;
  constructor(
    public index: number,
    public name: string,
    public faction: FactionDef,
    public color: string,
    public isAI: boolean,
  ) {
    this.resources = { ...faction.startResources };
  }
}

let nextEntityId = 1;

export abstract class Entity {
  readonly id = nextEntityId++;
  abstract readonly kind: 'unit' | 'building';
  hp: number;
  alive = true;
  x = 0;
  z = 0;
  selected = false;
  lastDamagedAt = -999;
  root!: TransformNode;
  ring!: Mesh;
  hpBar!: { root: TransformNode; set(r: number): void };
  constructor(public owner: Player, public maxHp: number) {
    this.hp = maxHp;
  }
  abstract get radius(): number;
  abstract get armor(): number;
  /** Distance from point to this entity's edge. */
  abstract edgeDistance(p: Point): number;
}

export type Order =
  | { type: 'idle' }
  | { type: 'move'; x: number; z: number; attackMove: boolean }
  | { type: 'attack'; target: Entity }
  | { type: 'gather'; node: ResourceNode; approach?: Point | null; misses?: number }
  | { type: 'return'; resume?: ResourceNode; resumeType?: ResourceType; resumeAt?: Point }
  | { type: 'build'; building: Building }
  /** walk to the Armory and take spears from the tribe's stock */
  | { type: 'restock'; building: Building; taken: number }
  /** sitting inside a tower */
  | { type: 'garrison'; building: Building; inside: boolean }
  /** Spear Carrier walks to a spear unit and hands over spears */
  | { type: 'resupply'; target: Unit; resume: Point | null };

export class Unit extends Entity {
  readonly kind = 'unit';
  order: Order = { type: 'idle' };
  path: Point[] = [];
  pathGoal: Point | null = null;
  repathTimer = 0;
  attackTimer = 0;
  restockTimer = 0;
  workTimer = 0;
  scanTimer = Math.random() * 0.4;
  stuckTimer = 0;
  lastPos: Point = { x: 0, z: 0 };
  carryType: ResourceType | null = null;
  /** spears in hand (spear units only) */
  spears = 0;
  /** spear units: throw the spear, or keep it and stab */
  stance: 'throw' | 'melee' = 'throw';
  /** how the last/current attack looks, for animation */
  attackStyle: 'throw' | 'stab' | 'punch' = 'stab';
  /** cooldown of the current attack, for animation */
  cooldownNow = 1;
  carryAmount = 0;
  facing = 0;
  moving = false;
  animTime = Math.random() * 10;
  /** what the unit is doing right now, for animation */
  action: 'none' | 'work' | 'attack' = 'none';
  /** attack-move destination to continue to after a fight */
  resumeMove: Point | null = null;
  /** target was picked automatically (not ordered by the player) */
  autoTarget = false;
  guardPos: Point | null = null;
  body!: TransformNode;
  tool!: TransformNode;
  carryMesh!: Mesh;
  /** animated parts of the model (see animate.ts) */
  rig!: UnitRig;
  constructor(owner: Player, public def: UnitDef) {
    super(owner, def.hp);
  }
  get radius() {
    return 0.45;
  }
  get armor() {
    return this.def.armor;
  }
  edgeDistance(p: Point) {
    return Math.hypot(p.x - this.x, p.z - this.z) - this.radius;
  }
}

export interface QueueItem {
  kind: 'unit' | 'upgrade' | 'spears';
  id: string;
  total: number;
  remaining: number;
}

export class Building extends Entity {
  readonly kind = 'building';
  progress = 0;
  queue: QueueItem[] = [];
  rally: Point | null = null;
  rallyNode: ResourceNode | null = null;
  trickleTimer = 0;
  /** towers: who sits inside, and what's loaded */
  garrison: Unit | null = null;
  stones = 0;
  spears = 0;
  attackTimer = 0;
  scanTimer = 0;
  target: Entity | null = null;
  constructor(owner: Player, public def: BuildingDef, public cx: number, public cz: number, complete: boolean) {
    super(owner, def.hp);
    this.x = cx + def.size / 2;
    this.z = cz + def.size / 2;
    if (complete) this.progress = 1;
    else this.hp = Math.max(1, Math.round(def.hp * 0.1));
  }
  get complete() {
    return this.progress >= 1;
  }
  get radius() {
    return this.def.size / 2;
  }
  get armor() {
    return this.def.armor;
  }
  edgeDistance(p: Point) {
    const h = this.def.size / 2;
    const dx = Math.max(Math.abs(p.x - this.x) - h, 0);
    const dz = Math.max(Math.abs(p.z - this.z) - h, 0);
    return Math.hypot(dx, dz);
  }
}

export const KIND_TO_RESOURCE: Record<MapResourceKind, ResourceType> = {
  tree: 'wood',
  rock: 'stone',
  berry: 'food',
  animal: 'food',
  iron: 'iron',
};

export class ResourceNode {
  readonly type: ResourceType;
  amount: number;
  /** What it started with, to show how used up it is. */
  readonly maxAmount: number;
  readonly x: number;
  readonly z: number;
  readonly cx: number;
  readonly cz: number;
  constructor(public data: MapResourceData) {
    this.type = KIND_TO_RESOURCE[data.type];
    this.amount = data.amount;
    this.maxAmount = Math.max(1, (data as { maxAmount?: number }).maxAmount ?? data.amount);
    this.x = data.x;
    this.z = data.z;
    this.cx = Math.floor(data.x);
    this.cz = Math.floor(data.z);
  }
  get depleted() {
    return this.amount <= 0;
  }
  edgeDistance(p: Point) {
    return Math.hypot(p.x - this.x, p.z - this.z) - Math.max(0.5, this.data.blockRadius ?? 0.5);
  }
}

export interface Projectile {
  mesh: Mesh;
  x: number;
  y: number;
  z: number;
  target: Entity;
  damage: number;
  speed: number;
  attacker: Entity;
}
