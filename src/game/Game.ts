import type { TransformNode } from '@babylonjs/core';
import {
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  Scene,
  ShadowGenerator,
  Vector3,
} from '@babylonjs/core';
import type { BuildingDef, Cost, FactionDef, ResourceType, UnitDef } from '../data/types';
import { GATHER_EFFORT, RESOURCE_TYPES } from '../data/types';
import type { MapData, MapProvider, MapView } from '../world/mapTypes';
import { Building, Entity, Order, Player, Projectile, ResourceNode, Unit } from './entities';
import { Grid, Point } from './Grid';
import { TargetFlasher } from './flash';
import { MeshFactory } from './meshes';
import { animateUnit, attachUnitModel } from './animate';

export interface GameOptions {
  seed: number;
  playerFaction: FactionDef;
  enemyFaction: FactionDef;
  mapProvider: MapProvider;
}

const PLAYER_COLORS = ['#2f7fe0', '#d63a3a'];
/** How far (beyond both edges) a unit can reach a resource it is gathering. */
const GATHER_REACH = 0.9;

export class Game {
  readonly scene: Scene;
  readonly map: MapData;
  readonly view: MapView;
  readonly grid: Grid;
  readonly meshes: MeshFactory;
  readonly flasher: TargetFlasher;
  readonly players: Player[];
  readonly units: Unit[] = [];
  readonly buildings: Building[] = [];
  readonly nodes = new Map<string | number, ResourceNode>();
  readonly projectiles: Projectile[] = [];
  selection: Entity[] = [];
  time = 0;
  over = false;
  private shadows: ShadowGenerator;
  private lastAttackWarning = -999;
  private victoryTimer = 0;
  private listeners: { message: ((text: string) => void)[]; gameOver: ((won: boolean) => void)[] } = {
    message: [],
    gameOver: [],
  };
  /** Called whenever an entity of the given player is hurt. Used by the AI to defend. */
  onAttacked: ((victim: Entity, attacker: Entity) => void) | null = null;

