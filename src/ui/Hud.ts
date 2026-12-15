import type { Cost, ResourceType } from '../data/types';
import { COST_KEYS, RESOURCE_TYPES } from '../data/types';
import { Building, Unit } from '../game/entities';
import type { Controls } from '../game/Controls';
import type { Game } from '../game/Game';

interface Command {
  label: string;
  hotkey: string;
  cost?: Cost;
  tip: string;
  enabled: boolean;
  run: () => void;
}

const ICON: Record<ResourceType | 'spears', string> = { wood: '🪵', stone: '🪨', food: '🍖', iron: '⛓️', spears: '🗡️' };

/** The on-screen panels: resources, minimap, selection info and command buttons. */
export class Hud {
  private root: HTMLElement;
  private resEls = {} as Record<ResourceType | 'spears' | 'pop' | 'time', HTMLElement>;
  private infoEl: HTMLElement;
  private cmdEl: HTMLElement;
  private toastEl: HTMLElement;
  private tipEl: HTMLElement;
  private minimap: HTMLCanvasElement;
  private terrain: HTMLCanvasElement;
  private commands: Command[] = [];
  private cmdSignature = '';
  private groupsEl: HTMLElement;
  private groupSig = '';
  private refreshTimer = 0;
  private minimapTimer = 0;

