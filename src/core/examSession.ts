import { DefenseWindow, type ThreatKind } from './defense';
import { RollCall, type CallEvent } from './rollCall';
import { AnswerContext } from './answerExpression';
import { buildChoice, type ExamQuestion } from './choiceBuilder';
import { ClassroomLayout } from './classroomLayout';
import { DeathCurve, DeathWindow, type DeathPresentation } from './deathCurve';
import { BroadcastTamper, ExamClock, type BroadcastCue } from './examClock';
import type { GameData } from './gameData';
import { GazeDirector, InvigilatorProfile } from './gazeDirector';
import { FlipPhone, PhoneEventKind, type PhoneEvent, PhoneKey } from './flipPhone';
import { Letters } from './letters';
import { GazeKind, GazeState, GazeStateMachine, TickResult } from './gazeStateMachine';
import { InvigilatorPatrol, PatrolEventKind, PatrolProfile, PatrolState, type PatrolEvent } from './invigilatorPatrol';
import { AllocationMode, ExamRoundGenerator, MixSpec, type RoundPlan } from './roundGenerator';
import type { RunState, RunTransition } from './runState';
import type { StringTable } from './stringTable';

export const SessionPhase = { NotStarted: 'not_started', Running: 'running', Died: 'died', Submitted: 'submitted' } as const;
export type SessionPhase = (typeof SessionPhase)[keyof typeof SessionPhase];
const BOOK_LOOK_SECONDS = .2;

/** 一场考试的可调参数。三条推进线（异象强度 / 报时污染 / 死亡退化）刻意错峰（2.4 丝滑技术 4）。 */
export class SessionConfig {
  roundSize = 9;
  rollCalls = false;
  /** Archive mode uses the original search phone. The night exam receives letters. */
  useLetters = false;
  /** 4.3：推荐 3,3,3 + 抖动 1（Docs/难度配比标定.md §5）。 */
  mixEasy = 3;
  mixMedium = 3;
  mixHard = 3;
  mode: AllocationMode = AllocationMode.QuotaJitter;
  jitter = 1;

  /** 6.2：异象强度随累计死亡在这个区间里从 0 爬到 1。 */
  anomalyIntensity = new DeathWindow(3, 15);
  /** 3.4：第几次模拟考试起，报时开始变慢 / 倒退 / 改念考号。 */
  slowFromAttempt = 4;
  rewindFromAttempt = 8;
  rosterFromAttempt = 12;

  /** A2：听力期间离开卷子多久算违规。 */
  listeningViolationGrace = 0.6;

  get mix(): MixSpec {
    return new MixSpec('session', this.mixEasy, this.mixMedium, this.mixHard);
  }

  tamperFor(attempt: number): BroadcastTamper {
    if (attempt >= this.rosterFromAttempt) return BroadcastTamper.Roster;
    if (attempt >= this.rewindFromAttempt) return BroadcastTamper.Rewind;
    if (attempt >= this.slowFromAttempt) return BroadcastTamper.Slow;
    return BroadcastTamper.Normal;
  }
}

/** 一帧里发生的事。呈现层据此放声音、翻记名册、起死亡表现。 */
export class SessionEvents {
  readonly broadcasts: BroadcastCue[] = [];
  readonly gaze: TickResult[] = [];
  readonly phone: PhoneEvent[] = [];
  readonly patrol: PatrolEvent[] = [];
  call: CallEvent = null;
  defended: ThreatKind | null = null;
  failed: ThreatKind | null = null;
  died = false;
  timeUp = false;
  /** 巡考这一帧抓了你现行（她已经闪现到你身边）。 */
  caught = false;

  clear(): void {
    this.broadcasts.length = 0;
    this.gaze.length = 0;
    this.phone.length = 0;
    this.patrol.length = 0;
    this.call = null;
    this.defended = this.failed = null;
    this.died = false;
    this.timeUp = false;
    this.caught = false;
  }
}

