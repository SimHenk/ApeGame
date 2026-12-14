import type { Building, Entity, Player, Unit } from './entities';
import type { Game } from './Game';
import type { Point } from './Grid';
import type { ResourceType } from '../data/types';

/**
 * A simple computer opponent: grows its economy, builds a war lodge,
 * trains an army and attacks in growing waves. Defends its base when hit.
 */
export class AIController {
  private timer = 0;
  private nextAttackAt = 300;
  private waveSize = 5;
  private lastThreat: { pos: Point; time: number } | null = null;
  private soldierToggle = 0;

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
    const workers = units.filter((u) => u.def.canGather);
    const army = units.filter((u) => !u.def.canGather);
    const hall = buildings.find((b) => b.def.id === f.mainBuilding) ?? buildings[0];
    if (!hall) return;
    const count = (id: string) => buildings.filter((b) => b.def.id === id).length;
    const queued = (id: string) => buildings.reduce((n, b) => n + b.queue.filter((q) => q.id === id).length, 0);
    const popFree = g.popCap(p) - g.popUsed(p);

    // --- housing
    const unfinishedHut = buildings.some((b) => b.def.id === 'hut' && !b.complete);
    if (popFree <= 2 && !unfinishedHut && g.popCap(p) < 200) this.build('hut', hall, workers, 1);

    // --- workers
    const targetWorkers = g.time < 300 ? 14 : 18;
    for (const b of buildings) {
      if (!b.complete || !b.def.trains?.includes(f.worker)) continue;
      if (b.queue.length === 0 && workers.length + queued(f.worker) < targetWorkers) g.enqueue(b, 'unit', f.worker);
    }

    // --- build order
    if (workers.length >= 6 && count('farm') < Math.min(3, Math.floor(workers.length / 4))) this.build('farm', hall, workers, 1);
    if (workers.length >= 7 && count('warLodge') < 1) this.build('warLodge', hall, workers, 2);
    if (g.time > 480 && count('warLodge') < 2 && workers.length >= 12) this.build('warLodge', hall, workers, 2);

    // --- send idle workers to gather what we need most
    const assigned: Record<ResourceType, number> = { wood: 0, stone: 0, food: 0 };
    for (const w of workers) {
      const o = w.order;
      if (o.type === 'gather') assigned[o.node.type]++;
      else if (o.type === 'return' && o.resumeType) assigned[o.resumeType]++;
    }
    const want: Record<ResourceType, number> = { wood: 0.45, stone: 0.2, food: 0.35 };
    if (count('farm') >= 2) {
      want.food = 0.25;
      want.wood = 0.5;
      want.stone = 0.25;
    }
    for (const w of workers) {
      if (w.order.type !== 'idle') continue;
      const total = Math.max(1, workers.length);
      const types = (['wood', 'food', 'stone'] as ResourceType[]).sort((a, b) => assigned[a] / total - want[a] - (assigned[b] / total - want[b]));
      for (const t of types) {
        const node = g.nearestNode(t, w, 60, hall);
        if (node) {
          g.orderGather([w], node);
          assigned[t]++;
          break;
        }
      }
    }

    // --- research
    const lodges = buildings.filter((b) => b.def.id === 'warLodge' && b.complete);
    if (lodges.length && !p.upgrades.has('flintTips') && queued('flintTips') === 0 && army.length >= 4 && p.resources.stone >= 160) {
      g.enqueue(lodges[0], 'upgrade', 'flintTips');
    }

    // --- army
    for (const l of lodges) {
      if (l.queue.length >= 2 || popFree <= 0) continue;
      const pick = this.soldierToggle++ % 3 === 2 ? 'archer' : 'spearman';
      if (g.canAfford(p, f.units[pick].cost)) g.enqueue(l, 'unit', pick);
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
