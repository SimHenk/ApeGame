import type { Building, Entity, Player, Unit } from './entities';
import type { Game } from './Game';
import type { Point } from './Grid';
import type { Cost, ResourceType } from '../data/types';

/**
 * A simple computer opponent: grows its economy, builds a Weapon Hut,
 * arms gatherers into warriors and attacks in growing waves. Defends its base when hit.
 */
export class AIController {
  private timer = 0;
  private nextAttackAt = 300;
  private waveSize = 5;
  private lastThreat: { pos: Point; time: number } | null = null;

  constructor(
    private game: Game,
    private player: Player,
  ) {
    const prev = game.onAttacked;
    game.onAttacked = (victim, attacker) => {
      prev?.(victim, attacker);
      if (victim.owner === this.player) this.lastThreat = { pos: { x: attacker.x, z: attacker.z }, time: game.time };
    };
  }

  update(dt: number) {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.7;
    if (this.player.defeated || this.game.over) return;
    this.think();
  }

  private think() {
    const g = this.game;
    const p = this.player;
    const f = p.faction;
    const units = g.unitsOf(p);
    const buildings = g.buildingsOf(p);
    const carriers = units.filter((u) => u.def.spearBag);
    const workers = units.filter((u) => !u.def.warrior && !u.def.spearBag);
    const warriors = units.filter((u) => u.def.warrior);
    // spear throwers without a spear (or sitting in a tower) stay out of attacks
    const army = warriors.filter((u) => (!u.def.maxSpears || u.spears > 0) && u.order.type !== 'garrison');
    // --- first thing: build (or rebuild) the Campfire Hall
    const mainHall = buildings.find((b) => b.def.id === f.mainBuilding);
    if (!mainHall) {
      const def = f.buildings[f.mainBuilding];
      const builders = workers.filter((w) => w.def.canBuild);
      if (builders.length && g.canAfford(p, def.cost)) {
        // at our spawn spot if we never had a base, else where the old base was
        const near = buildings[0] ?? g.spawnSpot(p);
        const spot = g.findBuildSpot(def, near, 30, buildings.length ? Math.ceil(def.size / 2 + 4) : 0);
        if (spot) g.placeBuilding(p, f.mainBuilding, spot[0], spot[1], builders);
      }
      if (!buildings.length) return;
    } else if (!mainHall.complete) {
      // everyone helps until the hall stands: there is nowhere to bring resources yet
      for (const w of workers) if (w.def.canBuild && w.order.type !== 'build') g.orderBuild([w], mainHall);
      return;
    }
    const hall = mainHall ?? buildings[0];
    if (!hall) return;
    const count = (id: string) => buildings.filter((b) => b.def.id === id).length;
    const queued = (id: string) => buildings.reduce((n, b) => n + b.queue.filter((q) => q.id === id).length, 0);
    const popFree = g.popCap(p) - g.popUsed(p);
    // after 9 minutes, save up for a Leader: extras only spend what's above its cost
    const leaderDef = Object.values(f.units).find((d) => d.unique && d.warrior);
    const reserve: Cost = leaderDef && g.time > 540 && !g.hasUnique(p, leaderDef.id) ? leaderDef.cost : {};
    const canSpend = (c: Cost) => g.canAfford(p, addCost(c, reserve));

    // --- housing
    const unfinishedHut = buildings.some((b) => b.def.id === 'hut' && !b.complete);
    if (popFree <= 2 && !unfinishedHut && g.popCap(p) < 200) this.build('hut', hall, workers, 1);

    // --- workers: everyone starts as a gatherer, warriors are made from them,
    // so keep training gatherers past what the economy needs
    const targetWorkers = g.time < 300 ? 14 : 18;
    const targetArmy = g.time < 300 ? 4 : g.time < 600 ? 10 : 20;
    for (const b of buildings) {
      if (!b.complete || !b.def.trains?.includes(f.worker)) continue;
      if (b.queue.length === 0 && workers.length + warriors.length + queued(f.worker) < targetWorkers + targetArmy) g.enqueue(b, 'unit', f.worker);
    }

    // --- build order
    if (workers.length >= 6 && count('farm') < Math.min(3, Math.floor(workers.length / 4))) this.build('farm', hall, workers, 1);
    if (workers.length >= 7 && count('warLodge') < 1) this.build('warLodge', hall, workers, 2);

    // --- storage: build a Storehouse when something is close to full
    const cap = g.storageCap(p);
    if (f.buildings.storehouse && count('storehouse') < 3 && (['wood', 'stone', 'food', 'iron'] as ResourceType[]).some((r) => p.resources[r] > cap - 80)) this.build('storehouse', hall, workers, 1);

    // --- tool maker and its gathering upgrades, once the economy is going
    if (f.buildings.toolMaker && workers.length >= 10 && g.time > 240 && count('toolMaker') < 1) this.build('toolMaker', hall, workers, 1);
    const toolMaker = buildings.find((b) => b.def.id === 'toolMaker' && b.complete);
    if (toolMaker && toolMaker.queue.length === 0) {
      for (const id of toolMaker.def.researches ?? []) {
        const up = f.upgrades[id];
        if (p.upgrades.has(id) || (up.requires && !p.upgrades.has(up.requires))) continue;
        // keep some wood for spears and huts
        if (p.resources.wood - (up.cost.wood ?? 0) < 80 || !canSpend(up.cost)) continue;
        g.enqueue(toolMaker, 'upgrade', id);
        break;
      }
    }

    // --- a Leader once the tribe is big enough
    if (leaderDef && g.time > 540 && !g.hasUnique(p, leaderDef.id) && g.canAfford(p, leaderDef.cost) && popFree >= leaderDef.pop) {
      const home = buildings.find((b) => b.complete && b.def.trains?.includes(leaderDef.id) && b.queue.length === 0);
      if (home) g.enqueue(home, 'unit', leaderDef.id);
    }

    // --- towers: one once we have an army going, a second later; keep them loaded
    if (f.buildings.tower && count('warLodge') > 0 && g.time > 360 && count('tower') < (g.time > 720 ? 2 : 1) && p.resources.stone >= 80) this.build('tower', hall, workers, 1);
    for (const t of buildings.filter((b) => b.def.tower && b.complete)) {
      const td = t.def.tower!;
      if (t.stones < td.stoneLoad && p.resources.stone >= td.stoneLoad + 40) g.loadTower(t, 'stones');
      if (t.spears < 2 && canSpend(g.towerSpearCost(t)) && p.resources.wood > 150) g.loadTower(t, 'spears');
      if (!t.garrison || !t.garrison.alive) {
        const guard = units.find((u) => u.def.maxSpears && u.order.type === 'idle' && Math.hypot(u.x - t.x, u.z - t.z) < 40);
        if (guard) g.orderGarrison(guard, t);
      }
    }

    // --- send idle workers to gather what we need most
    const assigned: Record<ResourceType, number> = { wood: 0, stone: 0, food: 0, iron: 0 };
    for (const w of workers) {
      const o = w.order;
      if (o.type === 'gather') assigned[o.node.type]++;
      else if (o.type === 'return' && o.resumeType) assigned[o.resumeType]++;
    }
    const want: Record<ResourceType, number> = { wood: 0.42, stone: 0.18, food: 0.4, iron: 0 };
    if (count('farm') >= 2) {
      want.food = 0.3;
      want.wood = 0.45;
      want.stone = 0.25;
    }
    // iron for better weapons once there is a Weapon Hut
    if (count('warLodge') > 0 && workers.length >= 10 && p.resources.iron < 150) {
      want.iron = 0.12;
      want.wood -= 0.06;
      want.stone -= 0.06;
    }
    // don't pile up stone we can't spend
    if (p.resources.stone > 300) {
      want.wood += want.stone - 0.08;
      want.stone = 0.08;
    }
    // everyone eats: if food is running low, put more hands on it
    const eatPerMin = g.foodUpkeepPerMinute(p);
    if (p.resources.food < eatPerMin) {
      want.food += 0.2;
      want.wood -= 0.2;
    }
    for (const w of workers) {
      if (w.order.type !== 'idle') continue;
      const total = Math.max(1, workers.length);
      const types = (['food', 'wood', 'stone', 'iron'] as ResourceType[]).filter((t) => want[t] > 0).sort((a, b) => assigned[a] / total - want[a] - (assigned[b] / total - want[b]));
      for (const t of types) {
        const node = g.nearestNode(t, w, t === 'iron' ? 260 : 60, hall);
        if (node) {
          g.orderGather([w], node);
          assigned[t]++;
          break;
        }
      }
    }

    // rebalance: move one gatherer per think from a resource we have plenty of
    // to one we're short on (food counts as short when it won't last a minute)
    const short = (['food', 'wood', 'stone'] as ResourceType[]).find((t) => (t === 'food' ? p.resources.food < eatPerMin : p.resources[t] < 100));
    const rich = (['food', 'wood', 'stone', 'iron'] as ResourceType[]).filter((t) => t !== short && p.resources[t] > 180 && assigned[t] > 0);
    if (short && rich.length) {
      const w = workers.find((u) => u.order.type === 'gather' && rich.includes(u.order.node.type) && u.carryAmount === 0);
      const node = w && g.nearestNode(short, w, 60, hall);
      if (w && node) g.orderGather([w], node);
    }

    // --- research
    const lodges = buildings.filter((b) => b.def.id === 'warLodge' && b.complete);
    if (lodges.length && !p.upgrades.has('flintTips') && queued('flintTips') === 0 && army.length >= 4 && p.resources.stone >= 160) {
      g.enqueue(lodges[0], 'upgrade', 'flintTips');
    }
    if (lodges.length && f.upgrades.ironTips && !p.upgrades.has('ironTips') && queued('ironTips') === 0 && army.length >= 6 && canSpend(f.upgrades.ironTips.cost)) {
      g.enqueue(lodges[lodges.length - 1], 'upgrade', 'ironTips');
    }
    // every third spear warrior keeps the spear and fights in melee, the rest throw
    for (const u of warriors) if (u.def.melee) u.stance = u.id % 3 === 0 ? 'melee' : 'throw';

    // --- army: arm spare gatherers at the Weapon Hut, a couple at a time
    const warriorDefs = Object.values(f.units).filter((d) => d.armedFrom === f.worker && d.warrior);
    const carrierDef = Object.values(f.units).find((d) => d.armedFrom === f.worker && d.spearBag);
    if (lodges.length && warriorDefs.length) {
      // one Spear Carrier for every 4 warriors, at most 3
      const wantCarriers = carrierDef ? Math.min(3, Math.floor(warriors.length / 4)) : 0;
      const carriersComing = workers.filter((u) => u.order.type === 'arm' && u.order.into === carrierDef?.id).length;
      const into = carrierDef && carriers.length + carriersComing < wantCarriers ? carrierDef : warriorDefs[0];
      const arming = workers.filter((u) => u.order.type === 'arm');
      const minWorkers = g.time < 300 ? 8 : 12;
      const underAttack = !!this.lastThreat && g.time - this.lastThreat.time < 10;
      const spare = workers.length - arming.length - (underAttack ? 4 : minWorkers);
      let budget = Math.min(spare, 2 - arming.length, into === carrierDef ? 1 : targetArmy - warriors.length);
      // pay later on arrival, so only send as many as we can afford right now
      while (budget > 0 && canSpend(scaleCost(into.cost, arming.length + 1))) {
        const pick = workers
          .filter((u) => u.order.type !== 'build' && u.order.type !== 'arm')
          // prefer empty-handed gatherers close to the hut
          .sort((a, b) => lodges[0].edgeDistance(a) + a.carryAmount * 3 - (lodges[0].edgeDistance(b) + b.carryAmount * 3))[0];
        if (!pick) break;
        g.orderArm([pick], into.id);
        arming.push(pick);
        budget--;
      }
    }

    // --- defend
    if (this.lastThreat && g.time - this.lastThreat.time < 6) {
      const threat = this.lastThreat.pos;
      if (Math.hypot(threat.x - hall.x, threat.z - hall.z) < 35) {
        for (const u of army) if (u.order.type !== 'attack') g.orderMove([u], threat, true);
        return;
      }
    }

    // --- attack in waves
    const ready = army.filter((u) => u.order.type === 'idle');
    if (g.time >= this.nextAttackAt && army.length >= this.waveSize) {
      const target = this.pickTarget(hall);
      if (target) {
        g.orderMove(army, target, true);
        // carriers tag along behind and hand out spears on the way
        if (carriers.length) g.orderMove(carriers, target, false);
        this.nextAttackAt = g.time + 100;
        this.waveSize = Math.min(20, this.waveSize + 2);
      }
    } else if (ready.length) {
      // units left idle far from home (e.g. after winning a fight) keep pushing
      const far = ready.filter((u) => Math.hypot(u.x - hall.x, u.z - hall.z) > 40);
      const target = this.pickTarget(hall);
      if (far.length && target) g.orderMove(far, target, true);
      // others gather near the base, facing the enemy
      const home = ready.filter((u) => Math.hypot(u.x - hall.x, u.z - hall.z) <= 40 && Math.hypot(u.x - hall.x, u.z - hall.z) > 18);
      if (home.length) {
        const c = this.game.map.size / 2;
        const dx = c - hall.x;
        const dz = c - hall.z;
        const len = Math.hypot(dx, dz) || 1;
        g.orderMove(home, { x: hall.x + (dx / len) * 12, z: hall.z + (dz / len) * 12 });
      }
    }
  }