/**
 * 一场考试的全部逻辑：抽卷 → 注视调度 → 计时与广播 → 作答 → 交卷或死亡 → 写回 RunState。
 * 不依赖渲染引擎；呈现层每帧调 tick，并把输入转成 setGaze / select / pressPhoneKey。
 *
 * 巡考模式（InvigilatorProfile.patrol，决策 #43）：师视不再按时间表落下，而是由在过道里走动的
 * InvigilatorPatrol 用视锥和耳朵判定；被她抓现行 = 记名一次，她闪现到你身边瞪着你。
 */
export class ExamSession {
  readonly profile: InvigilatorProfile;
  readonly config: SessionConfig;
  readonly curve: DeathCurve;
  readonly layout: ClassroomLayout;
  readonly patrolProfile: PatrolProfile;

  private _phase: SessionPhase = SessionPhase.NotStarted;
  plan!: RoundPlan;
  context!: AnswerContext;
  questions: ExamQuestion[] = [];
  gaze!: GazeStateMachine;
  director!: GazeDirector;
  clock!: ExamClock;
  tamper: BroadcastTamper = BroadcastTamper.Normal;
  death: DeathPresentation | null = null;
  /** 决策 #42：答案都在这台翻盖机里。 */
  phone!: FlipPhone;
  letters!: Letters;
  calledBack = false;
  get filled(): number { return this.questions.reduce((n, q) => n + Number(q.selected >= 0), 0); }
  get finalChoice(): boolean {
    // 观察动作推迟了第八题点名时，不能让第九题提前冻结它。
    return this.config.useLetters && this.filled === this.questions.length && !this.warning && !this.inputLocked && !this.seenOnOpen &&
      !(this.config.rollCalls && this.patrol && this.rollCall.due(this.filled));
  }
  get minimumRows(): number { return Math.ceil(this.questions.length * 2 / 3); }
  get enoughFilled(): boolean { return !this.config.useLetters || this.filled >= this.minimumRows; }
  /** 巡考老师；podium 模式下为 null（师视由 GazeDirector 按时间表注入）。 */
  patrol: InvigilatorPatrol | null = null;

  private listeningOffPaper = 0;
  private listeningRecorded = false;
  private lookingAtTeacher = false;
  private bookLook = 0;
  private savedThisPage = false;
  teacherInView = false;
  private seenOnOpen = false;
  private readonly phoneQueue: PhoneEvent[] = [];

  constructor(
    readonly data: GameData,
    readonly table: StringTable,
    readonly run: RunState,
    profile?: InvigilatorProfile | null,
    config?: SessionConfig | null,
    curve?: DeathCurve | null,
    layout?: ClassroomLayout | null,
    patrolProfile?: PatrolProfile | null,
  ) {
    this.profile = profile ?? InvigilatorProfile.podium();
    this.config = config ?? new SessionConfig();
    this.curve = curve ?? new DeathCurve();
    this.layout = layout ?? new ClassroomLayout();
    this.patrolProfile = patrolProfile ?? new PatrolProfile();
  }

  get phase(): SessionPhase { return this._phase; }

  rollCall = new RollCall();
  private pending: DefenseWindow | null = null;
  private recovery = 0;
  private callGap = 0;
  private holding = false;

  get warning(): DefenseWindow | null {
    return this._phase === SessionPhase.Running ? this.pending ?? this.rollCall.warning : null;
  }

  get breathingHeld(): boolean { return this.holding; }
  set breathingHeld(value: boolean) {
    this.holding = value;
    if (!value) this.warning?.release();
  }

