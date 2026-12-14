import { FreeCamera, Mesh, MeshBuilder, Plane, Ray, Matrix, TransformNode, Vector3 } from '@babylonjs/core';
import type { BuildingDef } from '../data/types';
import { Building, Entity, Unit } from './entities';
import type { Game } from './Game';
import type { Point } from './Grid';

/**
 * Camera, mouse and keyboard handling: selection, commands, building placement.
 */
export class Controls {
  readonly camera: FreeCamera;
  target: Point;
  private zoom = 34;
  private pitch = 0.95; // radians from horizontal
  private keys = new Set<string>();
  private mouse = { x: 0, y: 0, inside: false };
  private dragStart: { x: number; y: number } | null = null;
  private middleDrag: { x: number; y: number; tx: number; tz: number } | null = null;
  private boxEl: HTMLDivElement;
  private placing: { def: BuildingDef; ghost: TransformNode; foot: Mesh; cx: number; cz: number; ok: boolean } | null = null;
  attackMoveMode = false;
  private markers: { mesh: Mesh; life: number }[] = [];
  private groups = new Map<number, Entity[]>();
  private lastGroupPress = { n: -1, time: 0 };
  private lastClick = { time: 0, entity: null as Entity | null };
  /** HUD hooks */
  onHotkey: ((key: string) => boolean) | null = null;
  onSelectionChange: (() => void) | null = null;
  onModeChange: (() => void) | null = null;
  onGroupsChange: (() => void) | null = null;

