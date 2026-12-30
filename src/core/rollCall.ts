import { DefenseWindow } from './defense';

export type CallEvent = 'knock' | 'safe' | 'marked' | null;

// Each bell can be brought forward by answering quickly, never by revising the same answer.
export class RollCall {
  private quiet = 0;
  warning: DefenseWindow | null = null;
  resolved = 0;
  escaped = 0;
  get active(): boolean { return this.warning !== null; }
  get elapsed(): number { return this.warning?.elapsed ?? 0; }
  get danger(): number { return this.warning ? this.elapsed / this.warning.duration : 0; }
  get breath(): number { return this.warning?.progress ?? 0; }

  // Time spent responding to another threat still counts toward the bell.
  // Its own reaction timer starts only when the player can act.
  elapse(dt: number): void {
    if (!this.active && this.resolved < 3) this.quiet += dt;
  }

  due(answered: number): boolean {
    return this.resolved < 3 && (this.quiet >= (this.resolved ? 55 : 24) || answered >= 2 + this.resolved * 3);
  }

  tick(dt: number, answered: number, holding: boolean): CallEvent {
    if (this.resolved >= 3) return null;
    if (!this.warning) {
      this.elapse(dt);
      if (!this.due(answered)) return null;
      this.warning = new DefenseWindow('call', 6.5 - this.resolved * .75);
      this.quiet = 0;
      return 'knock';
    }
    const result = this.warning.tick(dt, holding);
    if (!result) return null;
    this.warning = null;
    this.resolved++;
    if (result === 'safe') this.escaped++;
    return result;
  }
}

export function verdict(correct: number, total: number, heldBack: boolean, calledBack: boolean) {
  if (heldBack) return 'lost';
  if (correct < Math.ceil(total * 2 / 3)) return 'repeat';
  return calledBack ? 'perfect' : 'escape';
}
