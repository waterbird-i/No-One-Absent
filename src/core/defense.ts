export type ThreatKind = 'teacher' | 'call' | 'anomaly' | 'listening' | 'glare';
export const DEFENSE_HOLD_SECONDS = 1.8;

// Keep deadlines, the HUD, and the practice drill on the same real-time clock.
export class DefenseWindow {
  private held = 0;
  elapsed = 0;

  constructor(readonly kind: ThreatKind, readonly duration = 4) {}

  get remaining(): number { return Math.max(0, this.duration - this.elapsed); }
  get progress(): number { return Math.min(1, this.held / DEFENSE_HOLD_SECONDS); }

  release(): void { this.held = 0; }

  tick(dt: number, holding: boolean): 'safe' | 'marked' | null {
    // A dropped frame cannot grant time beyond the deadline. Ties favor the player.
    const step = Math.max(0, Math.min(this.remaining, dt));
    this.elapsed += step;
    this.held = holding ? this.held + step : 0;
    if (this.held + 1e-8 >= DEFENSE_HOLD_SECONDS) return 'safe';
    if (this.remaining <= 1e-8) return 'marked';
    return null;
  }
}
