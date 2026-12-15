export type ResourceType = 'wood' | 'stone' | 'food' | 'iron';
export const RESOURCE_TYPES: ResourceType[] = ['wood', 'stone', 'food', 'iron'];
/** Some resources are harder to work: gather time is multiplied by this. */
export const GATHER_EFFORT: Record<ResourceType, number> = { wood: 1, stone: 1, food: 1, iron: 1.6 };
/** A price. `spears` are taken from the tribe's spear stock (made at the Armory). */
export type Cost = Partial<Record<ResourceType | 'spears', number>>;
export type CostKey = keyof Cost;
export const COST_KEYS: CostKey[] = [...RESOURCE_TYPES, 'spears'];

/** Simple description of how a unit looks, built from primitive shapes. */
export type UnitLook = 'worker' | 'spear' | 'archer' | 'carrier' | 'leader' | 'clubber';
export type BuildingLook = 'mainHut' | 'house' | 'farm' | 'barracks' | 'tower' | 'workshop' | 'storage' | 'armory';

/** An alternative attack a unit can switch to. */
export interface AttackDef {
  damage: number;
  range: number;
  cooldown: number;
}

export interface UnitDef {
  id: string;
  name: string;
  description: string;
  cost: Cost;
  trainTime: number; // seconds
  pop: number;
  hp: number;
  armor: number;
  speed: number; // meters per second
  damage: number;
  attackRange: number; // meters, measured from edge to edge
  attackCooldown: number; // seconds
  sightRange: number;
  projectile?: boolean;
  canGather?: boolean;
  canBuild?: boolean;
  /** Fighting unit: auto-attacks enemies nearby and counts as army. */
  warrior?: boolean;
  /**
   * Spear units: how many spears they can hold. The main attack (damage,
   * attackRange...) is the throw and uses up one spear.
   */
  maxSpears?: number;
  /** Spear Carrier: how many spears fit in the bag to hand out. */
  spearBag?: number;
  /** Only one alive (or in training) at a time, e.g. the Leader. */
  unique?: boolean;
  /** Melee stance: stab with the spear instead of throwing it. */
  melee?: AttackDef;
  /** Attack used when the unit has no spear left (bare fists). */
  unarmed?: AttackDef;
  carryCapacity?: number;
  gatherTime?: number; // seconds per resource unit
  look: UnitLook;
  hotkey: string;
}

export interface UpgradeDef {
  id: string;
  name: string;
  description: string;
  cost: Cost;
  researchTime: number;
  /** Extra damage given to the listed units. */
  damageBonus?: number;
  affects?: string[];
  /** Gathering speed bonus for all gatherers, e.g. { wood: 0.4 } = 40% faster. */
  gatherBonus?: Partial<Record<ResourceType, number>>;
  /** Another upgrade that must be researched first. */
  requires?: string;
  hotkey: string;
}

export interface BuildingDef {
  id: string;
  name: string;
  description: string;
  cost: Cost;
  buildTime: number;
  hp: number;
  armor: number;
  /** Footprint in map cells (square). */
  size: number;
  trains?: string[];
  researches?: string[];
  /** Makes spears for the tribe's spear stock, a batch at a time. */
  makesSpears?: { count: number; cost: Cost; time: number; hotkey: string };
  /** Spear units and Spear Carriers walk here to pick up spears from the stock. */
  spearStore?: boolean;
  dropOff?: boolean;
  popProvided?: number;
  /** Passive income, e.g. farms. */
  trickle?: { type: ResourceType; amount: number; interval: number };
  /** Raises how much of each resource the tribe can store. */
  storage?: number;
  /** Defensive tower: throws stones on its own, or spears when a spear unit sits inside. */
  tower?: TowerDef;
  look: BuildingLook;
  hotkey: string;
}

export interface TowerDef {
  stoneDamage: number;
  stoneRange: number;
  stoneCooldown: number;
  maxStones: number;
  /** Stones loaded per click, paid 1 stone each. */
  stoneLoad: number;
  /** A spear unit inside throws this much further than on the ground. */
  spearRangeBonus: number;
  maxSpears: number;
  /** Spears loaded per click, taken from the tribe's spear stock. */
  spearLoad: number;
}

export interface FactionDef {
  id: string;
  name: string;
  tagline: string;
  playable: boolean;
  units: Record<string, UnitDef>;
  buildings: Record<string, BuildingDef>;
  upgrades: Record<string, UpgradeDef>;
  mainBuilding: string;
  worker: string;
  /** Buildings a worker can construct, in button order. */
  buildMenu: string[];
  startUnits: string[];
  startResources: Record<ResourceType, number>;
  /** How much of each resource fits without any storage buildings. */
  baseStorage: number;
  /** Every `interval` seconds each unit eats `food` (times its pop). */
  upkeep?: { food: number; interval: number; starveDamage: number };
}
