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
  private resumeLeft = 0;
  private resumed = false;
  row = 0;
  battery = 1;

  constructor(private readonly questions: readonly ExamQuestion[]) {}

  get count(): number { return this.received.length; }
  get isOpen(): boolean { return this.opened; }
  get pausedRow(): number | null { return this.resumeLeft > 1e-8 ? this.row : null; }
  get resuming(): boolean { return this.opened && this.resumed && !this.hasRead(this.row); }
  hasRead(row: number): boolean { return this.received.includes(row); }
  get answer(): string {
    if (!this.opened || !this.hasRead(this.row)) return '';
    return 'ABCD'[this.questions[this.row].correctIndex];
  }
  get storyNumber(): number {
    if (!this.opened) return 0;
    const index = this.received.indexOf(this.row);
    if (index >= 0) return index + 1;
    // 预览借用下一封正文，收齐之前不占用它的序号。
    return this.elapsed >= .4 ? this.count + 1 : 0;
  }
  get progress(): number {
    return this.delay ? Math.min(1, this.elapsed / this.delay) : 1;
  }

  open(row: number): void {
    if (!this.questions[row]) return;
    this.resumed = this.pausedRow === row;
    this.resumeLeft = 0;
    this.row = row;
    this.opened = true;
    if (this.resumed) return;
    this.elapsed = 0;
    // Re-reading costs no time. A fading battery can only slow new mail.
    this.delay = this.hasRead(row) ? 0 : this.battery < .25 ? 2.4 : 1.8 + .3 * Math.floor(this.count / 3);
  }

  move(delta: number): void {
    const n = this.questions.length;
    this.open((this.row + delta + n) % n);
  }

  close(): void {
    this.opened = false;
    this.resumeLeft = 0;
  }

  /** 只暂停当前未收齐的一封，同时保留这次开盖时的电量档位。 */
  pauseDelivery(): void {
    const partial = this.opened && this.elapsed > 0 && this.elapsed < this.delay;
    this.close();
    if (partial) this.resumeLeft = 4;
  }

  /** Returns true only on first receipt, never on a re-read. */
  tick(dt: number): boolean {
    if (!this.opened) {
      this.resumeLeft = Math.max(0, this.resumeLeft - dt);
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
