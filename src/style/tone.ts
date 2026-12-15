import { Color3 } from '@babylonjs/core';

/**
 * Art-direction colour grade (style "E", picked by Simon): a touch more
 * saturated and a little warmer than the raw model colours.
 */
const SATURATION = 1.1;
const WARMTH = 0.03;

export function tone(c: Color3): Color3 {
  const g = (c.r + c.g + c.b) / 3;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return new Color3(
    clamp(g + (c.r - g) * SATURATION + WARMTH),
    clamp(g + (c.g - g) * SATURATION + WARMTH * 0.3),
    clamp(g + (c.b - g) * SATURATION - WARMTH),
  );
}