  begin(): void {
    this.rollCall = new RollCall();
    this.pending = null;
    this.recovery = this.callGap = 0;
    this.breathingHeld = false;
    const gen = new ExamRoundGenerator(this.data);
    gen.mode = this.config.mode;
    gen.jitter = this.config.jitter;
    this.plan = gen.buildRound(this.run.roundSeed, this.config.roundSize, this.config.mix);

    this.context = AnswerContext.fromRun(this.run, this.plan.items.length, this.table);
    this.questions = this.plan.items.map((item) => {
      const q = buildChoice(item.chain, this.context);
      q.plan = item;
      return q;
    });

    this.gaze = new GazeStateMachine();
    this.director = new GazeDirector(this.profile, this.run.roundSeed ^ 0x2545f491, this.config.anomalyIntensity.ramp(this.run.totalDeaths));

    this.clock = new ExamClock();
    if (this.config.useLetters) {
      this.clock.startClockMinutes = 21 * 60;
      this.clock.listeningDurationGameSeconds = 0;
    }
    this.tamper = this.config.tamperFor(this.run.attempt);
    this.clock.rosterNumbers = this.clock.remainingAnnouncements.map((_, i) => this.run.rosterNumber(i));
    this.clock.build(this.tamper);

    this.phone = FlipPhone.forSession(this.questions, (key) => this.table.get(key), this.run.roundSeed ^ 0x7f4a7c15, this.run.attempt);
    this.letters = new Letters(this.questions);
    this.calledBack = false;
    this.phoneQueue.length = 0;
    this.patrol = this.profile.teacherScheduled ? null : new InvigilatorPatrol(this.layout, this.patrolProfile, this.run.roundSeed ^ 0x3c6ef372);
    if (this.config.useLetters) this.patrol?.startNight();
    this.seenOnOpen = false;
    this.gaze.summonOnExposure = this.patrol === null;
    this.lookingAtTeacher = false;
    this.bookLook = 0;
    this.savedThisPage = false;
    this.teacherInView = false;

    this.death = null;
    this.listeningOffPaper = 0;
    this.listeningRecorded = false;
    this._phase = SessionPhase.Running;
  }

  /** 被抓现行的那一下（她闪现到你身边）：输入无效，视线被按回卷子上。 */
  get inputLocked(): boolean {
    return this.patrol?.busy ?? false;
  }

  get phoneOut(): boolean {
    return this.config.useLetters ? this.letters.isOpen : this.gaze.state === GazeState.Phone;
  }

  /** 抬头只改变眼睛的朝向，已打开的手机仍然在手中收信。 */
  setLookingAround(around: boolean): void {
    if (this._phase !== SessionPhase.Running || this.inputLocked) return;
    this.gaze.setState(around ? GazeState.LookingAround : this.phoneOut ? GazeState.Phone : GazeState.Paper);
  }

  setGaze(state: GazeState, row = 0): void {
    if (this._phase !== SessionPhase.Running || this.inputLocked) return;
    if (this.config.useLetters && state === GazeState.Phone && !this.questions[row]) return;
    const wasPhone = this.phoneOut;
    this.gaze.setState(state);
    if (this.config.useLetters) {
      if (!wasPhone && this.gaze.state === GazeState.Phone) {
        this.letters.open(row);
        // 已经对准时，不能用两次渲染之间的瞬开瞬关抹掉目击。
        if (this.phoneOut && this.patrol?.watchingPlayer && !this.warning && !this.finalChoice) this.seenOnOpen = true;
      }
      if (wasPhone && this.gaze.state !== GazeState.Phone) {
        if (this.canKeepLetter) {
          this.letters.pauseDelivery();
          this.savedThisPage = true;
        } else this.letters.close();
      }
    } else if (wasPhone && this.gaze.state !== GazeState.Phone) this.phone.putAway();
  }

  /** 呈现层每帧告诉我们：玩家是不是正对着老师的脸（对视判定）。 */
  setLookingAtTeacher(looking: boolean): void {
    this.lookingAtTeacher = looking;
  }

