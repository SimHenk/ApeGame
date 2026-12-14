export type ResourceType = 'wood' | 'stone' | 'food';
export const RESOURCE_TYPES: ResourceType[] = ['wood', 'stone', 'food'];
export type Cost = Partial<Record<ResourceType, number>>;

/** Simple description of how a unit looks, built from primitive shapes. */
export type UnitLook = 'worker' | 'spear' | 'archer';
export type BuildingLook = 'mainHut' | 'house' | 'farm' | 'barracks';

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
  damageBonus: number;
  affects: string[];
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
  dropOff?: boolean;
  popProvided?: number;
  /** Passive income, e.g. farms. */
  trickle?: { type: ResourceType; amount: number; interval: number };
  look: BuildingLook;
  hotkey: string;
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
}
