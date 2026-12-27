import type { AbstractEngine, Scene } from '../babylon';
import type { StringTable } from '../core';

export type Quality = 'auto' | 'fast' | 'high';
const budgets: Record<Quality, number> = {auto: 2073600, fast: 1036800, high: 4147200};

export function resolutionScale(width: number, height: number, quality: Quality, penalty = 1): number {
  const area = width * height;
  const base = Math.max(1, Math.sqrt(area / budgets[quality]));
  const floor = Math.max(1, Math.sqrt(area / 518400));
  return Math.max(1, Math.min(floor, base * penalty));
}

// Base rendering scale stays legible on small screens. If a short-lived stall
// occurs (first texture upload, browser task), avoid resizing the back buffer.
export class FrameBudget {
  penalty = 1;
  private slowWindows = 0;
  private headroom = 0;

  observe(quality: Quality, fps: number, lateFraction: number): boolean {
    if (quality === 'high') return false;
    const severe = fps < 32 && lateFraction > .4;
    const slow = fps < 51 || lateFraction >= .16;
    this.slowWindows = slow ? this.slowWindows + 1 : 0;
    this.headroom = fps >= 58 && lateFraction < .03 ? this.headroom + 1 : 0;
    const previous = this.penalty;
    if (severe || this.slowWindows >= 2) {
      const max = quality === 'fast' ? Math.SQRT2 : 2;
      this.penalty = Math.min(max, previous * (severe ? 1.36 : 1.18));
      this.slowWindows = 0;
    } else if (this.headroom >= 12) {
      this.penalty = Math.max(1, previous / 1.18);
      this.headroom = 0;
    }
    return this.penalty !== previous;
  }
}

export class Graphics {
  quality: Quality;
  private budget = new FrameBudget();
  private elapsed = 0;
  private frames = 0;
  private late = 0;
  private resizeFrame = 0;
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
      this.budget = new FrameBudget();
      this.resize();
    };
    // Picking uses explicit predicates for the paper and phone only.
    scene.skipPointerMovePicking = scene.skipPointerDownPicking = scene.skipPointerUpPicking = true;
    window.addEventListener('resize', () => {
      if (this.resizeFrame) return;
      this.resizeFrame = requestAnimationFrame(() => {
        this.resizeFrame = 0;
        this.resize();
      });
    });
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
    const next = resolutionScale(el.clientWidth, el.clientHeight, this.quality, this.budget.penalty);
    if (Math.abs(next - this.engine.getHardwareScalingLevel()) > 0.001) this.engine.setHardwareScalingLevel(next);
    else this.engine.resize();
    this.late = this.elapsed = this.frames = 0;
  }

  sample(dt: number): void {
    if (dt <= 0 || dt > 0.5 || document.hidden) return;
    this.elapsed += dt;
    this.frames++;
    if (dt > .025) this.late++;
    if (this.elapsed < 1) return;
    const rate = this.frames / this.elapsed;
    const lateFraction = this.late / this.frames;
    this.late = this.frames = this.elapsed = 0;
    if (!this.counter.hidden) this.counter.textContent = Math.round(rate) + ' FPS   ' + this.engine.name + '   ' +
      this.engine.getRenderWidth() + ' × ' + this.engine.getRenderHeight();
    if (this.budget.observe(this.quality, rate, lateFraction)) this.resize();
  }
}