  get observingTeacher(): boolean { return this.lookingAtTeacher; }
  get bookVisible(): boolean {
    const p = this.patrol;
    return !!p && !p.outOfSight && !p.watchingPlayer && (p.whitePageOpen || p.loweringBook >= .9);
  }
  get recognizedBook(): boolean { return this.bookLook >= BOOK_LOOK_SECONDS; }

  /** 看清查空座或查自己的动作后可低头操作。转身前和已经看清手机后都不计。 */
  trackBook(dt: number, visibleAtStart: boolean): void {
    if (!visibleAtStart || !this.bookVisible) {
      this.bookLook = 0;
      this.savedThisPage = false;
    } else if (!this.recognizedBook) {
      this.bookLook = this.lookingAtTeacher && this.gaze.state === GazeState.LookingAround ? this.bookLook + dt : 0;
    }
  }

  get canKeepLetter(): boolean {
    return this.recognizedBook && !this.savedThisPage && !this.seenOnOpen &&
      this.phoneOut && this.letters.progress > 0 && this.letters.progress < 1;
  }

  private get teacherActing(): boolean {
    const p = this.patrol;
    return this.config.useLetters && !!p && (p.inspecting || p.atRainWindow || p.state === PatrolState.Glaring || p.busy);
  }

  /** 掏着手机时按一个键。返回 false = 手机没掏出来 / 没电 / 考试不在进行。 */
  pressPhoneKey(key: PhoneKey): boolean {
    if (this._phase !== SessionPhase.Running || this.inputLocked) return false;
    if (!this.phoneOut || this.breathingHeld) return false;
    if (this.config.useLetters) {
      if (key === PhoneKey.Down || key === PhoneKey.Up) {
        this.letters.move(key === PhoneKey.Down ? 1 : -1);
        this.phoneQueue.push({ kind: PhoneEventKind.Key, key, audible: false });
      } else if (key === PhoneKey.Ok && this.finalChoice && this.letters.count === this.questions.length) {
        this.calledBack = true;
        this.patrol?.endNight();
        this._phase = SessionPhase.Submitted;
      } else return false;
      return true;
    }
    if (this.phone.dead) return false;
    this.phone.press(key, this.phoneQueue);
    return true;
  }

  /** 作答只能在「卷子」状态（2.1：这是安全区，也是唯一能写字的地方）。 */
  select(questionIndex: number, choiceIndex: number): boolean {
    if (this._phase !== SessionPhase.Running || this.gaze.state !== GazeState.Paper || this.breathingHeld) return false;
    if (this.config.useLetters && (this.phoneOut || this.seenOnOpen || !this.letters.hasRead(questionIndex) || this.warning || this.inputLocked)) return false;
    const q = this.questions[questionIndex];
    if (!q || choiceIndex < 0 || choiceIndex >= q.choices.length) return false;
    q.selected = choiceIndex;
    return true;
  }

