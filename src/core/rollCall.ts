export type CallEvent = 'knock' | 'safe' | 'marked' | null;

// Each bell can be brought forward by answering quickly, never by revising the same answer.
export class RollCall {
  private quiet = 0;
  private held = 0;
  elapsed = 0;
  resolved = 0;
  escaped = 0;
  active = false;
  get danger(): number { return this.elapsed / (8 - this.resolved * 0.65); }
  get breath(): number { return Math.min(1, this.held / 1.8); }

  tick(dt: number, answered: number, holding: boolean): CallEvent {
    if (this.resolved >= 3) return null;
    if (!this.active) {
      this.quiet += dt;
      if (this.quiet < (this.resolved ? 55 : 24) && answered < 2 + this.resolved * 3) return null;
      this.active = true;
      this.quiet = 0;
      return 'knock';
    }
    this.elapsed += dt;
    this.held = holding ? this.held + dt : 0;
    const safe = this.breath >= 1;
    if (!safe && this.danger < 1) return null;
    this.active = false;
    this.resolved++;
    if (safe) this.escaped++;
    this.held = this.elapsed = 0;
    return safe ? 'safe' : 'marked';
  }
}

export function verdict(correct: number, total: number, heldBack: boolean, deaths: number, marks: number) {
  if (heldBack) return 'lost';
  if (correct < Math.ceil(total * 2 / 3)) return 'repeat';
  return correct === total && !deaths && !marks ? 'perfect' : 'escape';
}
