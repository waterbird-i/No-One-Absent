import { DefenseWindow, GazeState, type ExamSession, type SessionEvents } from '../core';

const steps = ['raise','lower','open','wait','close','answer','flip','defend','submit'] as const;
type Step = typeof steps[number];

/** Use the live camera, paper and phone. The exam clock and patrol never tick in the rehearsal. */
export class Practice {
  step: Step = 'raise';
  warning: DefenseWindow | null = null;
  retry = false;
  get looking() { return this.step === 'raise' || this.step === 'lower'; }
  get canToggle() { return this.step === 'open' || this.step === 'close'; }
  get index() { return steps.indexOf(this.step) + 1; }
  get count() { return steps.length; }

  tick(dt: number, s: ExamSession, page: number, events: SessionEvents) {
    const state = s.gaze.state;
    switch (this.step) {
      case 'raise':
        if (state === GazeState.LookingAround) this.step = 'lower';
        break;
      case 'lower':
        if (state === GazeState.Paper) this.step = 'open';
        break;
      case 'answer':
        if (s.questions[0].selected >= 0) this.step = 'flip';
        break;
      case 'flip':
        if (page === 1) {
          this.step = 'defend';
          this.warning = new DefenseWindow('call',8);
        }
        break;
      case 'open':
        if (state === GazeState.Phone) this.step = 'wait';
        break;
      case 'wait':
        if (s.letters.tick(dt)) this.step = 'close';
        break;
      case 'close':
        s.letters.tick(dt);
        if (state === GazeState.Paper) this.step = 'answer';
        break;
      case 'defend': {
        const result = this.warning!.tick(dt, s.breathingHeld && state === GazeState.Paper);
        if (result === 'safe') {
          this.warning = null;
          this.step = 'submit';
          events.defended = 'call';
        } else if (result === 'marked') {
          this.retry = true;
          this.warning = new DefenseWindow('call',8);
        }
        break;
      }
    }
  }
}
