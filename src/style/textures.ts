import { DynamicTexture, Scene, Texture } from '@babylonjs/core';

/**
 * Small procedural, tileable textures. They are mostly light grey so they only
 * add a little surface detail on top of the vertex / material colours.
 */
export type TextureKind = 'ground' | 'grain' | 'bark' | 'leaf' | 'stone' | 'fur' | 'thatch';

const cache = new WeakMap<Scene, Map<TextureKind, Texture>>();

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Ctx = CanvasRenderingContext2D;

/** Draw something at (x, y) and at its wrapped copies so the texture tiles. */
function wrapped(size: number, x: number, y: number, pad: number, draw: (x: number, y: number) => void) {
  for (const ox of [-size, 0, size])
    for (const oy of [-size, 0, size]) {
      const px = x + ox;
      const py = y + oy;
      if (px + pad < 0 || py + pad < 0 || px - pad > size || py - pad > size) continue;
      draw(px, py);
    }
}

function blotches(ctx: Ctx, size: number, r: () => number, n: number, rMin: number, rMax: number, dark: number, light: number) {
  for (let i = 0; i < n; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = rMin + r() * (rMax - rMin);
    const v = r() < 0.5 ? dark : light;
    const a = 0.08 + r() * 0.12;
    wrapped(size, x, y, rad, (px, py) => {
      const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
      g.addColorStop(0, `rgba(${v},${v},${v},${a})`);
      g.addColorStop(1, `rgba(${v},${v},${v},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    });
  }
}

function specks(ctx: Ctx, size: number, r: () => number, n: number, maxR: number, lo: number, hi: number, alpha: number) {
  for (let i = 0; i < n; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = 0.5 + r() * maxR;
    const v = Math.round(lo + r() * (hi - lo));
    ctx.fillStyle = `rgba(${v},${v},${v},${alpha})`;
    wrapped(size, x, y, rad, (px, py) => {
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    });
  }
}

function strokes(ctx: Ctx, size: number, r: () => number, n: number, len: number, width: number, angle: number, spread: number, lo: number, hi: number, alpha: number) {
  ctx.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const x = r() * size;
    const y = r() * size;
    const a = angle + (r() - 0.5) * spread;
    const l = len * (0.5 + r());
    const v = Math.round(lo + r() * (hi - lo));
    ctx.strokeStyle = `rgba(${v},${v},${v},${alpha})`;
    ctx.lineWidth = width * (0.6 + r() * 0.8);
    wrapped(size, x, y, l, (px, py) => {
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l);
      ctx.stroke();
    });
  }
}

function paint(kind: TextureKind, ctx: Ctx, size: number) {
  const r = rng(kind.length * 7919 + kind.charCodeAt(0) * 131);
  const base = { ground: 228, grain: 236, bark: 222, leaf: 232, stone: 228, fur: 230, thatch: 226 }[kind];
  ctx.fillStyle = `rgb(${base},${base},${base})`;
  ctx.fillRect(0, 0, size, size);
  switch (kind) {
    case 'ground':
      blotches(ctx, size, r, 70, size * 0.05, size * 0.18, 150, 255);
      strokes(ctx, size, r, 520, size * 0.025, 1.3, -Math.PI / 2, 1.2, 150, 255, 0.35); // grass blades
      specks(ctx, size, r, 140, 1.6, 120, 190, 0.35); // pebbles / dirt
      break;
    case 'grain':
      blotches(ctx, size, r, 50, size * 0.06, size * 0.2, 170, 255);
      specks(ctx, size, r, 160, 1.1, 170, 255, 0.25);
      break;
    case 'bark':
      blotches(ctx, size, r, 30, size * 0.08, size * 0.2, 160, 255);
      strokes(ctx, size, r, 160, size * 0.22, 2.2, Math.PI / 2, 0.15, 120, 175, 0.4); // vertical grooves
      break;
    case 'leaf':
      blotches(ctx, size, r, 60, size * 0.04, size * 0.12, 150, 255);
      strokes(ctx, size, r, 140, size * 0.05, 3.5, 0, Math.PI * 2, 165, 255, 0.35);
      break;
    case 'stone':
      blotches(ctx, size, r, 60, size * 0.05, size * 0.18, 150, 255);
      specks(ctx, size, r, 260, 1.3, 110, 255, 0.35);
      strokes(ctx, size, r, 10, size * 0.12, 1.2, 0, Math.PI * 2, 110, 140, 0.45); // cracks
      break;
    case 'fur':
      blotches(ctx, size, r, 30, size * 0.06, size * 0.18, 170, 255);
      strokes(ctx, size, r, 420, size * 0.04, 1.4, Math.PI / 2, 0.6, 150, 255, 0.35);
      break;
    case 'thatch':
      strokes(ctx, size, r, 300, size * 0.12, 1.5, Math.PI / 2, 0.25, 175, 255, 0.3);
      break;
  }
}

/** A shared tiling texture of the given kind (created once per scene). */
export function getTexture(scene: Scene, kind: TextureKind): Texture {
  let m = cache.get(scene);
  if (!m) cache.set(scene, (m = new Map()));
  let t = m.get(kind);
  if (!t) {
    const size = kind === 'ground' ? 512 : 256;
    const dt = new DynamicTexture('tex-' + kind, { width: size, height: size }, scene, true);
    paint(kind, dt.getContext() as unknown as Ctx, size);
    dt.update(true);
    dt.wrapU = Texture.WRAP_ADDRESSMODE;
    dt.wrapV = Texture.WRAP_ADDRESSMODE;
    dt.anisotropicFilteringLevel = 4;
    m.set(kind, (t = dt));
  }
  return t;
}
