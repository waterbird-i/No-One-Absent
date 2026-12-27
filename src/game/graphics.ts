import type { AbstractEngine, Scene } from '@babylonjs/core';
import type { StringTable } from '../core';

export type Quality = 'auto' | 'fast' | 'high';
const budgets: Record<Quality, number> = {auto: 2073600, fast: 1036800, high: 4147200};

export function resolutionScale(width: number, height: number, quality: Quality, penalty = 1): number {
  return Math.min(3, Math.max(1, Math.sqrt(width * height / budgets[quality])) * penalty);
}

export class Graphics {
  quality: Quality;
  private penalty = 1;
  private elapsed = 0;
  private frames = 0;
  private slowWindows = 0;
  private headroom = 0;
  private readonly counter = document.getElementById('fps')!;

  constructor(private engine: AbstractEngine, scene: Scene, table: StringTable) {
    const picker = document.getElementById('graphics') as HTMLSelectElement;
    const saved = localStorage.getItem('night.graphics');
    this.quality = saved === 'fast' || saved === 'high' ? saved : 'auto';
    for (const key of ['auto', 'fast', 'high'] as const) {
      picker.add(new Option(table.get('ui.graphics.' + key), key));
    }
    picker.value = this.quality;
    picker.setAttribute('aria-label', table.get('ui.graphics.label'));
    picker.onchange = () => {
      this.quality = picker.value as Quality;
      localStorage.setItem('night.graphics', picker.value);
      picker.blur();
      this.penalty = 1;
      this.resize();
    };
    // Picking uses explicit predicates for the paper and phone only.
    scene.skipPointerMovePicking = scene.skipPointerDownPicking = scene.skipPointerUpPicking = true;
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3' && !e.repeat) {
        e.preventDefault();
        this.counter.hidden = !this.counter.hidden;
      }
    });
    this.resize();
  }


  private resize(): void {
    const el = this.engine.getRenderingCanvas()!;
    const next = resolutionScale(el.clientWidth, el.clientHeight, this.quality, this.penalty);
    if (Math.abs(next - this.engine.getHardwareScalingLevel()) > 0.001) this.engine.setHardwareScalingLevel(next);
    else this.engine.resize();
    this.slowWindows = this.headroom = this.elapsed = this.frames = 0;
  }

  sample(dt: number): void {
    if (dt <= 0 || dt > 0.5 || document.hidden) return;
    this.elapsed += dt;
    this.frames++;
    if (this.elapsed < 1) return;
    const rate = this.frames / this.elapsed;
    this.frames = this.elapsed = 0;
    if (!this.counter.hidden) this.counter.textContent = Math.round(rate) + ' FPS   ' + this.engine.name + '   ' +
      this.engine.getRenderWidth() + ' × ' + this.engine.getRenderHeight();
    if (this.quality !== 'auto') return;
    this.slowWindows = rate < 48 ? this.slowWindows + 1 : 0;
    this.headroom = rate >= 58 ? this.headroom + 1 : 0;
    if (this.slowWindows >= 2 && this.penalty < 1.55) {
      this.penalty = Math.min(1.55, this.penalty * 1.18);
      this.resize();
    } else if (this.headroom >= 12 && this.penalty > 1) {
      this.penalty = Math.max(1, this.penalty / 1.18);
      this.resize();
    }
  }
}