  tick(dt: number, events: SessionEvents): void {
    if (this._phase !== SessionPhase.Running) return;
    if (dt < 0) dt = 0;

    const phoneStart = events.phone.length;
    events.phone.push(...this.phoneQueue);
    this.phoneQueue.length = 0;
    let sixthLetter = false;
    if (this.config.useLetters) {
      if (this.letters.tick(dt)) {
        events.phone.push({ kind: PhoneEventKind.SilentArrival, key: null, audible: false });
        if (this.patrol && this.config.rollCalls && this.letters.count === 3) this.director.cueFirstAnomaly();
        sixthLetter = this.letters.count === 6;
      }
      // The final roll call waits for a deliberate choice. The inbox stays usable.
      if (this.finalChoice) {
        this.patrol?.endNight();
        return;
      }
    } else this.phone.tick(dt, this.gaze.state === GazeState.Phone, events.phone);
    this.clock.tick(dt, events.broadcasts);
    this.director.listening = this.clock.inListening;
    this.recovery = Math.max(0, this.recovery - dt);
    this.callGap = Math.max(0, this.callGap - dt);
    // 先推进到期时间。已开始的观察做完后，同帧到期的点名优先于异视。
    if (this.config.rollCalls) this.rollCall.elapse(dt);
    const callDue = this.config.useLetters && this.config.rollCalls && this.rollCall.due(this.filled);
    if (!this.inputLocked || this.config.useLetters) {
      this.director.tick(dt, this.gaze, !!this.warning || this.recovery > 0 || this.callGap > 0 || this.teacherActing || callDue);
    }

    if (this.patrol) this.tickPatrol(dt, events, phoneStart, callDue);
    if (sixthLetter) this.patrol?.cueRainWindow();

    if (this.config.rollCalls) {
      if (!this.gaze.isDead) this.tickNight(dt, events);
    } else {
      if (!this.gaze.isDead) {
        const r = this.gaze.tick(dt);
        if (r !== TickResult.Idle && r !== TickResult.Safe) events.gaze.push(r);
      }
      if (!this.gaze.isDead) this.tickListeningRule(dt, events);
    }

    if (this.gaze.isDead) {
      this.letters.close();
      this.patrol?.endNight();
      this._phase = SessionPhase.Died;
      this.death = this.curve.evaluate(this.run.nextDeathOrdinal);
      events.died = true;
      return;
    }
    if (this.clock.isOver) {
      events.timeUp = true;
      this.patrol?.endNight();
      this._phase = SessionPhase.Submitted;
    }
  }

  private tickNight(dt: number, events: SessionEvents): void {
    const window = this.warning;
    const result = this.gaze.tick(window ? Math.min(dt, window.remaining) : dt, true);
    if (result !== TickResult.Idle && result !== TickResult.Safe) events.gaze.push(result);

    if (window) {
      const holding = this.breathingHeld && !this.phoneOut && this.gaze.state === GazeState.Paper;
      if (window.kind === 'call') {
        events.call = this.rollCall.tick(dt, 0, holding);
        if (events.call) this.resolveWarning(window.kind, events.call === 'safe', events);
      } else {
        const verdict = window.tick(dt, holding);
        const repelled = window.kind === 'anomaly' && result === TickResult.Repelled;
        if (verdict || repelled) this.resolveWarning(window.kind, repelled || verdict === 'safe', events);
      }
      return;
    }

    // Start at most one timer. Its first displayed frame always has the full
    // reaction time, even when a long frame triggered the sighting.
    if (this.inputLocked || this.recovery > 0 || this.callGap > 0 || this.teacherActing) return;
    if (this.gaze.activeGaze === GazeKind.Anomaly) {
      this.pending = new DefenseWindow('anomaly');
    } else if (this.gaze.activeGaze === GazeKind.Teacher) {
      if (this.gaze.state !== GazeState.Paper) this.pending = new DefenseWindow('glare');
    } else if (!this.config.useLetters && this.patrol && this.patrol.suspicion >= 1) {
      this.pending = new DefenseWindow('teacher');
    } else {
      this.tickListeningRule(dt, events);
      if (this.pending) return;
      events.call = this.rollCall.tick(0, this.filled, false);
    }
    if (this.warning) this.listeningOffPaper = 0;
  }

  private resolveWarning(kind: ThreatKind, safe: boolean, events: SessionEvents): void {
    this.pending = null;
    this.listeningOffPaper = 0;
    this.gaze.injectGaze(GazeKind.None);
    // 成功点名后的空当只推迟防御。没有下一次防御在排队时，照常走路、检查和抓捕。
    if (kind === 'call' && safe) {
      if (this.config.useLetters) this.callGap = 1.25;
    } else this.recovery = 1.25;
    if (safe) {
      events.defended = kind;
      if (this.patrol) this.patrol.suspicion = 0;
      return;
    }

    events.failed = kind;
    // A fatal record already starts the death scene. Never play a capture over it.
    if (kind === 'teacher' && this.patrol && this.gaze.timesRecorded + 1 < this.gaze.recordsToDeath) {
      this.patrol.catchPlayer(this.gaze, events.patrol, events.gaze);
      this.onCaptured(events);
    } else {
      events.gaze.push(this.gaze.recordViolation());
    }
  }