  constructor(
    readonly engine: Engine,
    opts: GameOptions,
  ) {
    const scene = (this.scene = new Scene(engine));
    scene.clearColor = new Color4(0.55, 0.74, 0.9, 1);
    scene.ambientColor = new Color3(0.3, 0.3, 0.3);
    const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, -0.3), scene);
    hemi.intensity = 0.65;
    hemi.groundColor = new Color3(0.35, 0.32, 0.28);
    const sun = new DirectionalLight('sun', new Vector3(-0.5, -1, 0.35), scene);
    sun.intensity = 0.75;
    this.meshes = new MeshFactory(scene);
    this.flasher = new TargetFlasher(scene);

    this.map = opts.mapProvider.generate(opts.seed);
    this.view = opts.mapProvider.render(scene, this.map);
    this.view.ground.isPickable = true;
    this.grid = new Grid(this.map);

    sun.position = new Vector3(this.map.size / 2 + 60, 120, this.map.size / 2 - 40);
    sun.shadowMinZ = 1;
    sun.shadowMaxZ = 400;
    this.shadows = new ShadowGenerator(2048, sun);
    this.shadows.bias = 0.0015;
    this.shadows.usePercentageCloserFiltering = true;
    this.shadows.filteringQuality = ShadowGenerator.QUALITY_LOW;
    for (const m of scene.meshes) if (m !== this.view.ground && m.isEnabled()) this.shadows.addShadowCaster(m, false);
    this.view.ground.receiveShadows = true;

    for (const r of this.map.resources) {
      if (r.amount <= 0) continue;
      const node = new ResourceNode(r);
      this.nodes.set(r.id, node);
      if (r.type !== 'animal') this.grid.block(node.cx, node.cz);
    }

    this.players = [
      new Player(0, 'You', opts.playerFaction, PLAYER_COLORS[0], false),
      new Player(1, 'Rival tribe', opts.enemyFaction, PLAYER_COLORS[1], true),
    ];
    for (const p of this.players) this.setupStart(p);
  }

  get human() {
    return this.players[0];
  }

  // ---------------------------------------------------------------- events
  on(ev: 'message', fn: (text: string) => void): void;
  on(ev: 'gameOver', fn: (won: boolean) => void): void;
  on(ev: 'message' | 'gameOver', fn: (arg: never) => void) {
    (this.listeners[ev] as unknown[]).push(fn);
  }
  message(text: string) {
    for (const fn of this.listeners.message) fn(text);
  }

  // ---------------------------------------------------------------- setup
  /**
   * Nobody starts with a base: the tribe arrives at its spawn spot with
   * enough resources to build a Campfire Hall wherever it wants.
   */
  private setupStart(p: Player) {
    const spot = this.map.baseSpots.find((s) => s.player === p.index) ?? this.map.baseSpots[p.index];
    // a small circle, facing the map centre
    const toCentre = { x: this.map.size / 2 - spot.x, z: this.map.size / 2 - spot.z };
    const len = Math.hypot(toCentre.x, toCentre.z) || 1;
    const n = p.faction.startUnits.length;
    p.faction.startUnits.forEach((uid, i) => {
      const a = (i / n) * Math.PI * 2;
      const at = { x: spot.x + Math.cos(a) * 1.6 + (toCentre.x / len) * 2, z: spot.z + Math.sin(a) * 1.6 + (toCentre.z / len) * 2 };
      this.spawnUnit(p, p.faction.units[uid], at);
    });
  }

  /** Where a player's tribe starts (for the camera and the AI). */
  spawnSpot(p: Player): Point {
    const spot = this.map.baseSpots.find((s) => s.player === p.index) ?? this.map.baseSpots[p.index];
    return { x: spot.x, z: spot.z };
  }

  // ---------------------------------------------------------------- creation
  spawnUnit(owner: Player, def: UnitDef, at: Point): Unit {
    const u = new Unit(owner, def);
    const [cx, cz] = this.grid.cellOf(at.x, at.z);
    if (!this.grid.isFree(cx, cz)) {
      const free = this.grid.nearestFree(cx, cz);
      if (free) at = this.grid.cellCenter(free[0], free[1]);
    }
    u.x = at.x;
    u.z = at.z;
    u.lastPos = { x: at.x, z: at.z };
    u.facing = Math.atan2(this.map.size / 2 - at.x, this.map.size / 2 - at.z);
    this.buildUnitVisual(u);
    this.units.push(u);
    this.syncUnitVisual(u, 0);
    return u;
  }

  /** (Re)create a unit's model, selection ring and health bar from its def. */
  private buildUnitVisual(u: Unit) {
    attachUnitModel(u, this.meshes.unit(u.def.look, u.owner.color));
    u.ring = this.meshes.ring(0.6, u.owner === this.human ? '#7dff7d' : '#ff6b6b');
    u.ring.parent = u.root;
    u.ring.isVisible = false;
    const bar = this.meshes.healthBar(0.9);
    bar.root.parent = u.root;
    bar.root.position.y = 2.45;
    bar.root.setEnabled(false);
    u.hpBar = bar;
    u.root.rotation.y = u.facing;
    this.tagMeshes(u);
  }

  /** Turn a unit into another unit type in place (e.g. gatherer -> Spear Thrower). */
  convertUnit(u: Unit, def: UnitDef) {
    const ratio = u.hp / u.maxHp;
    const facing = u.root.rotation.y;
    u.root.dispose();
    u.def = def;
    u.maxHp = def.hp;
    u.hp = Math.max(1, Math.round(def.hp * ratio));
    u.attackTimer = 0;
    u.spears = def.maxSpears ?? 0;
    this.buildUnitVisual(u);
    u.root.rotation.y = facing;
    this.syncUnitVisual(u, 0);
  }

  /** What refilling a spear unit's hands costs. */
  restockCost(u: Unit): Cost {
    const per = u.def.spearCost ?? {};
    const n = this.restockCount(u);
    const out: Cost = {};
    for (const r of RESOURCE_TYPES) if (per[r]) out[r] = per[r]! * n;
    return out;
  }

  /** How many spears a unit would buy now: what's missing, limited by what we can pay for. */
  restockCount(u: Unit): number {
    const missing = Math.max(0, this.spearCapacity(u) - u.spears);
    const per = u.def.spearCost ?? {};
    let n = missing;
    for (const r of RESOURCE_TYPES) if (per[r]) n = Math.min(n, Math.floor(u.owner.resources[r] / per[r]!));
    return n;
  }

  spearCapacity(u: Unit) {
    return u.def.maxSpears ?? u.def.spearBag ?? 0;
  }

  /** Buildings of a player that can arm units into the given unit type. */
  armingBuildings(p: Player, into: string) {
    return this.buildings.filter((b) => b.owner === p && b.alive && b.complete && b.def.arms?.includes(into));
  }

  createBuilding(owner: Player, def: BuildingDef, cx: number, cz: number, complete: boolean): Building {
    const b = new Building(owner, def, cx, cz, complete);
    b.root = this.meshes.building(def.look, def.size, owner.color);
    b.root.position.set(b.x, this.map.heightAt(b.x, b.z), b.z);
    b.ring = this.meshes.ring(def.size * 0.72, owner === this.human ? '#7dff7d' : '#ff6b6b');
    b.ring.position.set(b.x, this.map.heightAt(b.x, b.z) + 0.08, b.z);
    b.ring.isVisible = false;
    const bar = this.meshes.healthBar(Math.min(4, def.size * 0.6));
    bar.root.position.set(b.x, this.map.heightAt(b.x, b.z) + 5 + def.size * 0.25, b.z);
    bar.root.setEnabled(false);
    b.hpBar = bar;
    this.grid.block(cx, cz, def.size, def.size);
    this.tagMeshes(b);
    this.buildings.push(b);
    this.updateBuildingVisual(b);
    // push units out of the new footprint
    for (const u of this.units) {
      if (this.grid.isFreeAt(u.x, u.z)) continue;
      const [ux, uz] = this.grid.cellOf(u.x, u.z);
      const free = this.grid.nearestFree(ux, uz);
      if (free) {
        const c = this.grid.cellCenter(free[0], free[1]);
        u.x = c.x;
        u.z = c.z;
        u.path = [];
      }
    }
    return b;
  }

  private tagMeshes(e: Entity) {
    for (const m of e.root.getChildMeshes(false)) {
      if (m === e.ring || m.parent === e.hpBar?.root) continue;
      m.metadata = { entity: e };
      m.isPickable = true;
      this.shadows.addShadowCaster(m, false);
    }
  }

  // ---------------------------------------------------------------- economy
  canAfford(p: Player, cost: Cost) {
    return RESOURCE_TYPES.every((r) => p.resources[r] >= (cost[r] ?? 0));
  }
  pay(p: Player, cost: Cost) {
    for (const r of RESOURCE_TYPES) p.resources[r] -= cost[r] ?? 0;
  }
  refund(p: Player, cost: Cost) {
    for (const r of RESOURCE_TYPES) p.resources[r] += cost[r] ?? 0;
  }
  missing(p: Player, cost: Cost): string {
    return RESOURCE_TYPES.filter((r) => p.resources[r] < (cost[r] ?? 0)).join(' and ');
  }
  /** How much of each resource the player can keep. */
  storageCap(p: Player) {
    let n = p.faction.baseStorage;
    for (const b of this.buildings) if (b.owner === p && b.alive && b.complete) n += b.def.storage ?? 0;
    return n;
  }

  private lastFullWarning = -999;
  /** Add gathered resources; anything above the storage cap is lost. */
  addResource(p: Player, type: ResourceType, n: number) {
    const cap = this.storageCap(p);
    const room = Math.max(0, cap - p.resources[type]);
    p.resources[type] += Math.min(n, room);
    if (n > room && p === this.human && this.time - this.lastFullWarning > 20) {
      this.lastFullWarning = this.time;
      this.message(`Your storage is full (${cap}). Build a Storehouse to keep more!`);
    }
  }

  popUsed(p: Player) {
    let n = 0;
    for (const u of this.units) if (u.owner === p && u.alive) n += u.def.pop;
    return n;
  }
  popCap(p: Player) {
    let n = 0;
    for (const b of this.buildings) if (b.owner === p && b.alive && b.complete) n += b.def.popProvided ?? 0;
    return Math.min(n, 200);
  }
  unitsOf(p: Player) {
    return this.units.filter((u) => u.owner === p && u.alive);
  }
  buildingsOf(p: Player) {
    return this.buildings.filter((b) => b.owner === p && b.alive);
  }
  /** The attack a unit uses right now: thrown spear, stab, or bare fists. */
  weapon(u: Unit): { style: 'throw' | 'stab' | 'punch'; damage: number; range: number; cooldown: number; projectile: boolean } {
    const d = u.def;
    if (d.maxSpears) {
      if (u.spears <= 0) {
        const f = d.unarmed ?? { damage: 3, range: 0.6, cooldown: 1.5 };
        return { style: 'punch', damage: f.damage, range: f.range, cooldown: f.cooldown, projectile: false };
      }
      if (u.stance === 'melee' && d.melee) {
        return { style: 'stab', damage: d.melee.damage + this.damageBonus(u), range: d.melee.range, cooldown: d.melee.cooldown, projectile: false };
      }
      return { style: 'throw', damage: d.damage, range: d.attackRange, cooldown: d.attackCooldown, projectile: true };
    }
    return { style: d.projectile ? 'throw' : 'stab', damage: d.damage + this.damageBonus(u), range: d.attackRange, cooldown: d.attackCooldown, projectile: !!d.projectile };
  }

  /** Damage that the current weapon does (used by the HUD). */
  unitDamage(u: Unit) {
    return this.weapon(u).damage;
  }

  private damageBonus(u: Unit) {
    let d = 0;
    for (const up of u.owner.upgrades) {
      const def = u.owner.faction.upgrades[up];
      if (def?.damageBonus && def.affects?.includes(u.def.id)) d += def.damageBonus;
    }
    return d;
  }

  /** A unique unit (e.g. the Leader) that is alive or already in a queue. */
  hasUnique(p: Player, id: string) {
    return this.units.some((u) => u.alive && u.owner === p && u.def.id === id) || this.buildings.some((b) => b.alive && b.owner === p && b.queue.some((q) => q.id === id));
  }

  /** Queue a unit or upgrade. Returns an error message, or null on success. */
  enqueue(b: Building, kind: 'unit' | 'upgrade', id: string): string | null {
    const p = b.owner;
    if (!b.complete) return 'Building is not finished yet';
    if (b.queue.length >= 5) return 'Queue is full';
    let cost: Cost;
    let time: number;
    if (kind === 'unit') {
      const def = p.faction.units[id];
      if (def.unique && this.hasUnique(p, id)) return `You already have a ${def.name}`;
      cost = def.cost;
      time = def.trainTime;
    } else {
      const def = p.faction.upgrades[id];
      if (p.upgrades.has(id)) return 'Already researched';
      if (def.requires && !p.upgrades.has(def.requires)) return `Research ${p.faction.upgrades[def.requires]?.name ?? def.requires} first`;
      if (this.buildings.some((x) => x.owner === p && x.queue.some((q) => q.id === id))) return 'Already researching';
      cost = def.cost;
      time = def.researchTime;
    }
    if (!this.canAfford(p, cost)) return `Not enough ${this.missing(p, cost)}`;
    this.pay(p, cost);
    b.queue.push({ kind, id, total: time, remaining: time });
    return null;
  }

  cancelQueue(b: Building, index: number) {
    const item = b.queue[index];
    if (!item) return;
    b.queue.splice(index, 1);
    const f = b.owner.faction;
    this.refund(b.owner, item.kind === 'unit' ? f.units[item.id].cost : f.upgrades[item.id].cost);
  }

  canPlace(def: BuildingDef, cx: number, cz: number) {
    // footprint plus a one-cell walkway around it
    if (!this.grid.isAreaFree(cx, cz, def.size, def.size)) return false;
    for (let z = cz - 1; z <= cz + def.size; z++) {
      for (let x = cx - 1; x <= cx + def.size; x++) {
        if (!this.grid.inBounds(x, z)) return false;
        if (z === cz - 1 || z === cz + def.size || x === cx - 1 || x === cx + def.size) {
          if (!this.grid.isFree(x, z)) return false;
        }
      }
    }
    if (this.map.isBuildable) return this.map.isBuildable(cx + def.size / 2, cz + def.size / 2, def.size / 2);
    return true;
  }

  /** Find a free spot for a building near a point, spiralling outwards. */
  findBuildSpot(def: BuildingDef, near: Point, maxRadius = 25, minRadius = 0): [number, number] | null {
    const [ncx, ncz] = this.grid.cellOf(near.x, near.z);
    for (let r = minRadius; r <= maxRadius; r++) {
      const candidates: [number, number][] = [];
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dz)) === r) candidates.push([ncx + dx - Math.floor(def.size / 2), ncz + dz - Math.floor(def.size / 2)]);
      candidates.sort(() => Math.random() - 0.5);
      for (const [cx, cz] of candidates) if (this.canPlace(def, cx, cz)) return [cx, cz];
    }
    return null;
  }

  /** Pay for and place a building, then send the workers to build it. */
  placeBuilding(p: Player, defId: string, cx: number, cz: number, workers: Unit[]): Building | string {
    const def = p.faction.buildings[defId];
    if (!this.canPlace(def, cx, cz)) return "Can't build there";
    if (!this.canAfford(p, def.cost)) return `Not enough ${this.missing(p, def.cost)}`;
    this.pay(p, def.cost);
    const b = this.createBuilding(p, def, cx, cz, false);
    this.orderBuild(workers, b);
    return b;
  }

  // ---------------------------------------------------------------- orders
  private setOrder(u: Unit, order: Order) {
    this.refundArming(u);
    if (u.order.type === 'garrison' && u.order.inside && order.type !== 'garrison') this.leaveTower(u);
    u.order = order;
    u.path = [];
    u.pathGoal = null;
    u.workTimer = 0;
    u.resumeMove = null;
    u.autoTarget = false;
  }

  /** Give back the weapon cost if a unit is pulled away mid-arming. */
  private refundArming(u: Unit) {
    const o = u.order;
    if (o.type !== 'arm' || !o.paid) return;
    o.paid = false;
    if (o.cost) this.refund(u.owner, o.cost);
  }

  orderMove(units: Unit[], target: Point, attackMove = false) {
    const offsets = formation(units.length);
    // keep the group's shape: sort units by angle so they don't cross paths
    const sorted = [...units].sort((a, b) => a.x - b.x || a.z - b.z);
    sorted.forEach((u, i) => {
      const o = offsets[i];
      let goal = { x: target.x + o.x, z: target.z + o.z };
      if (!this.grid.isFreeAt(goal.x, goal.z)) goal = target;
      this.setOrder(u, { type: 'move', x: goal.x, z: goal.z, attackMove });
    });
  }

  orderAttack(units: Unit[], target: Entity) {
    for (const u of units) if (u.owner !== target.owner) this.setOrder(u, { type: 'attack', target });
  }

  orderGather(units: Unit[], node: ResourceNode) {
    for (const u of units) {
      if (!u.def.canGather) continue;
      this.setOrder(u, { type: 'gather', node });
    }
  }

  orderBuild(units: Unit[], b: Building) {
    for (const u of units) if (u.def.canBuild) this.setOrder(u, { type: 'build', building: b });
  }

  /**
   * Send units to the nearest building that can arm them into `into`.
   * They pay when they arrive. Returns how many units were sent.
   */
  orderArm(units: Unit[], into: string, at?: Building): number {
    let sent = 0;
    for (const u of units) {
      const def = u.owner.faction.units[into];
      const restock = into === u.def.id && this.spearCapacity(u) > 0;
      if (!def || (def.armedFrom !== u.def.id && !restock)) continue;
      let b = at && at.alive && at.complete && at.def.arms?.includes(into) ? at : null;
      if (!b) {
        let bestD = Infinity;
        for (const x of this.armingBuildings(u.owner, into)) {
          const d = x.edgeDistance(u);
          if (d < bestD) {
            bestD = d;
            b = x;
          }
        }
      }
      if (!b) continue;
      this.setOrder(u, { type: 'arm', building: b, into, paid: false });
      sent++;
    }
    return sent;
  }

  orderStop(units: Unit[]) {
    for (const u of units) this.setOrder(u, { type: 'idle' });
  }

  orderReturn(units: Unit[]) {
    for (const u of units) if (u.carryAmount > 0) this.setOrder(u, { type: 'return', resumeType: u.carryType ?? undefined, resumeAt: { x: u.x, z: u.z } });
  }

  /** Right-click style command: decide what to do based on what was clicked. */
  smartCommand(units: Unit[], point: Point, entity: Entity | null, node: ResourceNode | null, forceAttackMove = false) {
    if (units.length === 0) return;
    const owner = units[0].owner;
    if (entity && entity.alive && entity.owner !== owner) {
      this.orderAttack(units, entity);
      return 'attack';
    }
    // right click an own tower with a spear unit: it climbs in
    if (entity instanceof Building && entity.owner === owner && entity.complete && entity.def.tower) {
      const climber = units.find((u) => u.def.maxSpears) ?? null;
      if (climber && (!entity.garrison || !entity.garrison.alive)) {
        this.orderGarrison(climber, entity);
        const rest = units.filter((u) => u !== climber);
        if (rest.length) this.orderMove(rest, point);
        return 'build';
      }
    }
    const workers = units.filter((u) => u.def.canGather);
    const others = units.filter((u) => !u.def.canGather);
    if (node && !node.depleted && workers.length) {
      this.orderGather(workers, node);
      if (others.length) this.orderMove(others, point);
      return 'gather';
    }
    if (entity instanceof Building && entity.owner === owner && workers.length) {
      if (!entity.complete) {
        this.orderBuild(workers, entity);
        if (others.length) this.orderMove(others, point);
        return 'build';
      }
      if (entity.def.dropOff && workers.some((w) => w.carryAmount > 0)) {
        this.orderReturn(workers.filter((w) => w.carryAmount > 0));
        const rest = units.filter((u) => u.carryAmount === 0);
        if (rest.length) this.orderMove(rest, point);
        return 'return';
      }
    }
    this.orderMove(units, point, forceAttackMove);
    return forceAttackMove ? 'attackMove' : 'move';
  }

  // ---------------------------------------------------------------- queries
  nearestNode(
    type: ResourceType,
    p: Point,
    maxDist = Infinity,
    near?: Point,
    accept?: (n: ResourceNode) => boolean,
  ): ResourceNode | null {
    let best: ResourceNode | null = null;
    let bestD = maxDist;
    const ref = near ?? p;
    for (const n of this.nodes.values()) {
      if (n.type !== type || n.depleted) continue;
      const d = Math.hypot(n.x - ref.x, n.z - ref.z);
      if (d < bestD && (!accept || accept(n))) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  nearestDropOff(p: Player, at: Point): Building | null {
    let best: Building | null = null;
    let bestD = Infinity;
    for (const b of this.buildings) {
      if (b.owner !== p || !b.alive || !b.complete || !b.def.dropOff) continue;
      const d = b.edgeDistance(at);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  /** Closest enemy within range. Prefers units that can fight back, then other units, then buildings. */
  findEnemy(u: { owner: Player; x: number; z: number }, range: number): Entity | null {
    let best: Entity | null = null;
    let bestScore = Infinity;
    for (const e of this.units) {
      if (!e.alive || e.owner === u.owner || isInside(e)) continue;
      const d = e.edgeDistance(u);
      if (d > range) continue;
      const score = d + (e.def.warrior ? 0 : 4);
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    if (best) return best;
    for (const b of this.buildings) {
      if (!b.alive || b.owner === u.owner) continue;
      const d = b.edgeDistance(u);
      if (d > range) continue;
      if (d + 10 < bestScore) {
        bestScore = d + 10;
        best = b;
      }
    }
    return best;
  }

  /** Seconds per resource unit for this unit and resource. */
  gatherTime(u: Unit, type: ResourceType) {
    let bonus = 0;
    for (const up of u.owner.upgrades) bonus += u.owner.faction.upgrades[up]?.gatherBonus?.[type] ?? 0;
    return ((u.def.gatherTime ?? 1) * GATHER_EFFORT[type]) / (1 + bonus);
  }

  /** Food eaten per minute by a player's tribe. */
  foodUpkeepPerMinute(p: Player) {
    const up = p.faction.upkeep;
    if (!up) return 0;
    return (this.popUsed(p) * up.food * 60) / up.interval;
  }

  private upkeepTimer = 0;
  private lastStarveWarning = -999;
  /** Everyone eats. With no food left, the whole tribe starves and gets hurt. */
  private updateUpkeep(dt: number) {
    this.upkeepTimer += dt;
    for (const p of this.players) {
      const up = p.faction.upkeep;
      if (!up || p.defeated) continue;
      // each player ticks on its own interval, using the shared timer
      const ticks = Math.floor(this.upkeepTimer / up.interval) - Math.floor((this.upkeepTimer - dt) / up.interval);
      for (let i = 0; i < ticks; i++) {
        const need = this.popUsed(p) * up.food;
        if (p.resources.food >= need) {
          p.resources.food -= need;
          continue;
        }
        p.resources.food = 0;
        for (const u of this.units) {
          if (u.owner !== p || !u.alive) continue;
          u.hp -= up.starveDamage;
          u.lastDamagedAt = this.time;
          if (u.hp <= 0) this.kill(u);
        }
        if (p === this.human && this.time - this.lastStarveWarning > 15) {
          this.lastStarveWarning = this.time;
          this.message('Your tribe is starving! Gather food or build farms.');
        }
      }
    }
  }

  // ---------------------------------------------------------------- update
  update(dt: number) {
    if (this.over) return;
    this.time += dt;
    for (const u of this.units) if (u.alive) this.updateUnit(u, dt);
    this.separate(dt);
    for (const b of this.buildings) if (b.alive) this.updateBuilding(b, dt);
    this.updateProjectiles(dt);
    this.updateUpkeep(dt);
    this.flasher.update(dt);
    for (const u of this.units) if (u.alive) this.syncUnitVisual(u, dt);
    for (const b of this.buildings) if (b.alive) this.updateBuildingVisual(b);
    this.cleanup();
    this.victoryTimer -= dt;
    if (this.victoryTimer <= 0) {
      this.victoryTimer = 1;
      this.checkVictory();
    }
  }

  orderGarrison(u: Unit, b: Building) {
    if (!b.def.tower || !b.complete) return;
    this.setOrder(u, { type: 'garrison', building: b, inside: false });
  }

  /** Put a unit from inside a tower back on the ground next to it. */
  private leaveTower(u: Unit) {
    if (u.order.type !== 'garrison') return;
    const b = u.order.building;
    if (b.garrison === u) b.garrison = null;
    const [cx, cz] = this.grid.cellOf(b.x, b.z + b.def.size / 2 + 0.8);
    const free = this.grid.nearestFree(cx, cz);
    const at = free ? this.grid.cellCenter(free[0], free[1]) : { x: b.x, z: b.z + b.def.size / 2 + 0.8 };
    u.x = at.x;
    u.z = at.z;
    u.lastPos = { x: at.x, z: at.z };
    u.root.setEnabled(true);
  }

  /** Load stones or spears into a tower. Returns an error, or null. */
  loadTower(b: Building, what: 'stones' | 'spears'): string | null {
    const t = b.def.tower;
    if (!t || !b.complete) return 'Not a finished tower';
    const p = b.owner;
    if (what === 'stones') {
      const n = Math.min(t.stoneLoad, t.maxStones - b.stones);
      if (n <= 0) return 'The tower is full of stones';
      const cost = { stone: n };
      if (!this.canAfford(p, cost)) return `Not enough ${this.missing(p, cost)}`;
      this.pay(p, cost);
      b.stones += n;
      return null;
    }
    const n = Math.min(t.spearLoad, t.maxSpears - b.spears);
    if (n <= 0) return 'The tower is full of spears';
    const cost = this.towerSpearCost(b, n);
    if (!this.canAfford(p, cost)) return `Not enough ${this.missing(p, cost)}`;
    this.pay(p, cost);
    b.spears += n;
    return null;
  }

  towerSpearCost(b: Building, n = b.def.tower?.spearLoad ?? 0): Cost {
    const per = Object.values(b.owner.faction.units).find((d) => d.maxSpears)?.spearCost ?? {};
    const out: Cost = {};
    for (const r of RESOURCE_TYPES) if (per[r]) out[r] = per[r]! * n;
    return out;
  }

  /**
   * Towers throw on their own: deadly spears if a spear unit sits inside and
   * has (or the tower has) spears, otherwise stones while any are loaded.
   */
  private updateTower(b: Building, dt: number) {
    const t = b.def.tower!;
    b.attackTimer -= dt;
    const g = b.garrison && b.garrison.alive ? b.garrison : null;
    // the spear unit inside takes spears from the tower's stock
    if (g && g.def.maxSpears && g.spears < g.def.maxSpears && b.spears > 0) {
      const n = Math.min(b.spears, g.def.maxSpears - g.spears);
      b.spears -= n;
      g.spears += n;
    }
    const spearReady = !!g && !!g.def.maxSpears && g.spears > 0;
    const range = Math.max(spearReady ? g!.def.attackRange + t.spearRangeBonus : 0, b.stones > 0 ? t.stoneRange : 0);
    if (range <= 0 || b.attackTimer > 0) return;
    b.scanTimer -= dt;
    if (!b.target || !b.target.alive || b.target.edgeDistance(b) - b.radius > range) {
      if (b.scanTimer > 0) return;
      b.scanTimer = 0.4;
      b.target = this.findEnemy(b, range + b.radius);
      if (!b.target) return;
    }
    const target = b.target;
    const dist = target.edgeDistance(b) - b.radius;
    const y = this.map.heightAt(b.x, b.z) + 4;
    if (spearReady && dist <= g!.def.attackRange + t.spearRangeBonus) {
      g!.spears--;
      b.attackTimer = g!.def.attackCooldown;
      const mesh = this.meshes.spear();
      mesh.position.set(b.x, y, b.z);
      this.projectiles.push({ mesh, x: b.x, y, z: b.z, target, damage: g!.def.damage, speed: 16, attacker: b });
      return;
    }
    if (b.stones > 0 && dist <= t.stoneRange) {
      b.stones--;
      b.attackTimer = t.stoneCooldown;
      const mesh = this.meshes.stone();
      mesh.position.set(b.x, y, b.z);
      this.projectiles.push({ mesh, x: b.x, y, z: b.z, target, damage: t.stoneDamage, speed: 13, attacker: b });
    }
  }

  /** Spears paid for in a restock cost. */
  private countFromCost(u: Unit, cost: Cost | undefined): number {
    const per = u.def.spearCost ?? {};
    for (const r of RESOURCE_TYPES) if (per[r] && cost?.[r]) return Math.round(cost[r]! / per[r]!);
    return this.spearCapacity(u);
  }

  /**
   * Spear Carrier: look for own spear units nearby that are out of spears
   * and go hand them some. Returns true if it started a resupply.
   */
  private carrierScan(u: Unit, dt: number, resume: Point | null): boolean {
    if (u.spears <= 0) return false;
    u.scanTimer -= dt;
    if (u.scanTimer > 0) return false;
    u.scanTimer = 0.5;
    let best: Unit | null = null;
    let bestD = 14;
    for (const t of this.units) {
      if (!t.alive || t.owner !== u.owner || !t.def.maxSpears || t.spears >= t.def.maxSpears) continue;
      // someone else is already on it
      if (this.units.some((c) => c !== u && c.order.type === 'resupply' && c.order.target === t)) continue;
      const d = Math.hypot(t.x - u.x, t.z - u.z);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    if (!best) return false;
    this.setOrder(u, { type: 'resupply', target: best, resume });
    return true;
  }

  private endResupply(u: Unit, resume: Point | null) {
    if (resume) this.setOrder(u, { type: 'move', x: resume.x, z: resume.z, attackMove: false });
    else this.setOrder(u, { type: 'idle' });
  }

  /** Fights on its own: a warrior that still has its weapon. */
  private isMilitary(u: Unit) {
    return !!u.def.warrior && (!u.def.maxSpears || u.spears > 0);
  }

  /** Switch spear units between throwing and stabbing. */
  setStance(units: Unit[], stance: 'throw' | 'melee') {
    for (const u of units) if (u.def.melee) u.stance = stance;
  }

  private updateUnit(u: Unit, dt: number) {
    u.attackTimer -= dt;
    u.action = 'none';
    u.moving = false;
    const o = u.order;
    switch (o.type) {
      case 'idle': {
        if (this.spearCapacity(u) > 0 && u.spears < (u.def.maxSpears ?? 1)) {
          // out of spears: walk to the Weapon Hut for more, if we can pay.
          // Throwers wait instead if a Spear Carrier with spears is close.
          u.restockTimer -= dt;
          if (u.restockTimer <= 0) {
            u.restockTimer = 3;
            const carrierNear = !!u.def.maxSpears && this.units.some((c) => c.alive && c.owner === u.owner && c.def.spearBag && c.spears > 0 && Math.hypot(c.x - u.x, c.z - u.z) < 15);
            // a carrier only walks back once it can fill at least half its bag
            const minBuy = u.def.spearBag ? Math.ceil(u.def.spearBag / 2) : 1;
            if (!carrierNear && this.restockCount(u) >= Math.min(minBuy, this.spearCapacity(u) - u.spears)) this.orderArm([u], u.def.id);
          }
        }
        if (u.def.spearBag) this.carrierScan(u, dt, null);
        if (this.isMilitary(u)) {
          u.scanTimer -= dt;
          if (u.scanTimer <= 0) {
            u.scanTimer = 0.4;
            const e = this.findEnemy(u, u.def.sightRange);
            if (e) {
              this.setOrder(u, { type: 'attack', target: e });
              u.autoTarget = true;
              u.guardPos = { x: u.x, z: u.z };
            }
          }
        }
        // drift back onto a free cell if pushed into a blocked one
        break;
      }
      case 'move': {
        if (u.def.spearBag && this.carrierScan(u, dt, { x: o.x, z: o.z })) break;
        if (o.attackMove) {
          u.scanTimer -= dt;
          if (u.scanTimer <= 0) {
            u.scanTimer = 0.4;
            const e = this.findEnemy(u, u.def.sightRange);
            if (e) {
              const resume = { x: o.x, z: o.z };
              this.setOrder(u, { type: 'attack', target: e });
              u.resumeMove = resume;
              return;
            }
          }
        }
        if (Math.hypot(o.x - u.x, o.z - u.z) < 0.35) {
          this.setOrder(u, { type: 'idle' });
          break;
        }
        if (this.moveTowards(u, o, dt, 0.35)) this.setOrder(u, { type: 'idle' });
        break;
      }
      case 'attack': {
        const t = o.target;
        if (!t.alive) {
          this.finishAttack(u);
          break;
        }
        // the target climbed into a tower: attack the tower instead
        if (t instanceof Unit && t.order.type === 'garrison' && t.order.inside) {
          o.target = t.order.building;
          break;
        }
        // out of spears: stop hunting on our own, go get a new one
        if (u.def.maxSpears && u.spears <= 0 && (u.autoTarget || u.resumeMove)) {
          this.setOrder(u, { type: 'idle' });
          break;
        }
        const dist = t.edgeDistance(u) - u.radius;
        const w = this.weapon(u);
        const range = w.range;
        if (u.autoTarget && u.guardPos && Math.hypot(u.x - u.guardPos.x, u.z - u.guardPos.z) > u.def.sightRange * 2) {
          // chased too far, go back
          const g = u.guardPos;
          this.setOrder(u, { type: 'move', x: g.x, z: g.z, attackMove: false });
          break;
        }
        if (dist <= range) {
          u.path = [];
          u.facing = Math.atan2(t.x - u.x, t.z - u.z);
          u.action = 'attack';
          u.attackStyle = w.style;
          u.cooldownNow = w.cooldown;
          if (u.attackTimer <= 0) {
            u.attackTimer = w.cooldown;
            this.attack(u, t);
          }
        } else {
          // re-path if target has moved away from the old goal
          if (u.pathGoal && Math.hypot(u.pathGoal.x - t.x, u.pathGoal.z - t.z) > 2) u.path = [];
          if (this.moveTowards(u, t, dt, 0)) u.path = [];
          // ranged units: look for a closer enemy while walking
          if (u.autoTarget || u.resumeMove) {
            u.scanTimer -= dt;
            if (u.scanTimer <= 0) {
              u.scanTimer = 0.6;
              const e = this.findEnemy(u, Math.max(range, 3));
              if (e && e !== t && e.kind === 'unit') o.target = e;
            }
          }
        }
        break;
      }
      case 'gather': {
        let node = o.node;
        if (node.depleted) {
          const next = this.nearestNode(node.type, u, 18, node);
          if (!next) {
            if (u.carryAmount > 0) this.setOrder(u, { type: 'return', resumeType: node.type, resumeAt: { x: node.x, z: node.z } });
            else this.setOrder(u, { type: 'idle' });
            break;
          }
          o.node = node = next;
          u.path = [];
        }
        const cap = u.def.carryCapacity ?? 10;
        if (u.carryAmount > 0 && u.carryType !== node.type) {
          // switching resource type drops what you carry
          u.carryAmount = 0;
          u.carryType = null;
        }
        if (u.carryAmount >= cap) {
          this.setOrder(u, { type: 'return', resume: node, resumeType: node.type, resumeAt: { x: node.x, z: node.z } });
          break;
        }
        if (this.inGatherReach(u, node)) {
          u.path = [];
          o.approach = null;
          o.misses = 0;
          u.facing = Math.atan2(node.x - u.x, node.z - u.z);
          u.action = 'work';
          u.workTimer += dt;
          const gt = this.gatherTime(u, node.type);
          while (u.workTimer >= gt && u.carryAmount < cap && !node.depleted) {
            u.workTimer -= gt;
            this.takeFromNode(node, 1);
            u.carryType = node.type;
            u.carryAmount += 1;
          }
        } else {
          this.approachNode(u, o, dt);
        }
        break;
      }
      case 'return': {
        const drop = this.nearestDropOff(u.owner, u);
        if (!drop || u.carryAmount <= 0) {
          this.resumeGather(u, o);
          break;
        }
        if (drop.edgeDistance(u) - u.radius <= 0.7) {
          if (u.carryType) this.addResource(u.owner, u.carryType, u.carryAmount);
          u.carryAmount = 0;
          u.carryType = null;
          this.resumeGather(u, o);
        } else {
          this.moveTowards(u, drop, dt, 0);
        }
        break;
      }
      case 'garrison': {
        const b = o.building;
        if (o.inside) {
          u.path = [];
          break;
        }
        if (!b.alive || !b.complete || (b.garrison && b.garrison !== u && b.garrison.alive)) {
          this.setOrder(u, { type: 'idle' });
          break;
        }
        if (b.edgeDistance(u) - u.radius > 0.8) {
          this.moveTowards(u, b, dt, 0);
          break;
        }
        // climb in
        o.inside = true;
        b.garrison = u;
        u.path = [];
        u.x = b.x;
        u.z = b.z;
        u.root.setEnabled(false);
        u.selected = false;
        this.selection = this.selection.filter((s) => s !== u);
        break;
      }
      case 'resupply': {
        const t = o.target;
        const need = (t.def.maxSpears ?? 0) - t.spears;
        if (!t.alive || u.spears <= 0 || need <= 0) {
          this.endResupply(u, o.resume);
          break;
        }
        const reach = t.order.type === 'garrison' && t.order.inside ? t.order.building.edgeDistance(u) - u.radius : Math.hypot(t.x - u.x, t.z - u.z) - 1.4;
        if (reach > 0.7) {
          if (u.pathGoal && Math.hypot(u.pathGoal.x - t.x, u.pathGoal.z - t.z) > 1.5) u.path = [];
          this.moveTowards(u, t, dt, 0);
          break;
        }
        const n = Math.min(need, u.spears);
        u.spears -= n;
        t.spears += n;
        // a thrower walking to the hut for a spear can stop now
        if (t.order.type === 'arm' && t.order.into === t.def.id) this.setOrder(t, { type: 'idle' });
        this.endResupply(u, o.resume);
        break;
      }
      case 'arm': {
        const b = o.building;
        const def = u.owner.faction.units[o.into];
        if (!b.alive || !b.complete || !def) {
          this.setOrder(u, { type: 'idle' });
          break;
        }
        const restock = o.into === u.def.id;
        const cost = restock ? this.restockCost(u) : def.cost;
        if (b.edgeDistance(u) - u.radius > 0.7) {
          this.moveTowards(u, b, dt, 0);
          break;
        }
        u.path = [];
        u.facing = Math.atan2(b.x - u.x, b.z - u.z);
        if (!o.paid) {
          if (!this.canAfford(u.owner, cost)) {
            if (u.owner === this.human) this.message(`Not enough ${this.missing(u.owner, cost)} for ${restock ? 'new spears' : `a ${def.name}`}`);
            u.restockTimer = 15; // don't walk straight back
            this.setOrder(u, { type: 'idle' });
            break;
          }
          this.pay(u.owner, cost);
          o.paid = true;
          o.cost = cost;
        }
        u.action = 'work';
        u.workTimer += dt;
        if (restock && u.workTimer >= 1.5) {
          o.paid = false;
          u.spears = Math.min(this.spearCapacity(u), u.spears + this.countFromCost(u, o.cost));
          this.setOrder(u, { type: 'idle' });
          this.sendToRally(u, b);
          break;
        }
        if (!restock && u.workTimer >= (def.armTime ?? 3)) {
          o.paid = false; // spent
          this.convertUnit(u, def);
          this.setOrder(u, { type: 'idle' });
          if (u.owner === this.human) this.message(`${def.name} ready`);
          this.sendToRally(u, b);
        }
        break;
      }
      case 'build': {
        const b = o.building;
        if (!b.alive || b.complete) {
          this.afterBuild(u, b);
          break;
        }
        if (b.edgeDistance(u) - u.radius <= 0.7) {
          u.path = [];
          u.facing = Math.atan2(b.x - u.x, b.z - u.z);
          u.action = 'work';
          const step = dt / b.def.buildTime;
          b.progress = Math.min(1, b.progress + step);
          b.hp = Math.min(b.maxHp, b.hp + b.def.hp * 0.9 * step);
          if (b.complete) this.onBuildingComplete(b);
        } else {
          this.moveTowards(u, b, dt, 0);
        }
        break;
      }
    }
  }

  /**
   * Close enough to work a resource. Big resources (boulders, bushes) block a
   * ring of grid cells, so units can only stand on the free cells around them;
   * the reach has to cover the centre of those cells.
   */
  private inGatherReach(u: Unit, node: ResourceNode) {
    return node.edgeDistance(u) - u.radius <= GATHER_REACH;
  }

  /** Walk to a free spot next to the node; switch to another node if this one can't be reached. */
  private approachNode(u: Unit, o: Extract<Order, { type: 'gather' }>, dt: number) {
    const node = o.node;
    if (!o.approach) o.approach = this.gatherSpot(node, u);
    if (!o.approach) {
      this.retargetGather(u, o);
      return;
    }
    if (this.moveTowards(u, o.approach, dt, 0) && !this.inGatherReach(u, node)) {
      // path ended (or failed) short of the node: try another spot, then another node
      o.misses = (o.misses ?? 0) + 1;
      o.approach = null;
      u.path = [];
      u.pathGoal = null;
      if (o.misses >= 3) this.retargetGather(u, o);
    }
  }

  private retargetGather(u: Unit, o: Extract<Order, { type: 'gather' }>) {
    const tried = o.node;
    const next = this.nearestNode(tried.type, u, 20, tried, (n) => n !== tried && !!this.gatherSpot(n, u));
    if (next) {
      this.setOrder(u, { type: 'gather', node: next });
    } else if (u.carryAmount > 0) {
      this.setOrder(u, { type: 'return', resumeType: tried.type, resumeAt: { x: tried.x, z: tried.z } });
    } else {
      this.setOrder(u, { type: 'idle' });
    }
  }

  /** Centre of the free grid cell next to `node` that is closest to `from`, or null if the node is walled in. */
  gatherSpot(node: ResourceNode, from: Point): Point | null {
    const r = Math.max(0.5, node.data.blockRadius ?? 0.5);
    const maxD = r + GATHER_REACH + 0.45 - 0.2; // stay a bit inside the reach
    const span = Math.ceil(maxD) + 1;
    const [ncx, ncz] = this.grid.cellOf(node.x, node.z);
    const c = this.map.cellSize;
    let best: Point | null = null;
    let bestD = Infinity;
    for (let dz = -span; dz <= span; dz++)
      for (let dx = -span; dx <= span; dx++) {
        const cx = ncx + dx;
        const cz = ncz + dz;
        if (!this.grid.isFree(cx, cz)) continue;
        const px = (cx + 0.5) * c;
        const pz = (cz + 0.5) * c;
        if (Math.hypot(px - node.x, pz - node.z) > maxD) continue;
        const d = Math.hypot(px - from.x, pz - from.z);
        if (d < bestD) {
          bestD = d;
          best = { x: px, z: pz };
        }
      }
    return best;
  }

  private finishAttack(u: Unit) {
    const resume = u.resumeMove;
    const guard = u.autoTarget ? u.guardPos : null;
    if (resume) {
      this.setOrder(u, { type: 'move', x: resume.x, z: resume.z, attackMove: true });
      return;
    }
    // look for another enemy nearby before going idle
    const e = this.findEnemy(u, u.def.sightRange);
    if (e && this.isMilitary(u)) {
      this.setOrder(u, { type: 'attack', target: e });
      u.autoTarget = true;
      u.guardPos = guard ?? { x: u.x, z: u.z };
      return;
    }
    this.setOrder(u, { type: 'idle' });
  }

  private resumeGather(u: Unit, o: Extract<Order, { type: 'return' }>) {
    if (o.resume && !o.resume.depleted) {
      this.setOrder(u, { type: 'gather', node: o.resume });
      return;
    }
    if (o.resumeType) {
      const n = this.nearestNode(o.resumeType, u, 25, o.resumeAt);
      if (n) {
        this.setOrder(u, { type: 'gather', node: n });
        return;
      }
    }
    this.setOrder(u, { type: 'idle' });
  }

  private afterBuild(u: Unit, b: Building) {
    // help with another unfinished building nearby, otherwise go gather
    const other = this.buildings.find((x) => x.alive && !x.complete && x.owner === u.owner && x.edgeDistance(u) < 15);
    if (other) {
      this.setOrder(u, { type: 'build', building: other });
      return;
    }
    if (b.alive && b.def.dropOff) {
      this.setOrder(u, { type: 'idle' });
      return;
    }
    this.setOrder(u, { type: 'idle' });
  }

  private onBuildingComplete(b: Building) {
    if (b.owner === this.human) this.message(`${b.def.name} finished`);
  }

  private takeFromNode(node: ResourceNode, n: number) {
    const got = Math.min(n, node.amount);
    node.amount -= got;
    this.map.takeResource(node.data.id, got);
    if (node.amount <= 0) {
      this.view.removeResource(node.data.id);
      if (node.data.type !== 'animal') this.grid.unblock(node.cx, node.cz);
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) this.grid.refreshCell(node.cx + dx, node.cz + dz);
      this.nodes.delete(node.data.id);
    }
  }

  private attack(u: Unit, t: Entity) {
    const w = this.weapon(u);
    const dmg = w.damage;
    if (w.projectile) {
      if (u.def.maxSpears) u.spears--; // the spear is gone once thrown
      // a thrown spear: a long, thick arrow, a bit slower
      const mesh = this.meshes.spear();
      const y = this.map.heightAt(u.x, u.z) + 1.5;
      mesh.position.set(u.x, y, u.z);
      this.projectiles.push({ mesh, x: u.x, y, z: u.z, target: t, damage: dmg, speed: 16, attacker: u });
    } else {
      this.damage(t, dmg, u);
    }
  }

  damage(t: Entity, amount: number, attacker: Entity) {
    if (!t.alive) return;
    const dmg = Math.max(1, amount - t.armor);
    t.hp -= dmg;
    t.lastDamagedAt = this.time;
    if (t.owner === this.human && this.time - this.lastAttackWarning > 20) {
      this.lastAttackWarning = this.time;
      this.message(t.kind === 'building' ? `Your ${(t as Building).def.name} is under attack!` : 'Your tribe is under attack!');
    }
    if (t instanceof Unit && attacker.alive) {
      // fight back if not busy with a direct order
      const busyWorking = t.order.type === 'gather' || t.order.type === 'return';
      if (this.isMilitary(t) && (t.order.type === 'idle' || busyWorking || (t.order.type === 'move' && t.order.attackMove))) {
        const resume = t.order.type === 'move' ? { x: t.order.x, z: t.order.z } : null;
        this.setOrder(t, { type: 'attack', target: attacker });
        t.resumeMove = resume;
        t.autoTarget = !resume;
        t.guardPos = { x: t.x, z: t.z };
      }
    }
    this.onAttacked?.(t, attacker);
    if (t.hp <= 0) this.kill(t);
  }

  kill(e: Entity) {
    if (!e.alive) return;
    if (e instanceof Unit) {
      this.refundArming(e);
      if (e.order.type === 'garrison' && e.order.building.garrison === e) e.order.building.garrison = null;
    }
    if (e instanceof Building && e.garrison) {
      // whoever is inside jumps out
      this.setOrder(e.garrison, { type: 'idle' });
    }
    e.alive = false;
    e.hp = 0;
    if (e instanceof Building) {
      this.grid.unblock(e.cx, e.cz, e.def.size, e.def.size);
      if (e.owner === this.human) this.message(`Your ${e.def.name} was destroyed`);
      for (const item of e.queue) if (item.kind === 'upgrade') {/* lost */}
      e.ring.dispose();
    }
    e.hpBar.root.dispose();
    e.root.dispose();
    this.selection = this.selection.filter((s) => s !== e);
  }

  private updateBuilding(b: Building, dt: number) {
    if (!b.complete) return;
    if (b.def.tower) this.updateTower(b, dt);
    if (b.def.trickle) {
      b.trickleTimer += dt;
      if (b.trickleTimer >= b.def.trickle.interval) {
        b.trickleTimer -= b.def.trickle.interval;
        this.addResource(b.owner, b.def.trickle.type, b.def.trickle.amount);
      }
    }
    const item = b.queue[0];
    if (!item) return;
    if (item.kind === 'unit') {
      const def = b.owner.faction.units[item.id];
      if (item.remaining <= 0 || this.popUsed(b.owner) + def.pop > this.popCap(b.owner)) {
        if (item.remaining <= 0 && this.popUsed(b.owner) + def.pop <= this.popCap(b.owner)) {
          /* falls through to spawn below */
        } else {
          item.remaining = Math.max(0, item.remaining - dt);
          return; // waits for housing
        }
      }
    }
    item.remaining -= dt;
    if (item.remaining > 0) return;
    b.queue.shift();
    if (item.kind === 'unit') {
      const def = b.owner.faction.units[item.id];
      const u = this.spawnNear(b, def);
      this.sendToRally(u, b);
    } else {
      b.owner.upgrades.add(item.id);
      if (b.owner === this.human) this.message(`${b.owner.faction.upgrades[item.id].name} researched!`);
    }
  }

  /** True when the first queued unit is waiting for more population room. */
  isHousingBlocked(b: Building) {
    const item = b.queue[0];
    if (!item || item.kind !== 'unit') return false;
    const def = b.owner.faction.units[item.id];
    return item.remaining <= 0 && this.popUsed(b.owner) + def.pop > this.popCap(b.owner);
  }

  private spawnNear(b: Building, def: UnitDef): Unit {
    const toward = b.rally ?? { x: this.map.size / 2, z: this.map.size / 2 };
    const dx = toward.x - b.x;
    const dz = toward.z - b.z;
    const len = Math.hypot(dx, dz) || 1;
    const off = b.def.size / 2 + 1;
    const p = { x: b.x + (dx / len) * off, z: b.z + (dz / len) * off };
    const [cx, cz] = this.grid.cellOf(p.x, p.z);
    const free = this.grid.nearestFree(cx, cz, p);
    return this.spawnUnit(b.owner, def, free ? this.grid.cellCenter(free[0], free[1]) : p);
  }

  private sendToRally(u: Unit, b: Building) {
    if (!b.rally) return;
    if (b.rallyNode && !b.rallyNode.depleted && u.def.canGather) {
      this.orderGather([u], b.rallyNode);
      return;
    }
    this.orderMove([u], b.rally);
  }

  private updateProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const t = p.target;
      const ty = this.map.heightAt(t.x, t.z) + (t.kind === 'unit' ? 1.0 : 1.5);
      const dx = t.x - p.x;
      const dy = ty - p.y;
      const dz = t.z - p.z;
      const d = Math.hypot(dx, dy, dz);
      const step = p.speed * dt;
      const reach = t.kind === 'building' ? t.radius * 0.8 : 0.3;
      if (!t.alive) {
        p.mesh.dispose();
        this.projectiles.splice(i, 1);
        continue;
      }
      if (d <= step + reach) {
        this.damage(t, p.damage, p.attacker);
        p.mesh.dispose();
        this.projectiles.splice(i, 1);
        continue;
      }
      p.x += (dx / d) * step;
      p.y += (dy / d) * step;
      p.z += (dz / d) * step;
      // small arc for style
      p.mesh.position.set(p.x, p.y + Math.min(1, d * 0.08), p.z);
      p.mesh.lookAt(new Vector3(t.x, ty, t.z));
    }
  }

  // ---------------------------------------------------------------- movement
  /**
   * Walk towards a point or entity. Returns true once the end of the path is reached.
   * Callers check their own "close enough" condition before calling.
   */
  private moveTowards(u: Unit, goal: Point, dt: number, _reach: number): boolean {
    if (u.path.length === 0 || !u.pathGoal || Math.hypot(u.pathGoal.x - goal.x, u.pathGoal.z - goal.z) > 1) {
      u.repathTimer -= dt;
      if (u.path.length === 0 && u.pathGoal && Math.hypot(u.pathGoal.x - goal.x, u.pathGoal.z - goal.z) <= 1 && u.repathTimer > 0) {
        return true; // reached end of a path recently; avoid re-pathing every frame
      }
      u.path = this.grid.findPath(u, goal);
      u.pathGoal = { x: goal.x, z: goal.z };
      u.repathTimer = 0.5;
      u.stuckTimer = 0;
      if (u.path.length === 0) return true;
    }
    const wp = u.path[0];
    const dx = wp.x - u.x;
    const dz = wp.z - u.z;
    const d = Math.hypot(dx, dz);
    const step = u.def.speed * dt;
    u.moving = true;
    u.facing = Math.atan2(dx, dz);
    if (d <= step) {
      this.tryMove(u, wp.x, wp.z);
      u.path.shift();
      if (u.path.length === 0) return true;
    } else {
      this.tryMove(u, u.x + (dx / d) * step, u.z + (dz / d) * step);
    }
    // stuck detection: re-path if we barely moved for a while
    u.stuckTimer += dt;
    if (u.stuckTimer > 1.2) {
      const moved = Math.hypot(u.x - u.lastPos.x, u.z - u.lastPos.z);
      if (moved < u.def.speed * 0.25) {
        u.path = this.grid.findPath(u, goal);
        if (u.path.length === 0) return true;
      }
      u.stuckTimer = 0;
      u.lastPos = { x: u.x, z: u.z };
    }
    return false;
  }

  private tryMove(u: Unit, nx: number, nz: number) {
    if (this.grid.isFreeAt(nx, nz)) {
      u.x = nx;
      u.z = nz;
    } else if (this.grid.isFreeAt(nx, u.z)) {
      u.x = nx;
    } else if (this.grid.isFreeAt(u.x, nz)) {
      u.z = nz;
    } else if (!this.grid.isFreeAt(u.x, u.z)) {
      // already inside something: allow the move to get out
      u.x = nx;
      u.z = nz;
    }
  }

  /** Push overlapping units apart so they don't stack on top of each other. */
  private separate(dt: number) {
    const us = this.units;
    const minD = 0.85;
    for (let i = 0; i < us.length; i++) {
      const a = us[i];
      if (!a.alive || isInside(a)) continue;
      for (let j = i + 1; j < us.length; j++) {
        const b = us[j];
        if (!b.alive || isInside(b)) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        if (Math.abs(dx) > minD || Math.abs(dz) > minD) continue;
        const d = Math.hypot(dx, dz);
        if (d >= minD) continue;
        const push = Math.min((minD - d) * 0.5, 4 * dt);
        const nx = d > 0.001 ? dx / d : Math.random() - 0.5;
        const nz = d > 0.001 ? dz / d : Math.random() - 0.5;
        // working units (gathering/building/attacking) hold their ground more
        const wa = a.action !== 'none' ? 0.2 : 1;
        const wb = b.action !== 'none' ? 0.2 : 1;
        this.tryMove(a, a.x - nx * push * wa, a.z - nz * push * wa);
        this.tryMove(b, b.x + nx * push * wb, b.z + nz * push * wb);
      }
    }
  }

  // ---------------------------------------------------------------- visuals
  private syncUnitVisual(u: Unit, dt: number) {
    u.animTime += dt;
    const y = this.map.heightAt(u.x, u.z);
    u.root.position.set(u.x, y, u.z);
    // smooth turning
    let diff = u.facing - u.root.rotation.y;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    u.root.rotation.y += diff * Math.min(1, dt * 12);
    animateUnit(u, dt);
    u.ring.isVisible = u.selected;
    const showBar = u.selected || u.hp < u.maxHp;
    u.hpBar.root.setEnabled(showBar);
    if (showBar) u.hpBar.set(u.hp / u.maxHp);
  }

  private updateBuildingVisual(b: Building) {
    b.root.scaling.y = b.complete ? 1 : 0.15 + 0.85 * b.progress;
    // tower: show the lookout on the deck and the stone pile
    const look = b.root.metadata as { guard?: TransformNode; pile?: TransformNode } | null;
    look?.guard?.setEnabled(!!b.garrison && b.complete);
    look?.pile?.setEnabled(b.stones > 0 && b.complete);
    b.ring.isVisible = b.selected;
    const showBar = b.selected || b.hp < b.maxHp;
    b.hpBar.root.setEnabled(showBar);
    if (showBar) b.hpBar.set(b.hp / b.maxHp);
  }

  private cleanup() {
    for (let i = this.units.length - 1; i >= 0; i--) if (!this.units[i].alive) this.units.splice(i, 1);
    for (let i = this.buildings.length - 1; i >= 0; i--) if (!this.buildings[i].alive) this.buildings.splice(i, 1);
  }

  private checkVictory() {
    for (const p of this.players) {
      if (p.defeated) continue;
      // out when the tribe has no buildings and nobody left who could build one
      const hasBuilding = this.buildings.some((b) => b.owner === p && b.alive);
      const canRebuild = this.units.some((u) => u.owner === p && u.alive && u.def.canBuild);
      if (!hasBuilding && !canRebuild) {
        p.defeated = true;
        // remaining units of a defeated player give up
        for (const u of this.units) if (u.owner === p) this.kill(u);
      }
    }
    if (this.human.defeated || this.players.every((p) => p === this.human || p.defeated)) {
      this.over = true;
      for (const fn of this.listeners.gameOver) fn(!this.human.defeated);
    }
  }

  dispose() {
    this.scene.dispose();
  }

  /** Pick what's under a screen position. */
  pick(sx: number, sy: number): { point: Point | null; entity: Entity | null; node: ResourceNode | null } {
    const hit = this.scene.pick(sx, sy, (m) => m.isPickable && m.isEnabled() && (!!m.metadata?.entity || m === this.view.ground));
    let entity: Entity | null = null;
    let point: Point | null = null;
    if (hit?.hit && hit.pickedMesh) {
      const e = hit.pickedMesh.metadata?.entity as Entity | undefined;
      if (e && e.alive) entity = e;
    }
    const ground = this.scene.pick(sx, sy, (m) => m === this.view.ground);
    if (ground?.hit && ground.pickedPoint) point = { x: ground.pickedPoint.x, z: ground.pickedPoint.z };
    // resources are instanced and not pickable, so find the nearest one to the ground point
    let node: ResourceNode | null = null;
    if (point && !entity) {
      let bestD = 1.3;
      const [cx, cz] = this.grid.cellOf(point.x, point.z);
      for (let dz = -2; dz <= 2; dz++)
        for (let dx = -2; dx <= 2; dx++) {
          for (const n of this.nodesAt(cx + dx, cz + dz)) {
            const d = Math.hypot(n.x - point.x, n.z - point.z);
            if (d < bestD) {
              bestD = d;
              node = n;
            }
          }
        }
      // clicked on a unit's feet area without hitting the mesh: snap to nearby unit
      if (!node) {
        let best = 0.8;
        for (const u of this.units) {
          const d = Math.hypot(u.x - point.x, u.z - point.z);
          if (d < best) {
            best = d;
            entity = u;
          }
        }
      }
    }
    return { point, entity, node };
  }

  private nodeIndex: Map<number, ResourceNode[]> | null = null;
  private nodesAt(cx: number, cz: number): ResourceNode[] {
    if (!this.nodeIndex) {
      this.nodeIndex = new Map();
      for (const n of this.nodes.values()) {
        const k = n.cz * this.grid.size + n.cx;
        const list = this.nodeIndex.get(k) ?? [];
        list.push(n);
        this.nodeIndex.set(k, list);
      }
    }
    return (this.nodeIndex.get(cz * this.grid.size + cx) ?? []).filter((n) => !n.depleted);
  }
}

/** Grid offsets for a group of n units, centred on (0, 0). */
function formation(n: number): Point[] {
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const gap = 1.3;
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    out.push({ x: (c - (cols - 1) / 2) * gap, z: (r - (rows - 1) / 2) * gap });
  }
  return out;
}

/** A unit sitting inside a tower: hidden, can't be targeted or pushed. */
function isInside(u: Unit) {
  return u.order.type === 'garrison' && u.order.inside;
}