  constructor(
    private game: Game,
    private canvas: HTMLCanvasElement,
  ) {
    const scene = game.scene;
    const base = game.buildingsOf(game.human)[0] ?? game.spawnSpot(game.human);
    this.target = { x: base.x, z: base.z - 6 };
    this.camera = new FreeCamera('cam', new Vector3(0, 40, 0), scene);
    this.camera.fov = 0.8;
    this.camera.minZ = 0.5;
    this.camera.maxZ = 600;
    this.updateCamera();

    this.boxEl = document.createElement('div');
    this.boxEl.className = 'select-box';
    document.body.appendChild(this.boxEl);

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('pointerleave', () => (this.mouse.inside = false));
    canvas.addEventListener('pointerenter', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      this.mouse.inside = true;
    });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.keys.clear());
  }

  dispose() {
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.boxEl.remove();
  }

  // ------------------------------------------------------------- camera
  private updateCamera() {
    const size = this.game.map.size;
    this.target.x = Math.max(0, Math.min(size, this.target.x));
    this.target.z = Math.max(-10, Math.min(size, this.target.z));
    const ty = Math.max(0, this.game.map.heightAt(Math.max(0, this.target.x), Math.max(0, this.target.z)));
    const t = new Vector3(this.target.x, ty, this.target.z);
    this.camera.position.set(t.x, t.y + Math.sin(this.pitch) * this.zoom, t.z - Math.cos(this.pitch) * this.zoom);
    this.camera.setTarget(t);
  }

  centerOn(p: Point) {
    this.target = { x: p.x, z: p.z - 4 };
    this.updateCamera();
  }

  update(dt: number) {
    const speed = this.zoom * 1.3 * dt;
    let dx = 0;
    let dz = 0;
    if (this.keys.has('ArrowLeft')) dx -= 1;
    if (this.keys.has('ArrowRight')) dx += 1;
    if (this.keys.has('ArrowUp')) dz += 1;
    if (this.keys.has('ArrowDown')) dz -= 1;
    const edge = 6;
    if (this.mouse.inside && !this.dragStart && !this.middleDrag && document.hasFocus()) {
      if (this.mouse.x < edge) dx -= 1;
      if (this.mouse.x > window.innerWidth - edge) dx += 1;
      if (this.mouse.y < edge) dz += 1;
      if (this.mouse.y > window.innerHeight - edge) dz -= 1;
    }
    if (dx || dz) {
      this.target.x += dx * speed;
      this.target.z += dz * speed;
    }
    this.updateCamera();

    for (let i = this.markers.length - 1; i >= 0; i--) {
      const m = this.markers[i];
      m.life -= dt;
      m.mesh.scaling.setAll(0.4 + m.life);
      if (m.life <= 0) {
        m.mesh.dispose();
        this.markers.splice(i, 1);
      }
    }
    if (this.placing) this.updateGhost();
  }

  /** Ground point under a screen position, intersecting a flat plane if the terrain misses. */
  groundAt(sx: number, sy: number): Point | null {
    const ray: Ray = this.game.scene.createPickingRay(sx, sy, Matrix.Identity(), this.camera);
    const plane = Plane.FromPositionAndNormal(Vector3.Zero(), Vector3.Up());
    const d = ray.intersectsPlane(plane);
    if (d === null) return null;
    const p = ray.origin.add(ray.direction.scale(d));
    return { x: p.x, z: p.z };
  }

  // ------------------------------------------------------------- selection
  select(list: Entity[], add = false) {
    if (!add) for (const e of this.game.selection) e.selected = false;
    const next = add ? [...this.game.selection] : [];
    for (const e of list) {
      if (!e.alive) continue;
      const idx = next.indexOf(e);
      if (add && idx >= 0 && list.length === 1) {
        next.splice(idx, 1);
        e.selected = false;
      } else if (idx < 0) next.push(e);
    }
    // never mix your units with buildings or enemy things
    const mine = next.filter((e) => e.owner === this.game.human);
    let final = next;
    if (mine.length) {
      const units = mine.filter((e) => e instanceof Unit);
      final = units.length ? units : mine.slice(0, 1);
    } else final = next.slice(0, 1);
    for (const e of next) e.selected = false;
    for (const e of final) e.selected = true;
    this.game.selection = final;
    this.onSelectionChange?.();
  }

  selectedUnits(): Unit[] {
    return this.game.selection.filter((e): e is Unit => e instanceof Unit && e.owner === this.game.human && e.alive);
  }

  // ------------------------------------------------------------- pointer
  private onPointerDown = (e: PointerEvent) => {
    if (this.game.over) return;
    this.mouse.x = e.clientX;
    this.mouse.y = e.clientY;
    if (e.button === 1) {
      this.middleDrag = { x: e.clientX, y: e.clientY, tx: this.target.x, tz: this.target.z };
      e.preventDefault();
      return;
    }
    if (e.button === 2) {
      if (this.placing) return this.cancelPlacing();
      if (this.attackMoveMode) return this.setAttackMove(false);
      this.command(e.clientX, e.clientY);
      return;
    }
    if (e.button === 0) {
      if (this.placing) {
        this.confirmPlacing(e.shiftKey);
        return;
      }
      if (this.attackMoveMode) {
        const pt = this.game.pick(e.clientX, e.clientY);
        const units = this.selectedUnits();
        if (pt.point && units.length) {
          if (pt.entity && pt.entity.owner !== this.game.human) this.game.orderAttack(units, pt.entity);
          else this.game.orderMove(units, pt.point, true);
          this.marker(pt.point, '#ff5544');
        }
        if (!e.shiftKey) this.setAttackMove(false);
        return;
      }
      this.dragStart = { x: e.clientX, y: e.clientY };
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    this.mouse.x = e.clientX;
    this.mouse.y = e.clientY;
    this.mouse.inside = e.target === this.canvas;
    if (this.middleDrag) {
      const k = this.zoom / 500;
      this.target.x = this.middleDrag.tx - (e.clientX - this.middleDrag.x) * k;
      this.target.z = this.middleDrag.tz + (e.clientY - this.middleDrag.y) * k * 1.4;
    }
    if (this.dragStart) {
      const x = Math.min(this.dragStart.x, e.clientX);
      const y = Math.min(this.dragStart.y, e.clientY);
      const w = Math.abs(e.clientX - this.dragStart.x);
      const h = Math.abs(e.clientY - this.dragStart.y);
      if (w + h > 6) {
        Object.assign(this.boxEl.style, { display: 'block', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      }
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.button === 1) this.middleDrag = null;
    if (e.button !== 0 || !this.dragStart) return;
    const s = this.dragStart;
    this.dragStart = null;
    this.boxEl.style.display = 'none';
    const w = Math.abs(e.clientX - s.x);
    const h = Math.abs(e.clientY - s.y);
    if (w + h > 6) {
      this.boxSelect(Math.min(s.x, e.clientX), Math.min(s.y, e.clientY), Math.max(s.x, e.clientX), Math.max(s.y, e.clientY), e.shiftKey);
      return;
    }
    const pick = this.game.pick(e.clientX, e.clientY);
    if (pick.entity) {
      const now = performance.now();
      const dbl = now - this.lastClick.time < 350 && this.lastClick.entity === pick.entity;
      this.lastClick = { time: now, entity: pick.entity };
      if (dbl && pick.entity instanceof Unit && pick.entity.owner === this.game.human) {
        // double-click: all of that type on screen
        const id = pick.entity.def.id;
        this.select(this.unitsOnScreen(0, 0, window.innerWidth, window.innerHeight).filter((u) => u.def.id === id), e.shiftKey);
      } else this.select([pick.entity], e.shiftKey);
    } else if (!e.shiftKey) this.select([]);
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.zoom = Math.max(18, Math.min(90, this.zoom * (1 + Math.sign(e.deltaY) * 0.1)));
  };

  private unitsOnScreen(x0: number, y0: number, x1: number, y1: number): Unit[] {
    const scene = this.game.scene;
    const engine = scene.getEngine();
    const vp = this.camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
    const transform = scene.getTransformMatrix();
    const scaleX = engine.getRenderWidth() / this.canvas.clientWidth;
    const scaleY = engine.getRenderHeight() / this.canvas.clientHeight;
    const out: Unit[] = [];
    for (const u of this.game.units) {
      if (!u.alive || u.owner !== this.game.human || !u.root.isEnabled()) continue;
      const p = Vector3.Project(new Vector3(u.x, this.game.map.heightAt(u.x, u.z) + 0.8, u.z), Matrix.Identity(), transform, vp);
      const sx = p.x / scaleX;
      const sy = p.y / scaleY;
      if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1 && p.z > 0 && p.z < 1) out.push(u);
    }
    return out;
  }

  private boxSelect(x0: number, y0: number, x1: number, y1: number, add: boolean) {
    // everyone in the box, with a little slack so a unit whose body is in the box counts
    const pad = 12;
    this.select(this.unitsOnScreen(x0 - pad, y0 - pad, x1 + pad, y1 + pad), add);
  }

  // ------------------------------------------------------------- control groups
  /** Groups 0–9 that have living members, in key order (1…9, then 0). */
  groupList(): { n: number; members: Entity[] }[] {
    const out: { n: number; members: Entity[] }[] = [];
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]) {
      const members = (this.groups.get(n) ?? []).filter((x) => x.alive);
      if (members.length) out.push({ n, members });
    }
    return out;
  }

  /** Put the current selection in group `n` (or add it to the group with `add`). */
  saveGroup(n: number, add: boolean) {
    const mine = this.game.selection.filter((e) => e.alive && e.owner === this.game.human);
    if (!mine.length) {
      if (!add) {
        this.groups.delete(n);
        this.game.message(`Group ${n} cleared`);
        this.onGroupsChange?.();
      }
      return;
    }
    // a unit lives in one group at a time
    for (const [k, list] of this.groups) if (k !== n) this.groups.set(k, list.filter((e) => !mine.includes(e)));
    const old = add ? (this.groups.get(n) ?? []).filter((e) => e.alive) : [];
    this.groups.set(n, [...old, ...mine.filter((e) => !old.includes(e))]);
    this.game.message(`Group ${n}: ${this.groups.get(n)!.length} selected`);
    this.onGroupsChange?.();
  }

  /** Select group `n`; pressing it twice quickly jumps the camera to it. */
  selectGroup(n: number, add = false) {
    const g = (this.groups.get(n) ?? []).filter((x) => x.alive);
    if (!g.length) return;
    const now = performance.now();
    const twice = this.lastGroupPress.n === n && now - this.lastGroupPress.time < 400;
    this.lastGroupPress = { n, time: now };
    this.select(g, add);
    if (twice) {
      const x = g.reduce((a, e) => a + e.x, 0) / g.length;
      const z = g.reduce((a, e) => a + e.z, 0) / g.length;
      this.centerOn({ x, z });
    }
  }

  // ------------------------------------------------------------- commands
  private command(sx: number, sy: number) {
    const sel = this.game.selection;
    const pick = this.game.pick(sx, sy);
    if (!pick.point) return;
    const units = this.selectedUnits();
    if (units.length) {
      const kind = this.game.smartCommand(units, pick.point, pick.entity, pick.node);
      if (pick.node) this.game.flasher.flashNode(pick.node);
      else if (pick.entity) this.game.flasher.flashEntity(pick.entity);
      this.marker(pick.point, kind === 'attack' ? '#ff5544' : kind === 'gather' || kind === 'build' ? '#ffd24a' : '#7dff7d');
      return;
    }
    const b = sel[0];
    if (b instanceof Building && b.owner === this.game.human && (b.def.trains?.length || b.def.arms?.length)) {
      b.rally = pick.point;
      b.rallyNode = pick.node;
      if (pick.node) this.game.flasher.flashNode(pick.node);
      this.marker(pick.point, '#7dd3ff');
      this.game.message('Rally point set');
    }
  }

  stopSelected() {
    this.game.orderStop(this.selectedUnits());
  }

  setAttackMove(on: boolean) {
    this.attackMoveMode = on && this.selectedUnits().length > 0;
    this.canvas.style.cursor = this.attackMoveMode ? 'crosshair' : 'default';
    this.onModeChange?.();
  }

  private marker(p: Point, color: string) {
    const m = this.game.meshes.marker(color);
    m.position.set(p.x, this.game.map.heightAt(p.x, p.z) + 0.1, p.z);
    this.markers.push({ mesh: m, life: 0.6 });
  }

  // ------------------------------------------------------------- building placement
  startPlacing(defId: string) {
    this.cancelPlacing();
    const def = this.game.human.faction.buildings[defId];
    if (!this.game.canAfford(this.game.human, def.cost)) {
      this.game.message(`Not enough ${this.game.missing(this.game.human, def.cost)}`);
      return;
    }
    const ghost = this.game.meshes.building(def.look, def.size, this.game.human.color);
    for (const m of ghost.getChildMeshes()) {
      m.isPickable = false;
      m.visibility = 0.55;
    }
    const foot = MeshBuilder.CreateGround('foot', { width: def.size, height: def.size }, this.game.scene);
    foot.isPickable = false;
    this.placing = { def, ghost, foot, cx: 0, cz: 0, ok: false };
    this.updateGhost();
    this.onModeChange?.();
  }

  get isPlacing() {
    return !!this.placing;
  }

  cancelPlacing() {
    if (!this.placing) return;
    this.placing.ghost.dispose();
    this.placing.foot.dispose();
    this.placing = null;
    this.onModeChange?.();
  }

  private updateGhost() {
    const pl = this.placing!;
    const pt = this.groundAt(this.mouse.x, this.mouse.y);
    if (!pt) return;
    pl.cx = Math.round(pt.x - pl.def.size / 2);
    pl.cz = Math.round(pt.z - pl.def.size / 2);
    pl.ok = this.game.canPlace(pl.def, pl.cx, pl.cz);
    const cx = pl.cx + pl.def.size / 2;
    const cz = pl.cz + pl.def.size / 2;
    const y = this.game.map.heightAt(cx, cz);
    pl.ghost.position.set(cx, y, cz);
    pl.foot.position.set(cx, y + 0.15, cz);
    pl.foot.material = this.game.meshes.mat(pl.ok ? '#4cd964' : '#ff3b30', true);
    pl.foot.visibility = 0.45;
  }

  private confirmPlacing(keep: boolean) {
    const pl = this.placing!;
    if (!pl.ok) {
      this.game.message("Can't build there");
      return;
    }
    const workers = this.selectedUnits().filter((u) => u.def.canBuild);
    if (!workers.length) {
      this.cancelPlacing();
      return;
    }
    const res = this.game.placeBuilding(this.game.human, pl.def.id, pl.cx, pl.cz, workers);
    if (typeof res === 'string') this.game.message(res);
    if (!keep || typeof res === 'string' || !this.game.canAfford(this.game.human, pl.def.cost)) this.cancelPlacing();
  }

  // ------------------------------------------------------------- keyboard
  private onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    this.keys.add(e.key);
    if (this.game.over) return;
    if (e.key === 'Escape') {
      if (this.placing) this.cancelPlacing();
      else if (this.attackMoveMode) this.setAttackMove(false);
      else this.select([]);
      return;
    }
    if (e.key === ' ' || e.key === 'Home') {
      e.preventDefault();
      const sel = this.game.selection[0];
      const hall = this.game.buildingsOf(this.game.human).find((b) => b.def.id === this.game.human.faction.mainBuilding);
      const t = sel ?? hall;
      if (t) this.centerOn(t);
      return;
    }
    // e.code so Shift+1 (which types "!") still counts as 1
    const digit = /^(Digit|Numpad)([0-9])$/.exec(e.code);
    if (digit) {
      const n = Number(digit[2]);
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) this.saveGroup(n, false);
      else if (e.shiftKey) this.saveGroup(n, true);
      else this.selectGroup(n);
      return;
    }
    const k = e.key.toUpperCase();
    if (this.onHotkey?.(k)) {
      e.preventDefault();
      return;
    }
    if (k === 'A' && this.selectedUnits().length) this.setAttackMove(true);
    if (k === 'S') this.stopSelected();
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key);
  };

  /** Camera view outline on the ground, for the minimap. */
  viewCorners(): Point[] {
    const w = window.innerWidth;
    const h = window.innerHeight;
    return [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ]
      .map(([x, y]) => this.groundAt(x, y))
      .filter((p): p is Point => !!p);
  }
}
