import { DefenseWindow, GazeState, PhoneKey, PhoneScreen, type ExamSession, type SessionEvents } from '../core';
import type { AudioDirector } from './audio';
import type { PhoneView } from './phoneView';

const steps = ['raise','lower','answer','flip','open','search','code','close','defend','submit'] as const;
type Step = typeof steps[number];

/** Use the live camera, paper and phone. The exam clock and patrol never tick in the rehearsal. */
export class Practice {
  step: Step = 'raise';
  warning: DefenseWindow | null = null;
  retry = false;
  wrong = false;
  get looking() { return this.step === 'raise' || this.step === 'lower'; }
  get canToggle() { return this.step === 'open' || this.step === 'close'; }
  get index() { return steps.indexOf(this.step) + 1; }
  get count() { return steps.length; }

  press(s: ExamSession, key: PhoneKey, page: number, audio: AudioDirector, view: PhoneView): boolean {
    const phone = s.phone;
    const expected = phone.codeFor(page);
    if (phone.screen === PhoneScreen.Searching) return false;
    if (this.step === 'search') {
      if (key !== '1') return false;
    } else if (this.step === 'code') {
      const ok = key === PhoneKey.Ok && phone.input === expected;
      const erase = key === PhoneKey.Back && phone.input.length > 0;
      this.wrong = !ok && !erase && key !== expected[phone.input.length];
      if (this.wrong) return false;
    } else return false;
    phone.press(key, []);
    audio.key(key, !phone.silent);
    view.press(key);
    if (this.step === 'search') this.step = 'code';
    return true;
  }

  tick(dt: number, s: ExamSession, page: number, events: SessionEvents) {
    const state = s.gaze.state;
    switch (this.step) {
      case 'raise':
        if (state === GazeState.LookingAround) this.step = 'lower';
        break;
      case 'lower':
        if (state === GazeState.Paper) this.step = 'answer';
        break;
      case 'answer':
        if (s.questions[0].selected >= 0) this.step = 'flip';
        break;
      case 'flip':
        if (page === 1) this.step = 'open';
        break;
      case 'open':
        if (state === GazeState.Phone) this.step = 'search';
        break;
      case 'code':
        if (s.phone.screen === PhoneScreen.Searching) {
          s.phone.tick(dt, true, events.phone);
          if (events.phone.some(e => e.kind === 'search_done')) {
            this.wrong = false;
            this.step = 'close';
          }
        }
        break;
      case 'close':
        if (state === GazeState.Paper) {
          this.step = 'defend';
          this.warning = new DefenseWindow('call',8);
        }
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