  constructor(
    private game: Game,
    private controls: Controls,
    container: HTMLElement,
  ) {
    this.root = container;
    this.root.innerHTML = `
      <div class="topbar">
        ${RESOURCE_TYPES.map((r) => `<div class="res" title="${r}"><span>${ICON[r]}</span><b data-res="${r}">0</b></div>`).join('')}
        <div class="res" title="Spear stock: made at the Armory. Used to train Spear Throwers, refill spears and load towers."><span>${ICON.spears}</span><b data-res="spears">0</b></div>
        <div class="res" title="Population (build Huts for more)"><span>👥</span><b data-res="pop">0</b></div>
        <div class="spacer"></div>
        <div class="res time"><b data-res="time">0:00</b></div>
        <button class="help-btn" title="Controls">?</button>
      </div>
      <div class="groups"></div>
      <div class="bottombar">
        <div class="minimap-wrap"><canvas class="minimap" width="200" height="200"></canvas></div>
        <div class="info"></div>
        <div class="commands"></div>
      </div>
      <div class="toasts"></div>
      <div class="tooltip"></div>
      <div class="help hidden">
        <h3>Controls</h3>
        <ul>
          <li><b>Left click / drag</b> select units</li>
          <li><b>Double click</b> select all of that unit type on screen</li>
          <li><b>Right click</b> move, gather, build, attack, or set a rally point</li>
          <li><b>A</b> then left click: attack-move</li>
          <li><b>S</b> stop &nbsp; <b>Esc</b> cancel</li>
          <li><b>Q W E R</b> use the buttons in the command panel</li>
          <li><b>F</b> with Spear Throwers selected: switch between throwing (one-shot, spear is lost) and melee (keeps the spear)</li>
          <li><b>Armory</b> makes spears for your 🗡️ stock. <b>Barracks</b> trains Spear Throwers (1 spear each), Clubbers and Spear Carriers</li>
          <li><b>Drag a box</b> around units to select them all</li>
          <li><b>Ctrl + 1–9</b> make a group, <b>Shift + 1–9</b> add to it, <b>1–9</b> select it (twice: jump there). Or use the group bar above the minimap</li>
          <li><b>Arrow keys</b>, screen edge or <b>middle mouse drag</b>: move the camera. <b>Wheel</b>: zoom</li>
          <li><b>Space</b> jump to selection or your base</li>
        </ul>
        <p>Goal: destroy every building of the rival tribe.</p>
        <button class="close-help">Got it</button>
      </div>
    `;
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-res]')) this.resEls[el.dataset.res as ResourceType] = el;
    this.infoEl = this.root.querySelector('.info')!;
    this.cmdEl = this.root.querySelector('.commands')!;
    this.toastEl = this.root.querySelector('.toasts')!;
    this.tipEl = this.root.querySelector('.tooltip')!;
    this.minimap = this.root.querySelector('.minimap')!;
    this.groupsEl = this.root.querySelector('.groups')!;
    this.setupGroupBar();
    this.infoEl.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLElement>('.qitem');
      const b = this.game.selection[0];
      if (!btn || !(b instanceof Building) || b.owner !== this.game.human) return;
      this.game.cancelQueue(b, Number(btn.dataset.i));
      this.refresh(true);
    });
    const help = this.root.querySelector('.help')!;
    this.root.querySelector('.help-btn')!.addEventListener('click', () => help.classList.toggle('hidden'));
    this.root.querySelector('.close-help')!.addEventListener('click', () => help.classList.add('hidden'));

    this.terrain = this.renderTerrain();
    this.setupMinimapInput();

    game.on('message', (t) => this.toast(t));
    controls.onHotkey = (k) => this.hotkey(k);
    controls.onSelectionChange = () => this.refresh(true);
    controls.onModeChange = () => this.refresh(true);
    controls.onGroupsChange = () => this.renderGroups();
    this.refresh(true);
  }

  showHelp() {
    this.root.querySelector('.help')!.classList.remove('hidden');
  }

  update(dt: number) {
    const p = this.game.human;
    const store = this.game.storageCap(p);
    for (const r of RESOURCE_TYPES) {
      const have = Math.floor(p.resources[r]);
      setHtml(this.resEls[r], `${have}<small>/${store}</small>`);
      this.resEls[r].classList.toggle('full', p.resources[r] >= store);
      this.resEls[r].parentElement!.title = `${r}: ${have} of ${store} storage. Build a Storehouse for more room.`;
    }
    this.resEls.spears.textContent = String(p.spears);
    const used = this.game.popUsed(p);
    const cap = this.game.popCap(p);
    this.resEls.pop.textContent = `${used}/${cap}`;
    this.resEls.pop.classList.toggle('warn', used >= cap);
    // food per minute: what the Farms make minus what the tribe eats
    const eat = Math.round(this.game.foodUpkeepPerMinute(p));
    const grow = Math.round(this.game.foodIncomePerMinute(p));
    const net = grow - eat;
    const food = Math.floor(p.resources.food);
    const foodBox = this.resEls.food.parentElement!;
    foodBox.title =
      `Food: ${food} of ${store} storage.\n` +
      `Farms make +${grow} per minute, your tribe eats −${eat} per minute: ${net >= 0 ? '+' : '−'}${Math.abs(net)} per minute.\n` +
      `Gathering berries and hunting comes on top. With no food, everyone starves and gets hurt.`;
    const rate = eat || grow ? ` <span class="rate ${net < 0 ? 'neg' : 'pos'}">(${net < 0 ? '−' : '+'}${Math.abs(net)}/min)</span>` : '';
    setHtml(this.resEls.food, `${food}<small>/${store}</small>${rate}`);
    this.resEls.food.classList.toggle('warn', net < 0 && p.resources.food < -net);
    const t = Math.floor(this.game.time);
    this.resEls.time.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    this.refreshTimer -= dt;
    if (this.refreshTimer <= 0) {
      this.refreshTimer = 0.15;
      this.refresh(false);
    }
    this.minimapTimer -= dt;
    if (this.minimapTimer <= 0) {
      this.minimapTimer = 0.1;
      this.drawMinimap();
    }
  }

  // ------------------------------------------------------------- control groups
  private setupGroupBar() {
    const slotOf = (ev: Event) => (ev.target as HTMLElement).closest<HTMLElement>('.gslot');
    this.groupsEl.addEventListener('click', (ev) => {
      const el = slotOf(ev);
      if (!el) return;
      const n = Number(el.dataset.n);
      if (el.classList.contains('new')) this.controls.saveGroup(n, false);
      else this.controls.selectGroup(n, (ev as MouseEvent).shiftKey);
    });
    this.groupsEl.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const el = slotOf(ev);
      if (el) this.controls.saveGroup(Number(el.dataset.n), (ev as MouseEvent).shiftKey);
    });
  }

  private renderGroups() {
    const groups = this.controls.groupList();
    const hasSel = this.game.selection.some((e) => e.alive && e.owner === this.game.human);
    const used = new Set(groups.map((g) => g.n));
    const free = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].find((n) => !used.has(n));
    const slots = groups.map(({ n, members }) => {
      const counts = new Map<string, number>();
      for (const e of members) {
        const name = e instanceof Unit || e instanceof Building ? e.def.name : '?';
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      const top = [...counts].sort((a, b) => b[1] - a[1])[0][0];
      const active = members.length > 0 && members.every((e) => e.selected);
      return { n, count: members.length, label: counts.size > 1 ? 'Mixed' : top, active };
    });
    const sig = JSON.stringify([slots, hasSel && free]);
    if (sig === this.groupSig) return;
    this.groupSig = sig;
    this.groupsEl.innerHTML =
      slots
        .map(
          (g) => `<button class="gslot${g.active ? ' active' : ''}" data-n="${g.n}"
            title="Group ${g.n}: click to select (twice to jump there), right-click to replace with the current selection">
            <span class="gn">${g.n}</span><b>${g.count}</b><span class="gl">${g.label}</span></button>`,
        )
        .join('') +
      (hasSel && free !== undefined
        ? `<button class="gslot new" data-n="${free}" title="Make group ${free} from the selected units (or press Ctrl+${free})">
            <span class="gn">${free}</span><b>+</b><span class="gl">New group</span></button>`
        : '');
  }

  toast(text: string) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = text;
    this.toastEl.appendChild(el);
    while (this.toastEl.children.length > 4) this.toastEl.firstChild!.remove();
    setTimeout(() => el.classList.add('fade'), 2600);
    setTimeout(() => el.remove(), 3200);
  }

  // ------------------------------------------------------------- commands
  private hotkey(k: string): boolean {
    const c = this.commands.find((c) => c.hotkey === k);
    if (!c) return false;
    if (c.enabled) c.run();
    else if (c.cost) this.toast(`Not enough ${this.game.missing(this.game.human, c.cost)}`);
    return true;
  }

  private buildCommands(): Command[] {
    const g = this.game;
    const p = g.human;
    const f = p.faction;
    const sel = g.selection;
    const out: Command[] = [];
    const units = sel.filter((e): e is Unit => e instanceof Unit && e.owner === p);
    if (units.length) {
      if (units.some((u) => u.def.canBuild)) {
        for (const id of f.buildMenu) {
          const def = f.buildings[id];
          out.push({
            label: def.name,
            hotkey: def.hotkey,
            cost: def.cost,
            tip: def.description,
            enabled: g.canAfford(p, def.cost),
            run: () => this.controls.startPlacing(id),
          });
        }
      }
      // spear units and carriers: fetch spears from the stock at the Armory
      const refill = units.filter((u) => g.spearCapacity(u) > 0 && u.spears < g.spearCapacity(u));
      if (refill.length && g.spearStores(p).length) {
        out.push({
          label: 'Get spears',
          hotkey: 'D',
          tip: 'Walk to the Armory and take spears from your stock.',
          enabled: p.spears > 0,
          run: () => {
            g.orderRestock(refill);
            this.refresh(true);
          },
        });
      }
      // spear units: switch between throwing and stabbing
      const spearUnits = units.filter((u) => u.def.melee);
      if (spearUnits.length) {
        const allMelee = spearUnits.every((u) => u.stance === 'melee');
        out.push({
          label: allMelee ? 'Throw stance' : 'Melee stance',
          hotkey: 'F',
          tip: allMelee
            ? 'Throw the spear: one throw kills almost anything, but the spear is gone after.'
            : 'Keep the spear and stab: weaker (3 hits to kill), but the spear is never lost.',
          enabled: true,
          run: () => {
            g.setStance(spearUnits, allMelee ? 'throw' : 'melee');
            this.refresh(true);
          },
        });
      }
      out.push({ label: 'Attack-move', hotkey: 'A', tip: 'Walk to a spot and fight anything on the way.', enabled: true, run: () => this.controls.setAttackMove(true) });
      out.push({ label: 'Stop', hotkey: 'S', tip: 'Stop what they are doing.', enabled: true, run: () => this.controls.stopSelected() });
      return out;
    }
    const b = sel[0];
    if (b instanceof Building && b.owner === p && b.complete) {
      for (const id of b.def.trains ?? []) {
        const def = f.units[id];
        out.push({
          label: def.name,
          hotkey: def.hotkey,
          cost: def.cost,
          tip: `${def.description} HP ${def.hp}, damage ${def.damage}${def.projectile ? ', ranged' : ''}.`,
          enabled: g.canAfford(p, def.cost) && b.queue.length < 5 && !(def.unique && g.hasUnique(p, id)),
          run: () => {
            const err = g.enqueue(b, 'unit', id);
            if (err) this.toast(err);
            this.refresh(true);
          },
        });
      }
      const make = b.def.makesSpears;
      if (make) {
        out.push({
          label: `Make ${make.count} spears`,
          hotkey: make.hotkey,
          cost: make.cost,
          tip: `Adds ${make.count} spears to your stock (${make.time}s). You have ${p.spears}.`,
          enabled: g.canAfford(p, make.cost) && b.queue.length < 5,
          run: () => {
            const err = g.enqueue(b, 'spears', 'spears');
            if (err) this.toast(err);
            this.refresh(true);
          },
        });
      }
      if (b.def.tower) {
        const t = b.def.tower;
        out.push({
          label: 'Load stones',
          hotkey: 'Q',
          cost: { stone: t.stoneLoad },
          tip: `Load ${t.stoneLoad} stones (max ${t.maxStones}). The tower throws them by itself: ${t.stoneDamage} damage, range ${t.stoneRange}.`,
          enabled: b.stones < t.maxStones && g.canAfford(p, { stone: t.stoneLoad }),
          run: () => {
            const err = g.loadTower(b, 'stones');
            if (err) this.toast(err);
            this.refresh(true);
          },
        });
        out.push({
          label: 'Load spears',
          hotkey: 'W',
          cost: { spears: Math.min(t.spearLoad, t.maxSpears - b.spears) },
          tip: `Load up to ${t.spearLoad} spears from your stock (max ${t.maxSpears}). A Spear Thrower inside throws them from up high: one-shot kills, range +${t.spearRangeBonus}. Right click the tower with a Spear Thrower to put it inside.`,
          enabled: b.spears < t.maxSpears && p.spears > 0,
          run: () => {
            const err = g.loadTower(b, 'spears');
            if (err) this.toast(err);
            this.refresh(true);
          },
        });
        if (b.garrison) {
          const inside = b.garrison;
          out.push({
            label: 'Climb out',
            hotkey: 'E',
            tip: `Let the ${inside.def.name} out of the tower.`,
            enabled: true,
            run: () => {
              g.orderStop([inside]);
              this.refresh(true);
            },
          });
        }
      }
      for (const id of b.def.researches ?? []) {
        const def = f.upgrades[id];
        if (p.upgrades.has(id)) continue;
        const busy = g.buildings.some((x) => x.owner === p && x.queue.some((q) => q.id === id));
        out.push({
          label: def.name,
          hotkey: def.hotkey,
          cost: def.cost,
          tip: def.description,
          enabled: !busy && g.canAfford(p, def.cost) && (!def.requires || p.upgrades.has(def.requires)),
          run: () => {
            const err = g.enqueue(b, 'upgrade', id);
            if (err) this.toast(err);
            this.refresh(true);
          },
        });
      }
    }
    return out;
  }

  private renderCommands() {
    this.cmdEl.innerHTML = '';
    for (const c of this.commands) {
      const btn = document.createElement('button');
      btn.className = 'cmd';
      btn.disabled = !c.enabled;
      btn.innerHTML = `<span class="hk">${c.hotkey}</span><span class="lbl">${c.label}</span>${c.cost ? `<span class="cost">${costText(c.cost)}</span>` : ''}`;
      btn.addEventListener('click', () => c.run());
      btn.addEventListener('pointerenter', () => {
        this.tipEl.innerHTML = `<b>${c.label}</b><br>${c.tip}${c.cost ? `<br><span class="cost">${costText(c.cost)}</span>` : ''}`;
        this.tipEl.style.display = 'block';
        const r = btn.getBoundingClientRect();
        this.tipEl.style.left = `${Math.min(window.innerWidth - 260, r.left)}px`;
        this.tipEl.style.bottom = `${window.innerHeight - r.top + 8}px`;
      });
      btn.addEventListener('pointerleave', () => (this.tipEl.style.display = 'none'));
      this.cmdEl.appendChild(btn);
    }
  }

  // ------------------------------------------------------------- info panel
  private refresh(force: boolean) {
    this.renderGroups();
    const cmds = this.buildCommands();
    const sig = cmds.map((c) => `${c.label}:${c.enabled}`).join('|') + this.controls.attackMoveMode + this.controls.isPlacing;
    this.commands = cmds;
    if (force || sig !== this.cmdSignature) {
      this.cmdSignature = sig;
      this.tipEl.style.display = 'none';
      this.renderCommands();
    }
    this.renderInfo();
  }

  private renderInfo() {
    const g = this.game;
    const sel = g.selection.filter((e) => e.alive);
    if (sel.length === 0) {
      this.info = `<div class="hint">${this.controls.isPlacing ? 'Left click to place, right click to cancel. Hold Shift to place more.' : 'Select a unit or building. Drag to select many.'}</div>`;
      return;
    }
    if (this.controls.isPlacing) {
      this.info = `<div class="hint">Left click to place, right click to cancel. Hold Shift to place more.</div>`;
      return;
    }
    if (this.controls.attackMoveMode) {
      this.info = `<div class="hint">Left click where to attack-move. Right click to cancel.</div>`;
      return;
    }
    if (sel.length > 1) {
      const counts = new Map<string, number>();
      for (const e of sel) if (e instanceof Unit) counts.set(e.def.name, (counts.get(e.def.name) ?? 0) + 1);
      this.info = `<div class="title">${sel.length} selected</div>
        <div class="group">${[...counts].map(([n, c]) => `<span class="chip">${c} × ${n}</span>`).join('')}</div>`;
      return;
    }
    const e = sel[0];
    const own = e.owner === g.human;
    const hp = `<div class="hp"><div style="width:${(100 * e.hp) / e.maxHp}%"></div><span>${Math.ceil(e.hp)} / ${e.maxHp}</span></div>`;
    if (e instanceof Unit) {
      const w = g.weapon(e);
      const doing = describeOrder(e);
      const weaponText = e.def.maxSpears
        ? ` &nbsp; 🗡️ ${e.spears}/${e.def.maxSpears} spear${e.def.maxSpears > 1 ? 's' : ''} · ${w.style === 'throw' ? 'throwing' : w.style === 'stab' ? 'melee' : 'no spear!'}`
        : e.def.spearBag
          ? ` &nbsp; 🎒 ${e.spears}/${e.def.spearBag} spears`
          : '';
      this.info = `<div class="title" style="color:${e.owner.color}">${e.def.name}${own ? '' : ' (enemy)'}</div>${hp}
        <div class="stats">⚔️ ${w.damage} &nbsp; 🛡️ ${e.def.armor} &nbsp; 🎯 ${w.range > 2 ? w.range : 'melee'}${weaponText}</div>
        <div class="desc">${own ? doing : e.def.description}</div>
        ${e.carryAmount > 0 && e.carryType ? `<div class="desc">Carrying ${e.carryAmount} ${ICON[e.carryType]}</div>` : ''}`;
      return;
    }
    const b = e as Building;
    let extra = '';
    if (!b.complete) extra = `<div class="desc">Under construction: ${Math.floor(b.progress * 100)}%. Right click it with gatherers to help.</div>`;
    else if (own && b.queue.length) {
      const first = b.queue[0];
      const f = b.owner.faction;
      const name = (q: typeof first) => (q.kind === 'spears' ? `${b.def.makesSpears?.count ?? ''} spears` : q.kind === 'unit' ? f.units[q.id].name : f.upgrades[q.id].name);
      const blocked = g.isHousingBlocked(b);
      extra = `<div class="queue">
        ${b.queue
          .map(
            (q, i) => `<button class="qitem" data-i="${i}" title="Click to cancel">${name(q)}${
              i === 0 ? `<div class="bar"><div style="width:${100 * (1 - q.remaining / q.total)}%"></div></div>` : ''
            }</button>`,
          )
          .join('')}
        </div>${blocked ? '<div class="desc warn">Not enough room. Build more Huts!</div>' : ''}`;
    } else if (own && b.def.spearStore) {
      const coming = g.unitsOf(g.human).filter((u) => u.order.type === 'restock' && u.order.building === b).length;
      extra = `<div class="desc">${b.def.description}</div><div class="desc">🗡️ ${g.human.spears} spears in stock${coming ? ` · ${coming} coming to pick some up` : ''}</div>`;
    } else if (own && b.def.tower) {
      const t = b.def.tower;
      const gar = b.garrison && b.garrison.alive ? b.garrison : null;
      extra = `<div class="desc">${gar ? `Inside: ${gar.def.name}${gar.def.maxSpears ? ` (${gar.spears} spear in hand)` : ''}` : 'Nobody inside. Right click it with a Spear Thrower.'}</div>
        <div class="desc">🗡️ Spears ${b.spears}/${t.maxSpears} &nbsp; 🪨 Stones ${b.stones}/${t.maxStones}</div>`;
    } else if (own && b.def.trickle) extra = `<div class="desc">Producing ${b.def.trickle.amount} ${ICON[b.def.trickle.type]} every ${b.def.trickle.interval}s</div>`;
    else extra = `<div class="desc">${b.def.description}</div>`;
    this.info = `<div class="title" style="color:${b.owner.color}">${b.def.name}${own ? '' : ' (enemy)'}</div>${hp}${extra}`;
  }

  private lastInfo = '';
  private set info(html: string) {
    if (html === this.lastInfo) return;
    this.lastInfo = html;
    this.infoEl.innerHTML = html;
  }

  // ------------------------------------------------------------- minimap
  private renderTerrain(): HTMLCanvasElement {
    const map = this.game.map;
    const n = 160;
    const c = document.createElement('canvas');
    c.width = n;
    c.height = n;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(n, n);
    for (let py = 0; py < n; py++) {
      for (let px = 0; px < n; px++) {
        const x = ((px + 0.5) / n) * map.size;
        const z = map.size - ((py + 0.5) / n) * map.size;
        const h = map.heightAt(x, z);
        const walk = map.isWalkable(x, z);
        let rgb: [number, number, number];
        if (h < -0.05) rgb = [60, 120, 170];
        else if (h > 9) rgb = [225, 228, 232];
        else if (h > 4.5 || !walk) rgb = [140, 132, 124];
        else rgb = [70 + h * 8, 125 + h * 5, 55];
        const i = (py * n + px) * 4;
        img.data[i] = rgb[0];
        img.data[i + 1] = rgb[1];
        img.data[i + 2] = rgb[2];
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  private drawMinimap() {
    const ctx = this.minimap.getContext('2d')!;
    const W = this.minimap.width;
    const s = W / this.game.map.size;
    const tx = (x: number) => x * s;
    const tz = (z: number) => W - z * s;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.terrain, 0, 0, W, W);
    ctx.fillStyle = '#1f5a1c';
    for (const n of this.game.nodes.values()) {
      if (n.depleted) continue;
      ctx.fillStyle = n.type === 'wood' ? '#1d4d1a' : n.type === 'stone' ? '#c9c9c9' : '#e0556b';
      ctx.fillRect(tx(n.x) - 0.75, tz(n.z) - 0.75, 1.5, 1.5);
    }
    for (const b of this.game.buildings) {
      if (!b.alive) continue;
      ctx.fillStyle = b.owner.color;
      const sz = b.def.size * s;
      ctx.fillRect(tx(b.x) - sz / 2, tz(b.z) - sz / 2, sz, sz);
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1;
      ctx.strokeRect(tx(b.x) - sz / 2, tz(b.z) - sz / 2, sz, sz);
    }
    for (const u of this.game.units) {
      if (!u.alive) continue;
      ctx.fillStyle = u.selected ? '#ffffff' : u.owner.color;
      ctx.fillRect(tx(u.x) - 1.5, tz(u.z) - 1.5, 3, 3);
    }
    const corners = this.controls.viewCorners();
    if (corners.length === 4) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      corners.forEach((p, i) => (i ? ctx.lineTo(tx(p.x), tz(p.z)) : ctx.moveTo(tx(p.x), tz(p.z))));
      ctx.closePath();
      ctx.stroke();
    }
  }

  private setupMinimapInput() {
    const toWorld = (e: PointerEvent) => {
      const r = this.minimap.getBoundingClientRect();
      const size = this.game.map.size;
      return { x: ((e.clientX - r.left) / r.width) * size, z: size - ((e.clientY - r.top) / r.height) * size };
    };
    let dragging = false;
    this.minimap.addEventListener('contextmenu', (e) => e.preventDefault());
    this.minimap.addEventListener('pointerdown', (e) => {
      const p = toWorld(e);
      if (e.button === 0) {
        dragging = true;
        this.controls.centerOn(p);
      } else if (e.button === 2) {
        const units = this.controls.selectedUnits();
        if (units.length) this.game.orderMove(units, p);
      }
    });
    window.addEventListener('pointermove', (e) => {
      if (dragging) this.controls.centerOn(toWorld(e));
    });
    window.addEventListener('pointerup', () => (dragging = false));
  }
}

/** Set an element's HTML only when it changed, so the top bar isn't rebuilt every frame. */
function setHtml(el: HTMLElement, html: string) {
  if (el.dataset.html === html) return;
  el.dataset.html = html;
  el.innerHTML = html;
}

function costText(c: Cost) {
  return COST_KEYS.filter((k) => c[k])
    .map((k) => `${ICON[k]}${c[k]}`)
    .join(' ');
}

function describeOrder(u: Unit): string {
  const o = u.order;
  switch (o.type) {
    case 'idle':
      return 'Idle';
    case 'move':
      return o.attackMove ? 'Attack-moving' : 'Moving';
    case 'attack':
      return 'Fighting';
    case 'gather':
      return `Gathering ${o.node.type}`;
    case 'return':
      return 'Bringing goods home';
    case 'build':
      return `Building ${o.building.def.name}`;
    case 'restock':
      return o.taken ? `Picking up spears at the ${o.building.def.name}` : `Walking to the ${o.building.def.name} for spears`;
    case 'resupply':
      return 'Bringing spears to a Spear Thrower';
    case 'garrison':
      return o.inside ? `Inside the ${o.building.def.name}` : `Climbing into the ${o.building.def.name}`;
  }
}
