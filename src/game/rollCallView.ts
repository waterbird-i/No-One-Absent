import { ImportMeshAsync, TransformNode, type Camera, type Scene } from '../babylon';
import type { RollCall } from '../core/rollCall';

export class RollCallView {
  private readonly ghost: TransformNode;
  private recoil = 0;
  private visibleSeconds = 0;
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
    this.recoil = this.visibleSeconds = 0;
  }

  update(dt: number, call: RollCall, failed: boolean): void {
    if (failed) this.recoil = 0.48;
    this.recoil = Math.max(0, this.recoil - dt);
    // 还能及时屏住气时才退开，避免在截止前给出错误的脱险信号。
    const retreating = call.breath > 0 && call.warning?.canFinishBreath;
    const delay = [2.6, 1.9, .15][call.resolved] ?? 0;
    const withdrawal = retreating ? Math.min(1,call.breath * 5) : 0;
    if (!this.recoil && (!call.active || call.elapsed < delay || withdrawal === 1 ||
      (retreating && !this.visibleSeconds))) return this.hide();
    const t = call.elapsed;
    this.visibleSeconds += dt;
    const reveal = Math.min(1, this.visibleSeconds / .95);
    const p = this.recoil ? 1 : call.danger * reveal;
    const distance = this.recoil ? 0.285 : 1.21 - 0.84 * Math.sqrt(p) + (1 - reveal) * 1.6 + withdrawal * 2.8;
    const side = call.resolved % 2 ? -1 : 1;
    this.ghost.setEnabled(true);
    this.ghost.position.set(side * 0.25 * (1 - p), withdrawal * 1.6 + 0.09 * (1 - p) + Math.sin(t * 3) * 0.01, distance);
    this.ghost.rotation.set(0.04, Math.PI + side * (1 - p) * 0.18,
      side * (0.19 + 0.17 * Math.sin(t * 2) + (Math.sin(t * 1.9) > 0.8 ? 0.28 : 0)));
  }
}