  /** Enemy building closest to our hall. */
  private pickTarget(from: Entity): Point | null {
    let best: Building | null = null;
    let bestD = Infinity;
    for (const b of this.game.buildings) {
      if (!b.alive || b.owner === this.player) continue;
      const d = Math.hypot(b.x - from.x, b.z - from.z);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best ? { x: best.x, z: best.z } : null;
  }

  private build(defId: string, hall: Building, workers: Unit[], builders: number) {
    const g = this.game;
    const p = this.player;
    const def = p.faction.buildings[defId];
    if (!g.canAfford(p, def.cost)) return;
    // don't start the same building twice at once
    if (g.buildingsOf(p).some((b) => b.def.id === defId && !b.complete)) return;
    const spot = g.findBuildSpot(def, hall, 26, Math.ceil(hall.def.size / 2 + def.size / 2 + 2));
    if (!spot) return;
    const free = workers
      .filter((w) => w.order.type !== 'build')
      .sort((a, b) => Math.hypot(a.x - hall.x, a.z - hall.z) - Math.hypot(b.x - hall.x, b.z - hall.z))
      .slice(0, builders);
    if (free.length === 0) return;
    g.placeBuilding(p, defId, spot[0], spot[1], free);
  }
}

function scaleCost(c: Cost, n: number): Cost {
  const out: Cost = {};
  for (const k of Object.keys(c) as ResourceType[]) out[k] = (c[k] ?? 0) * n;
  return out;
}

function addCost(a: Cost, b: Cost): Cost {
  const out: Cost = { ...a };
  for (const k of Object.keys(b) as ResourceType[]) out[k] = (out[k] ?? 0) + (b[k] ?? 0);
  return out;
}
