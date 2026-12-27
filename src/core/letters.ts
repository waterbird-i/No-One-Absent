import type { ExamQuestion } from './choiceBuilder';

/**
 * An inbox belongs to one paper. The answer follows the selected row, but the
 * story follows the order in which distinct rows were first received.
 */
export class Letters {
  private readonly received: number[] = [];
  private elapsed = 0;
  private delay = 0;
  private opened = false;
  row = 0;
  battery = 1;

  constructor(private readonly questions: readonly ExamQuestion[]) {}

  get count(): number { return this.received.length; }
  hasRead(row: number): boolean { return this.received.includes(row); }
  get answer(): string {
    if (!this.opened || !this.hasRead(this.row)) return '';
    return 'ABCD'[this.questions[this.row].correctIndex];
  }
  get storyNumber(): number {
    return this.opened && (this.delay === 0 || this.elapsed >= this.delay + .8) ? this.received.indexOf(this.row) + 1 : 0;
  }
  get progress(): number {
    return this.delay ? Math.min(1, this.elapsed / this.delay) : 1;
  }

  open(row: number): void {
    if (!this.questions[row]) return;
    this.row = row;
    this.opened = true;
    this.elapsed = 0;
    // Re-reading costs no time. A fading battery can only slow new mail.
    this.delay = this.hasRead(row) ? 0 : this.battery < .25 ? 1.7 : 1.2;
  }

  move(delta: number): void {
    const n = this.questions.length;
    this.open((this.row + delta + n) % n);
  }

  close(): void { this.opened = false; }

  /** Returns true only on first receipt, never on a re-read. */
  tick(dt: number): boolean {
    if (!this.opened) {
      this.battery = Math.min(1, this.battery + dt / 18);
      return false;
    }
    this.battery = Math.max(.08, this.battery - dt / 25);
    this.elapsed += dt;
    if (this.elapsed < this.delay || this.hasRead(this.row)) return false;
    this.received.push(this.row);
    return true;
  }
}
