/** Standalone map preview: open src/map/demo.html with the Vite dev server. Not used by the game. */
import { ArcRotateCamera, Color3, Color4, DirectionalLight, Engine, HemisphericLight, Scene, Vector3 } from '@babylonjs/core';
import { generateMap } from './index';
import { createMapMeshes } from './render';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true });
const scene = new Scene(engine);
scene.clearColor = new Color4(0.53, 0.77, 0.91, 1);
scene.fogMode = Scene.FOGMODE_LINEAR;
scene.fogStart = 220;
scene.fogEnd = 420;
scene.fogColor = new Color3(0.53, 0.77, 0.91);

const seed = Number(new URLSearchParams(location.search).get('seed') ?? 1);
const map = generateMap({ seed });
const view = createMapMeshes(scene, map);

const S = map.size;
const camera = new ArcRotateCamera('cam', -Math.PI / 4, 0.85, 190, new Vector3(S / 2, 0, S / 2), scene);
camera.lowerRadiusLimit = 20;
camera.upperRadiusLimit = 320;
camera.upperBetaLimit = 1.45;
camera.attachControl(canvas, true);

const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, 0.1), scene);
hemi.intensity = 0.65;
hemi.groundColor = new Color3(0.35, 0.3, 0.25);
const sun = new DirectionalLight('sun', new Vector3(-0.5, -1, 0.35), scene);
sun.intensity = 0.75;

const hud = document.getElementById('hud')!;
scene.onPointerMove = () => {
  const pick = scene.pick(scene.pointerX, scene.pointerY, (m) => m === view.ground);
  if (!pick?.hit || !pick.pickedPoint) return;
  const { x, z } = pick.pickedPoint;
  hud.innerHTML =
    `x ${x.toFixed(1)}  z ${z.toFixed(1)}  height ${map.heightAt(x, z).toFixed(2)}<br>` +
    `terrain ${map.terrainAt(x, z)} · walkable ${map.isWalkable(x, z)} · jungle ${map.isForest(x, z)} · buildable(r3) ${map.isBuildable(x, z, 3)}`;
};
scene.onPointerDown = () => {
  const pick = scene.pick(scene.pointerX, scene.pointerY, (m) => m === view.ground);
  if (!pick?.hit || !pick.pickedPoint) return;
  const [r] = map.resourcesNear(pick.pickedPoint.x, pick.pickedPoint.z, 2);
  if (r) map.takeResource(r.id, 50);
};

(window as unknown as Record<string, unknown>).__map = { map, scene, camera, engine };
engine.runRenderLoop(() => scene.render());
window.addEventListener('resize', () => engine.resize());
