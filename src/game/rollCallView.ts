import { ImportMeshAsync, TransformNode, type Camera, type Scene } from '@babylonjs/core';
import '@babylonjs/loaders/glTF/2.0';
import '@babylonjs/loaders/glTF/glTFFileLoader';
import type { RollCall } from '../core/rollCall';

export class RollCallView {
  private readonly ghost: TransformNode;
  private recoil = 0;
  readonly ready: Promise<void>;

  constructor(scene: Scene, camera: Camera) {
    this.ghost = new TransformNode('rollCall', scene);
    this.ghost.parent = camera;
    this.ghost.setEnabled(false);
    this.ready = ImportMeshAsync(import.meta.env.BASE_URL + 'rollcall.glb', scene).then(async ({ meshes }) => {
      meshes[0].parent = this.ghost;
      for (const mesh of meshes) {
        mesh.isPickable = false;
        mesh.renderingGroupId = 3;
        mesh.receiveShadows = false;
      }
      // Prepare the material while the title is up, before the first knock.
      await Promise.all(meshes.filter(m => m.material && m.getTotalVertices() > 0)
        .map(m => m.material!.forceCompilationAsync(m)));

    });
  }

  hide(): void {
    this.ghost.setEnabled(false);
    this.recoil = 0;
  }

  update(dt: number, call: RollCall, failed: boolean): void {
    if (failed) this.recoil = 0.48;
    this.recoil = Math.max(0, this.recoil - dt);
    if (!call.active && !this.recoil) return this.hide();
    const t = call.elapsed;
    const p = this.recoil ? 1 : call.danger;
    const distance = this.recoil ? 0.285 : 1.21 - 0.84 * Math.sqrt(p) + call.breath * 0.38;
    const side = call.resolved % 2 ? -1 : 1;
    this.ghost.setEnabled(true);
    this.ghost.position.set(side * 0.25 * (1 - p), 0.09 * (1 - p) + Math.sin(t * 3) * 0.01, distance);
    this.ghost.rotation.set(0.04, Math.PI + side * (1 - p) * 0.18,
      side * (0.19 + 0.17 * Math.sin(t * 2) + (Math.sin(t * 1.9) > 0.8 ? 0.28 : 0)));
  }
}