  private onCaptured(events: SessionEvents): void {
    events.caught = true;
    if (this.gaze.state === GazeState.Phone) this.phone.putAway();
    this.letters.close();
    this.gaze.setState(GazeState.Paper);
  }

  private tickPatrol(dt: number, events: SessionEvents, phoneStart: number, callDue: boolean): void {
    const patrol = this.patrol!;
    let ringing = false;
    let keyTones = 0;
    for (let i = phoneStart; i < events.phone.length; i++) {
      const e = events.phone[i];
      if (e.kind === PhoneEventKind.Ring) ringing = true;
      else if (e.kind === PhoneEventKind.Key && e.audible) keyTones++;
    }
    const patrolStart = events.patrol.length;
    // 点名和异视先处理完。夜考暂停巡查，避免在玩家应对其他事件时完成转头。
    const quiet = this.config.rollCalls && (!!this.warning || this.recovery > 0 || this.gaze.activeGaze !== GazeKind.None ||
      (callDue && !this.teacherActing && this.callGap === 0));
    const visibleAtStart = this.bookVisible;
    patrol.tick(dt, {
      warnBeforeCapture: this.config.rollCalls && !this.config.useLetters,
      interrupted: quiet,
      deferStop: this.callGap > 0 && (callDue || this.director.secondsToNext <= 0),
      teacherInView: this.teacherInView,
      gaze: quiet ? GazeState.Paper : this.phoneOut || this.seenOnOpen ? GazeState.Phone : this.gaze.state,
      lookingAtTeacher: this.lookingAtTeacher,
      exposure: quiet ? 0 : this.gaze.exposure,
      ringing: !quiet && ringing,
      keyTones: quiet ? 0 : keyTones,
      listening: this.clock.inListening,
    }, this.gaze, events.patrol, events.gaze);
    if (this.config.useLetters) this.trackBook(dt, visibleAtStart);
    if (dt > 0) this.seenOnOpen = false;
    for (let i = patrolStart; i < events.patrol.length; i++) {
      if (events.patrol[i].kind !== PatrolEventKind.Caught) continue;
      this.onCaptured(events);
    }
  }

  private tickListeningRule(dt: number, events: SessionEvents): void {
    if (!this.clock.inListening || this.listeningRecorded) return;
    if (this.gaze.state === GazeState.Paper) { this.listeningOffPaper = 0; return; }
    this.listeningOffPaper += dt;
    if (this.listeningOffPaper < this.config.listeningViolationGrace) return;
    this.listeningRecorded = true;
    if (this.config.rollCalls) this.pending = new DefenseWindow('listening');
    else events.gaze.push(this.gaze.recordViolation());
  }

  submit(): void {
    if (this._phase === SessionPhase.Running && !this.warning && !this.seenOnOpen && !this.inputLocked &&
      !this.breathingHeld && this.enoughFilled) {
      if (this.config.useLetters && this.filled === this.questions.length && !this.finalChoice) return;
      this.patrol?.endNight();
      this._phase = SessionPhase.Submitted;
    }
  }

  get score(): number {
    return this.questions.filter((q) => q.isCorrect).length;
  }

  /** 把这一场的结果写回 RunState，返回下一步去哪。只能调一次。 */
  finish(): RunTransition {
    if (this._phase !== SessionPhase.Died && this._phase !== SessionPhase.Submitted) {
      throw new Error('session is still ' + this._phase);
    }
    const died = this._phase === SessionPhase.Died;
    this._phase = SessionPhase.NotStarted;
    return this.run.completeAttempt(died, this.gaze.timesRecorded, this.gaze.cause);
  }
}
