import { AbstractMesh, Color3, Matrix, Mesh, Scene, StandardMaterial, Vector3 } from '@babylonjs/core';
import type { Entity, ResourceNode } from './entities';

const FLASH_TIME = 0.3;

interface Flash {
  meshes: Mesh[];
  life: number;
}

/**
 * Makes a clicked target blink white once, so the player can see the click landed.
 * Resources are thin instances (no mesh of their own), so for those we draw a
 * short-lived white copy of the instance on top of it; units and buildings
 * get white copies of their parts.
 */
export class TargetFlasher {
  private flashes: Flash[] = [];
  private mat: StandardMaterial;

  constructor(private scene: Scene) {
    const m = (this.mat = new StandardMaterial('flashMat', scene));
    m.diffuseColor = Color3.Black();
    m.specularColor = Color3.Black();
    m.emissiveColor = Color3.White();
    m.disableLighting = true;
    m.alpha = 0.85;
  }

  flashNode(node: ResourceNode) {
    const meshes: Mesh[] = [];
    const tmp = new Vector3();
    for (const src of this.scene.meshes) {
      if (!(src instanceof Mesh) || !src.hasThinInstances || !src.isEnabled() || !src.geometry) continue;
      const world = src.computeWorldMatrix(true);
      const mats = src.thinInstanceGetWorldMatrices();
      for (const im of mats) {
        im.getTranslationToRef(tmp);
        if (Math.abs(tmp.x - node.x) > 0.05 || Math.abs(tmp.z - node.z) > 0.05) continue;
        const scale = new Vector3();
        im.decompose(scale);
        if (scale.x < 1e-4) continue; // hidden (depleted) instance
        meshes.push(this.copy(src, im.multiply(world)));
      }
    }
    if (meshes.length) this.flashes.push({ meshes, life: FLASH_TIME });
  }

  flashEntity(e: Entity) {
    if (!e.root) return;
    const skip = new Set<AbstractMesh>([e.ring, ...(e.hpBar?.root.getChildMeshes() ?? [])]);
    const meshes: Mesh[] = [];
    for (const src of e.root.getChildMeshes()) {
      if (!(src instanceof Mesh) || !src.geometry || skip.has(src) || !src.isEnabled() || !src.isVisible) continue;
      // parented copy, so it follows a walking unit
      const m = this.makeCopy(src);
      m.parent = src;
      m.scaling.setAll(1.08);
      meshes.push(m);
    }
    if (meshes.length) this.flashes.push({ meshes, life: FLASH_TIME });
  }

  update(dt: number) {
    for (const f of this.flashes) {
      f.life -= dt;
      const a = Math.max(0, f.life / FLASH_TIME);
      for (const m of f.meshes) m.visibility = a;
      if (f.life <= 0) {
        for (const m of f.meshes) m.dispose();
      }
    }
    this.flashes = this.flashes.filter((f) => f.life > 0);
  }

  dispose() {
    for (const f of this.flashes) for (const m of f.meshes) m.dispose();
    this.flashes = [];
    this.mat.dispose();
  }

  private makeCopy(src: Mesh): Mesh {
    const m = new Mesh('flash', this.scene);
    src.geometry!.applyToMesh(m);
    m.material = this.mat;
    m.useVertexColors = false;
    m.isPickable = false;
    return m;
  }

  private copy(src: Mesh, world: Matrix): Mesh {
    const m = this.makeCopy(src);
    // slightly larger so it sits over the original instead of z-fighting
    m.freezeWorldMatrix(Matrix.Scaling(1.06, 1.06, 1.06).multiply(world));
    return m;
  }
}
