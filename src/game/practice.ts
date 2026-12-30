import { DefenseWindow, GazeState, PatrolState, PhoneEventKind, quietInput, type ExamSession, type SessionEvents } from '../core';

const steps = ['raise','lower','open','wait','watch','pages','pause','resume','receive','turn','close','return','answer','flip','defend','submit'] as const;
type Step = typeof steps[number];

/** 使用实机镜头与同一套转头动画。演练只推进窗边示范，不走考试时钟或记名。 */
export class Practice {
  step: Step = 'raise';
  warning: DefenseWindow | null = null;
  retry = false;
  late = false;
  lookingAtBoard = true;
  expired = false;
  private watching = 0;
  private offTarget = 0;
  get needsDirection() { return this.offTarget >= .8; }
  private atNextRow = 0;
  get looking() { return this.step === 'raise' || this.step === 'lower'; }
  get showingWindow() {
    return ['watch','pages','pause','resume','receive','turn','close'].includes(this.step);
  }
  get canToggle() { return ['open','wait','watch','pages','pause','resume','turn','close','answer','flip'].includes(this.step); }
  get index() { return steps.indexOf(this.step) + 1; }
  get count() { return steps.length; }

  /** 练习卷允许原行改涂，只有正确的这一笔才交给正式卷的自动移行逻辑。 */
  onAnswer(s: ExamSession): boolean {
    const correct = s.questions[0].isCorrect;
    this.step = correct ? 'flip' : 'answer';
    this.atNextRow = 0;
    return correct;
  }

  // 一旦看清白页或落册就记下这一段。提前转开只重放还没看清的动作。
  private showWindow(dt: number, s: ExamSession, events: SessionEvents) {
    const p = s.patrol!;
    // 白页停在示范姿势，第二条信留在半途，让玩家亲手合盖和续收。
    if (this.step === 'pages') {
      if (s.letters.row === 1 && s.phoneOut && s.letters.progress >= .4) this.step = 'pause';
      return;
    }
    if (this.step === 'pause' || this.step === 'resume') {
      if (s.letters.resuming) this.step = 'receive';
      else if (s.letters.pausedRow !== null) this.step = 'resume';
      else if (!s.phoneOut || s.letters.row === 0) {
        this.expired = true;
        this.step = 'watch';
        this.watching = 0;
        p.resetDemonstration(false);
        s.trackBook(0, false);
      }
      return;
    }
    if (this.step === 'receive' && !s.letters.hasRead(1)) return;
    const first = this.step === 'watch';
    if (first || this.step === 'turn') {
      if (!s.observingTeacher || s.gaze.state !== GazeState.LookingAround) {
        this.offTarget = s.teacherInView && s.gaze.state === GazeState.LookingAround ? this.offTarget + dt : 0;
        if (this.watching >= .2) p.resetDemonstration(!first);
        this.watching = 0;
        return;
      }
      this.offTarget = 0;
      this.watching += dt;
      if (this.watching < .2) return;
    }
    const visible = s.bookVisible;
    p.tick(dt, quietInput(s.phoneOut ? GazeState.Phone : s.gaze.state), s.gaze, events.patrol, events.gaze);
    s.trackBook(dt, visible);
    if (first && s.recognizedBook && p.whitePageOpen) {
      this.step = 'pages';
      this.expired = false;
    }
    if (this.step === 'receive' && p.openingBook === 0) {
      this.step = 'turn';
      this.watching = 0;
    }
    if (this.step === 'turn' && p.demonstratingTurn) {
      this.step = 'close';
      this.late = false;
    }
    if (this.step !== 'close') return;
    if (!s.phoneOut) {
      this.step = s.gaze.state === GazeState.Paper ? 'answer' : 'return';
    } else if (p.stateTime >= p.profile.hallCheckSeconds) {
      const looking = s.gaze.state === GazeState.LookingAround;
      s.setGaze(GazeState.Paper);
      if (looking) s.setLookingAround(true);
      this.late = true;
      this.step = 'turn';
      this.watching = 0;
      p.resetDemonstration(true);
    }
  }

  tick(dt: number, s: ExamSession, page: number, events: SessionEvents) {
    const state = s.gaze.state;
    if (this.step === 'raise' && s.patrol && !s.patrol.checkingWindow) s.patrol.startNight(true);
    const receiving = this.step === 'receive' || (this.canToggle && this.step !== 'pause');
    if (receiving && s.letters.tick(this.step === 'pages' ? Math.min(dt,.1) : dt)) {
      events.phone.push({ kind: PhoneEventKind.SilentArrival, key: null, audible: false });
    }
    if (s.patrol && this.showingWindow) {
      this.showWindow(dt, s, events);
      return;
    }
    if (s.patrol && s.patrol.state !== PatrolState.Podium && !this.looking && this.step !== 'open' && this.step !== 'wait') {
      s.patrol.tick(dt, quietInput(s.phoneOut ? GazeState.Phone : state), s.gaze, events.patrol, events.gaze);
    }
    switch (this.step) {
      case 'raise':
        if (this.lookingAtBoard && state === GazeState.LookingAround) this.step = 'lower';
        break;
      case 'lower':
        if (state === GazeState.Paper) this.step = 'open';
        break;
      case 'flip':
        this.atNextRow = page === 1 && state === GazeState.Paper ? this.atNextRow + dt : 0;
        if (this.atNextRow >= 3) {
          this.step = 'defend';
          this.warning = new DefenseWindow('call',8);
        }
        break;
      case 'open':
        if (s.phoneOut) this.step = 'wait';
        break;
      case 'wait':
        if (s.letters.hasRead(0)) {
          this.step = s.patrol ? 'watch' : 'close';
        } else if (!s.phoneOut) this.step = 'open';
        break;
      case 'close':
        if (!s.phoneOut) this.step = state === GazeState.Paper ? 'answer' : 'return';
        break;
      case 'return':
        if (!s.phoneOut && state === GazeState.Paper) this.step = 'answer';
        break;
      case 'defend': {
        const result = this.warning!.tick(dt, s.breathingHeld && !s.phoneOut && state === GazeState.Paper);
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
