import type { ClassroomLayout, Point2 } from './classroomLayout';
import { GazeKind, GazeState, type GazeStateMachine, type TickResult } from './gazeStateMachine';
import { DeterministicRng } from './rng';

/**
 * 巡考老师的行为状态（决策 #43）。
 *
 *   podium        站在讲桌后：低头看记名册（看不见你，翻页声）与抬头扫视交替
 *   walking       沿过道走；走到一半可能停下（pausing）左右看
 *   alert         起疑：停步、转身、盯着你 —— 这是可读的预告，立刻收手机低头还来得及
 *   investigating 朝你那排走过来，站在你旁边看一会儿
 *   caught        抓现行：她已经闪现到你身边（暴怒形态）。呈现层接管镜头
 *   glaring       站在你旁边盯着你记名；这期间你只能低头
 *   leaving       恢复常态，走回讲台
 */
export const PatrolState = {
  Podium: 'podium',
  Walking: 'walking',
  Pausing: 'pausing',
  Alert: 'alert',
  Investigating: 'investigating',
  Caught: 'caught',
  Glaring: 'glaring',
  Leaving: 'leaving',
} as const;
export type PatrolState = (typeof PatrolState)[keyof typeof PatrolState];

/** 一帧里巡考发出的事件。呈现层据此放脚步声、翻页声、「嗯？」和惊吓。 */
export const PatrolEventKind = {
  Footstep: 'footstep',
  PageTurn: 'page_turn',
  Noticed: 'noticed',
  Calmed: 'calmed',
  Heard: 'heard',
  Caught: 'caught',
  GlareStart: 'glare_start',
  GlareEnd: 'glare_end',
  Sleeve: 'sleeve',
  Register: 'register',
  WriteName: 'write_name',
  Window: 'window',
  Door: 'door',
  Glass: 'glass',
} as const;
export type PatrolEventKind = (typeof PatrolEventKind)[keyof typeof PatrolEventKind];

export interface PatrolEvent {
  kind: PatrolEventKind;
  x: number;
  z: number;
}

/** 这一帧玩家那边能被她察觉的一切。 */
export interface PatrolInput {
  gaze: GazeState;
  /** 玩家正对着她的脸（呈现层做角度判定）。她也正看着你 ⇒ 对视（规则第五条）。 */
  lookingAtTeacher: boolean;
  /** 0..1 暴露 = 呼吸声。到顶且她在附近 ⇒ 她听见了。 */
  exposure: number;
  /** 这一帧手机响了（响铃模式下来短信）。 */
  ringing: boolean;
  /** 这一帧手机发出的按键音个数（静音模式恒为 0）。 */
  keyTones: number;
  /** 听力时段：她回讲台放录音，不下来巡。 */
  listening: boolean;
  /** Let the session offer a defense before an otherwise immediate capture. */
  warnBeforeCapture?: boolean;
  /** 点名和异视占用操作时，不在后台结束转头。 */
  interrupted?: boolean;
  /** 防御已排队，仍能走路，但不抢先开始下一次检查或雨窗演出。 */
  deferStop?: boolean;
  /** 画面边缘仍能看见老师时也不能把她移去雨窗。 */
  teacherInView?: boolean;
}

export function quietInput(gaze: GazeState = GazeState.Paper): PatrolInput {
  return { gaze, lookingAtTeacher: false, exposure: 0, ringing: false, keyTones: 0, listening: false };
}

/** 巡考的可标定参数。秒数都是真实时间，距离是米。 */
export class PatrolProfile {
  /** 开场先在讲台站多久：让玩家先学会看卷子、摸手机。 */
  firstPodiumSeconds = 16;
  podiumMin = 9;
  podiumMax = 18;
  /** 讲台上低头看记名册（看不见你）与抬头扫视交替。翻页声 = 她在低头。 */
  readMin = 3.5;
  readMax = 6.5;
  scanMin = 2.2;
  scanMax = 3.8;
  pageTurnMin = 2.2;
  pageTurnMax = 4.5;

  walkSpeed = 0.8;
  investigateSpeed = 1.25;
  leaveSpeed = 0.95;
  /** 按 walkSpeed 标定的步距；走得快，脚步声就密 —— 这本身就是预警。 */
  stepInterval = 0.56;
  pauseChance = 0.55;
  pauseMin = 1.6;
  pauseMax = 3.2;

  turnSpeed = 3.2;
  headTurnSpeed = 5;
  scanAmplitude = 1.05;
  scanSpeed = 0.85;

  // ---- 视锥 ----
  visionHalfAngleDeg = 55;
  visionRange = 9.5;
  nearDistance = 1.5;
  farDistance = 8;
  farFactor = 0.35;
  /** 她在你正前方且离得远：课桌挡住了你的腿，桌下的手机更难被看见。从背后看则一览无余。 */
  frontCoverFactor = 0.55;
  frontCoverMinDistance = 3;

  // ---- 起疑（0..1，满了就是抓现行）----
  gainRate = 1.4;
  alertGainMultiplier = 1.5;
  decayRate = 0.35;
  alertThreshold = 0.3;
  calmThreshold = 0.1;
  minAlertSeconds = 0.8;
  phoneActivity = 1;
  lookActivity = 0.25;
  eyeContactActivity = 0.9;
  investigateChance = 0.5;
  investigateStareSeconds = 2.4;

  // ---- 声音 ----
  ringSuspicion = 0.55;
  keyToneRadius = 3.5;
  keyToneSuspicion = 0.08;
  breathRadius = 3;

  // ---- 抓现行 ----
  /** 闪现 + 暴怒脸的那一下。呈现层在这段时间里接管镜头。 */
  caughtSeconds = 1.4;
  /** 之后她站在你旁边记名。夜考中抬头安全，重新开盖才会再被抓。 */
  glareSeconds = 4;
  rageFadePerSecond = 0.6;
  roomCheckSeconds = 2.5;
  hallCheckSeconds = 4.5;
  focusSeconds = 1.5;
  watchSeconds = 1.8;
}

interface Leg {
  x: number;
  z: number;
  /** 走到这里后站多久（0 = 不停）。 */
  pause: number;
  /** 站着的时候盯着你看（调查），而不是左右扫。 */
  stare: boolean;
  check?: 'other' | 'player';
  stopZ?: number;
  pace?: number;
}

interface Inspection {
  from: PatrolState;
  startZ: number;
  stopZ: number;
  yaw: number;
  towardPlayer: boolean;
  hall: boolean;
  duration: number;
}

function smooth(t: number): number {
  const u = Math.max(0, Math.min(t, 1));
  return u * u * (3 - 2 * u);
}

const TAU = Math.PI * 2;

export function wrapAngle(a: number): number {
  let r = (a + Math.PI) % TAU;
  if (r < 0) r += TAU;
  return r - Math.PI;
}

function approachAngle(current: number, target: number, maxStep: number): number {
  const d = wrapAngle(target - current);
  if (Math.abs(d) <= maxStep) return target;
  return current + Math.sign(d) * maxStep;
}

/** 朝向约定与 Babylon 一致：yaw 0 看 +Z，yaw = atan2(dx, dz)。 */
export function yawTo(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(toX - fromX, toZ - fromZ);
}

/**
 * 巡考老师：在过道里走，用眼睛看，靠耳朵听。她看没看见你、起没起疑、什么时候抓你，全在这里判。
 * 只有「抓现行」和之后的瞪视会写进 GazeStateMachine（记名 / 注入师视），其余都是她自己的事。
 */
export class InvigilatorPatrol {
  readonly profile: PatrolProfile;
  x: number;
  z: number;
  bodyYaw = 0;
  lookYaw = 0;
  /** 0..1。零 HUD：它只驱动她的动作、心跳声和暗角。 */
  suspicion = 0;
  /** 本场抓了你几次（调试 / 记名册）。 */
  catches = 0;

  private _state: PatrolState = PatrolState.Podium;
  private _stateTime = 0;
  private legs: Leg[] = [];
  private pauseLeft = 0;
  private pauseStare = false;
  private afterPause: PatrolState = PatrolState.Walking;
  private podiumLeft: number;
  private _reading = true;
  private readLeft: number;
  private pageTurnIn: number;
  private stepIn = 0;
  private scanPhase = 0;
  private swayPhase = 0;
  private investigateNext = false;
  private breathLatch = false;
  private returningForListening = false;
  private resumeState: PatrolState = PatrolState.Podium;
  private resumeLegs: Leg[] = [];
  private _watching = false;
  private _rage = 0;
  private _speed = 0;
  private night = false;
  private inspection: Inspection | null = null;
  private hallTour = false;
  private earlyAisle: boolean;
  private otherChecks = 0;
  private openingPages = 0;
  private nextCheck = 0;
  private turnBackAfter = 0;
  private readonly behaviorRng: DeterministicRng;
  private stareTime = 0;
  private rehearsal = false;
  private rainDelay = -1;
  private visit: { x: number; z: number; yaw: number; look: number; elapsed: number; seen: boolean; hidden: boolean } | null = null;
  private printLeft = 0;
  private readonly rng: DeterministicRng;
  private readonly routeRng: DeterministicRng;
  private readonly paceRng: DeterministicRng;

  constructor(readonly layout: ClassroomLayout, profile: PatrolProfile | null, seed: number) {
    this.profile = profile ?? new PatrolProfile();
    this.rng = new DeterministicRng(seed);
    this.routeRng = new DeterministicRng(seed ^ 0x6a09e667);
    this.paceRng = new DeterministicRng(seed ^ 0xbb67ae85);
    this.behaviorRng = new DeterministicRng(seed ^ 0x32ae437);
    // 首趟室内停点单独抽取，不能消耗路线、检查目标或开场的随机序列。
    this.earlyAisle = new DeterministicRng(seed ^ 0x51ed270b).nextFloat() < .5;
    this.x = layout.teacherPost.x;
    this.z = layout.teacherPost.z;
    this.podiumLeft = this.profile.firstPodiumSeconds;
    this.readLeft = this.range(this.profile.readMin, this.profile.readMax);
    this.pageTurnIn = this.range(this.profile.pageTurnMin, this.profile.pageTurnMax);
  }

  get state(): PatrolState { return this._state; }
  get stateTime(): number { return this._stateTime; }
  /** 她的视锥里有你（暗角收紧、心跳）。 */
  get watchingPlayer(): boolean { return this._watching; }
  /** 0..1：暴怒形态的程度。抓现行与瞪视时为 1，走开时慢慢退回常态。 */
  get rage(): number { return this._rage; }
  /** 抓现行的那一下：呈现层接管镜头，玩家输入无效。 */
  get busy(): boolean { return this._state === PatrolState.Caught; }
  /** 讲台上低头看记名册：这时她看不见任何人。 */
  get reading(): boolean { return !this.visit && this._state === PatrolState.Podium && this._reading; }
  /** 当前移动速度（米/秒），给走路动画用。 */
  get speed(): number { return this._speed; }
  get onPlatform(): boolean { return Math.abs(this.x) < 1.9 && this.layout.isOnPlatform(this.z); }
  get inHall(): boolean { return this.x < this.layout.hallWallX; }
  get inspecting(): boolean { return !!this.inspection; }
  get checkingWindow(): boolean { return this.inspection?.hall ?? false; }
  get demonstratingTurn(): boolean { return this.rehearsal && this.loweringBook > .8; }
  get atRainWindow(): boolean { return this.visit !== null; }
  get outOfSight(): boolean { return !!this.visit && (this.visit.elapsed < .8 - 1e-9 || this.visit.hidden); }
  get rainCurtain(): number { return this.visit ? smooth((this.visit.elapsed - 3.38) / .52) : 0; }
  get rainPrint(): number { return smooth(this.printLeft / 6); }
  get bracing(): number { return this.checkingWindow ? smooth((this._stateTime - 2.15) / .85) : 0; }
  private get eyeY(): number { return (this.onPlatform ? this.layout.platformHeight : 0) + 1.69; }
  /** 靠近内窗时遮住走廊灯，经过和查别人的座位也有影子。 */
  get windowShade(): number {
    if (!this.inHall || !this.layout.canSeePhone(this.x, this.eyeY, this.z)) return 0;
    return (.52 + .32 * smooth(1 - Math.abs(this.z - this.layout.phoneScreen.z) / 3.6) + .16 * this.bracing);
  }
  get turning(): number {
    const c = this.inspection;
    return c ? smooth((this._stateTime - c.duration + this.profile.focusSeconds) / this.profile.focusSeconds) : 0;
  }
  /** 合册或擦窗之后才分出两种手势。目光仍走完最后 1.5 秒。 */
  private get handTurn(): number {
    const c = this.inspection;
    return c ? smooth((this._stateTime - c.duration + this.profile.focusSeconds) / .48) : 0;
  }
  get loweringBook(): number { return this.inspection?.towardPlayer ? this.handTurn : 0; }
  get openingBook(): number { return this.inspection?.towardPlayer ? 0 : this.handTurn; }
  get whitePageOpen(): boolean { return this.openingBook >= .9 && !this.outOfSight; }

  /** 夜考用动作预告。旧搜题模式保留原先的起疑规则。 */
  startNight(rehearsal = false): void {
    this.night = true;
    this.rehearsal = rehearsal;
    const l = this.layout;
    this.openingPages = 0;
    if (rehearsal) {
      this.x = l.hallX;
      this.z = l.hallPlayerStop;
      this.bodyYaw = this.lookYaw = this.asideYaw(this.z);
      const back = l.hallDoors[1], aisle = l.aisles[3];
      this.legs = [
        { x: this.x, z: back, pause: 0, stare: false },
        { x: l.aisles[0], z: back, pause: 0, stare: false },
        { x: aisle, z: back, pause: 0, stare: false },
        { x: aisle, z: .75, pause: 0, stare: false, check: 'player' },
        { x: aisle, z: l.teacherPost.z, pause: 0, stare: false },
        { ...l.teacherPost, pause: 0, stare: false },
      ];
      this.resetDemonstration(false);
      return;
    }
    const opening = this.rng.next(3);
    this.hallTour = opening === 2 || this.routeRng.next(2) === 0;
    this.legs = this.nightRoute(opening === 2);
    if (opening === 2) {
      this.x = l.hallX;
      this.z = l.hallDoors[0];
      this._reading = false;
      this.setState(PatrolState.Walking);
    } else {
      this.readLeft = opening === 0 ? this.range(1.8, 2.1) : this.range(3.5, 5);
      this.pageTurnIn = 0;
      this.openingPages = opening === 0 ? 1 : 2;
    }
  }

  /** 只复位没看清的那一次。空座从扶窗开始，查玩家从收步开始。 */
  resetDemonstration(player: boolean): void {
    if (!this.rehearsal) return;
    this._speed = this.suspicion = 0;
    this.bodyYaw = this.lookYaw = this.asideYaw(this.z);
    this.setState(PatrolState.Walking);
    this.beginInspection(player, []);
    if (!player) this._stateTime = this.profile.hallCheckSeconds - this.profile.focusSeconds;
  }

  /** 第六封熄灯后，抢在最快交卷之前给出敲窗线索。 */
  cueRainWindow(): void { this.rainDelay = .15; }

  private tickRainWindow(dt: number, input: PatrolInput, events: PatrolEvent[]): boolean {
    const l = this.layout;
    const looking = input.lookingAtTeacher || input.teacherInView;
    if (this.rainDelay === 0 && !this.visit && !looking && !this.inspection && !this._rage && !input.deferStop) {
      this.rainDelay = -1;
      this.visit = { x: this.x, z: this.z, yaw: this.bodyYaw, look: this.lookYaw, elapsed: 0, seen: false, hidden: false };
      this.x = l.outerWindow.x;
      this.z = l.outerWindow.z;
      this.lookYaw = this.bodyYaw = yawTo(this.x, this.z, l.playerEye.x, l.playerEye.z);
      events.push({ kind: PatrolEventKind.Footstep, x: l.hallX, z: .55 });
      return true;
    }
    const v = this.visit;
    if (!v) return false;
    const before = v.elapsed;
    v.elapsed += dt;
    if (before < .42 && v.elapsed >= .42) events.push({ kind: PatrolEventKind.Footstep, x: l.hallX, z: 1.15 });
    if (before < .8 - 1e-9 && v.elapsed >= .8 - 1e-9) this.emit(events, PatrolEventKind.Glass);
    if (!this.outOfSight && looking) v.seen = true;
    if (v.seen && !looking) v.hidden = true;
    // 看见后移开视线可以提前隐去身影，借用模型的时间始终相同。
    if (v.elapsed >= 4 - 1e-9) {
      if (!v.seen) this.printLeft = 6;
      this.leaveRainWindow();
    }
    return true;
  }

  private leaveRainWindow(): void {
    if (!this.visit) return;
    this.x = this.visit.x;
    this.z = this.visit.z;
    this.bodyYaw = this.visit.yaw;
    this.lookYaw = this.visit.look;
    this.visit = null;
  }

  /** 最后的回拨选择没有时限，不能把她定格在雨窗、扶窗或瞪视动作中。 */
  endNight(): void {
    if (!this.night) return;
    this.night = false;
    this.leaveRainWindow();
    this.rainDelay = -1;
    this.printLeft = 0;
    this.inspection = null;
    this._watching = false;
    this._speed = this._rage = this.suspicion = 0;
    this.setState(PatrolState.Pausing);
  }
  get distanceToPlayer(): number {
    const eye = this.layout.playerEye;
    return Math.hypot(eye.x - this.x, eye.z - this.z);
  }

  tick(dt: number, input: PatrolInput, machine: GazeStateMachine, events: PatrolEvent[], results: TickResult[]): void {
    if (!(dt > 0)) return;
    const p = this.profile;
    this._speed = 0;
    this.printLeft = Math.max(0, this.printLeft - dt);
    // 熄灯后的引子从收齐算起，点名、抓捕等只推迟借用角色的时刻。
    if (this.rainDelay > 0) this.rainDelay = Math.max(0, this.rainDelay - dt);
    if (this.night && input.interrupted) return;
    const previousTime = this._stateTime;
    this._stateTime += dt;

    if (this._state === PatrolState.Caught) {
      this._rage = 1;
      this._watching = true;
      if (this._stateTime >= p.caughtSeconds) {
        this.setState(PatrolState.Glaring);
        if (!this.night && !machine.isDead) machine.injectGaze(GazeKind.Teacher, p.glareSeconds);
        this.emit(events, PatrolEventKind.GlareStart);
      }
      return;
    }
    if (this._state === PatrolState.Glaring) {
      this._rage = 1;
      this._watching = true;
      this.faceTarget(this.layout.playerEye, dt);
      if (this.night && input.gaze === GazeState.Phone) {
        this.captureNight(machine, events, results);
        return;
      }
      if (this.night && previousTime < p.glareSeconds - .65 && this._stateTime >= p.glareSeconds - .65) {
        this.emit(events, PatrolEventKind.WriteName);
      }
      if (this._stateTime >= p.glareSeconds || (!this.night && machine.activeGaze !== GazeKind.Teacher)) {
        this.emit(events, PatrolEventKind.GlareEnd);
        this._watching = false;
        if (this.night) {
          this.stepIn = 0;
          // 走出几步才可能回头。仍然从完整的室内检查动作开始。
          this.turnBackAfter = machine.timesRecorded >= 2 || this.behaviorRng.nextFloat() < .4 ?
            1.7 + this.behaviorRng.nextFloat() * 1.1 : 0;
        }
        this.legs = this.night ? this.backToPost() : this.route(this.x, this.z, this.layout.teacherPost.x, this.layout.teacherPost.z);
        this.setState(PatrolState.Leaving);
      }
      return;
    }

    this._rage = Math.max(0, this._rage - p.rageFadePerSecond * dt);
    if (this.night) {
      this.tickNight(dt, previousTime, input, machine, events, results);
      return;
    }

    // Stay facing the player during the warning. Looking down stops further
    // exposure but only a completed defense clears a confirmed sighting.
    if (input.warnBeforeCapture && this.suspicion >= 1) {
      this.awaitDefense(dt, events);
      return;
    }

    // ---- 看 ----
    const eye = this.layout.playerEye;
    const dist = Math.hypot(eye.x - this.x, eye.z - this.z);
    const toPlayer = yawTo(this.x, this.z, eye.x, eye.z);
    const visionOn = !this.reading;
    const inCone = visionOn && dist <= p.visionRange && Math.abs(wrapAngle(this.lookYaw - toPlayer)) <= (p.visionHalfAngleDeg * Math.PI) / 180;
    this._watching = inCone;

    let activity = 0;
    if (input.gaze === GazeState.Phone) activity = p.phoneActivity;
    else if (input.gaze === GazeState.LookingAround) activity = input.lookingAtTeacher ? p.eyeContactActivity : p.lookActivity;

    if (inCone && activity > 0) {
      let visibility = this.distanceFactor(dist);
      if (input.gaze === GazeState.Phone && dist >= p.frontCoverMinDistance && this.inFrontOfPlayer()) visibility *= p.frontCoverFactor;
      let gain = p.gainRate * activity * visibility * dt;
      if (this._state === PatrolState.Alert) gain *= p.alertGainMultiplier;
      this.suspicion += gain;
    } else {
      this.suspicion = Math.max(0, this.suspicion - p.decayRate * dt);
    }

    // ---- 听 ----
    let heard = false;
    if (input.ringing) {
      this.suspicion += p.ringSuspicion;
      heard = true;
    }
    if (input.keyTones > 0 && dist <= p.keyToneRadius) this.suspicion += p.keyToneSuspicion * input.keyTones;
    if (input.exposure < 0.7) this.breathLatch = false;
    if (input.exposure >= 1 && dist <= p.breathRadius && !this.breathLatch) {
      this.breathLatch = true;
      this.suspicion = Math.max(this.suspicion, p.alertThreshold + 0.05);
      heard = true;
    }
    if (heard) {
      this.investigateNext = true;
      this.emit(events, PatrolEventKind.Heard);
    }
    this.suspicion = Math.min(1, this.suspicion);

    if (this.suspicion >= 1) {
      if (input.warnBeforeCapture) this.awaitDefense(dt, events);
      else this.catchPlayer(machine, events, results);
      return;
    }
    if (this._state !== PatrolState.Alert && this.suspicion >= p.alertThreshold) this.enterAlert(events);

    // ---- 动 ----
    if (input.listening && !this.returningForListening && (this._state === PatrolState.Walking || this._state === PatrolState.Pausing)) {
      this.returningForListening = true;
      this.legs = this.route(this.x, this.z, this.layout.teacherPost.x, this.layout.teacherPost.z);
      this.setState(PatrolState.Walking);
    }

    switch (this._state) {
      case PatrolState.Podium: this.tickPodium(dt, input.listening, events); break;
      case PatrolState.Pausing: this.tickPause(dt); break;
      case PatrolState.Alert: this.tickAlert(dt, events); break;
      default: this.tickWalk(dt, events); break;
    }
  }

  private tickNight(dt: number, previousTime: number, input: PatrolInput, machine: GazeStateMachine, events: PatrolEvent[], results: TickResult[]): void {
    const p = this.profile;
    this._watching = false;
    if (this.tickRainWindow(dt, input, events)) return;
    this.nextCheck -= dt;
    if (this.inspection) {
      const c = this.inspection;
      const t = this._stateTime;
      const start = c.duration - p.focusSeconds;
      const crossed = (time: number) => t >= time && previousTime < time;
      const phone = this.layout.phoneScreen;
      const playerYaw = yawTo(this.x, c.stopZ, phone.x, phone.z);
      const aside = this.asideYaw(c.stopZ);
      if (c.hall) {
        // 停窗前走完最后半步，脚步声与模型同步减速。
        const u = Math.min(1, t / 1.5);
        const z = c.startZ + (c.stopZ - c.startZ) * (2 * u - u * u);
        this._speed = Math.abs(z - this.z) / dt;
        this.z = z;
        if (crossed(.75)) this.emit(events, PatrolEventKind.Footstep);
        if (crossed(1.5)) this.emit(events, PatrolEventKind.Sleeve);
      }
      if (crossed(start) || (this.rehearsal && !c.towardPlayer && previousTime === start)) {
        this.emit(events, c.hall ? PatrolEventKind.Window : PatrolEventKind.Register);
      }
      const orient = smooth((t - (c.hall ? 1.5 : 0)) / (c.hall ? start - 1.5 : start));
      const yaw = c.yaw + wrapAngle(aside - c.yaw) * orient;
      const turn = this.turning;
      this.bodyYaw = yaw + wrapAngle(playerYaw - yaw) * this.loweringBook;
      this.lookYaw = yaw + wrapAngle(playerYaw - yaw) * (c.towardPlayer ? turn : 0);
      // 心跳只跟可见的收步、转身走，不能提前泄露她准备查哪一排。
      this.suspicion = .12 * orient + .36 * turn;
      const aligned = Math.abs(wrapAngle(this.lookYaw - playerYaw)) < .12;
      // 站定俯身时，双眼在脚底投影前约 18 厘米，不能从脚下穿过窗柱判断。
      this._watching = !this.rehearsal && t >= c.duration && c.towardPlayer && aligned && this.distanceToPlayer <= p.visionRange &&
        this.layout.canSeePhone(this.x + .18 * Math.sin(this.lookYaw), this.eyeY, this.z + .18 * Math.cos(this.lookYaw));
      if (this._watching && input.gaze === GazeState.Phone) {
        this.captureNight(machine, events, results);
        return;
      }
      const watch = this.rehearsal && !c.towardPlayer ? .5 : p.watchSeconds;
      if (t >= c.duration + watch - 1e-9) {
        this.inspection = null;
        this.suspicion = 0;
        this._watching = false;
        this.nextCheck = this.range(2, 4) * (machine.timesRecorded >= 2 ? .6 : 1);
        if (this.rehearsal && c.hall && !c.towardPlayer) {
          this.resetDemonstration(true);
        } else if (c.from === PatrolState.Podium) {
          if (!this.legs.length) this.legs = this.nightRoute();
          this.setState(PatrolState.Walking);
        } else {
          this.setState(c.from);
          if (!this.legs.length) this.onRouteEnd();
        }
      }
      return;
    }

    if (this._state === PatrolState.Podium) {
      this.bodyYaw = approachAngle(this.bodyYaw, 0, p.turnSpeed * dt);
      this.lookYaw = approachAngle(this.lookYaw, 0, p.headTurnSpeed * dt);
      this.readLeft -= dt;
      this.pageTurnIn -= dt;
      if (this.pageTurnIn <= 0) {
        this.emit(events, PatrolEventKind.PageTurn);
        // 开场的翻页次数是线索。首次离开讲台后才恢复随机翻页。
        if (this.openingPages) {
          this.openingPages--;
          this.pageTurnIn = this.openingPages ? this.readLeft / 2 : Infinity;
        } else this.pageTurnIn = this.range(p.pageTurnMin, p.pageTurnMax);
      }
      if (this.readLeft <= 0 && !input.deferStop) this.beginInspection(true, events);
      return;
    }

    const wasInHall = this.inHall;
    this.tickWalk(dt, events, input.deferStop);
    if (wasInHall !== this.inHall) this.emit(events, PatrolEventKind.Door);
    if (this._state === PatrolState.Leaving && this.turnBackAfter > 0 && !input.deferStop) {
      this.turnBackAfter -= dt;
      if (this.turnBackAfter <= 0) this.beginInspection(true, events);
    }
    if (this.inHall && !this.inspection && input.lookingAtTeacher && !this.rehearsal) {
      const eye = this.layout.playerEye;
      this.lookYaw = approachAngle(this.lookYaw, yawTo(this.x, this.z, eye.x, eye.z), dt * p.headTurnSpeed * 2);
    }
    if (this.inspection || this.inHall || this._state !== PatrolState.Walking || this.rehearsal || input.deferStop) return;
    // 看老师或被听到只引她回头。抓捕仍须完成上面的视线判定。
    const eye = this.layout.playerEye;
    const facing = Math.abs(wrapAngle(this.lookYaw - yawTo(this.x, this.z, eye.x, eye.z))) <= p.visionHalfAngleDeg * Math.PI / 180;
    const near = this.distanceToPlayer < p.breathRadius;
    this.stareTime = input.lookingAtTeacher && facing ? this.stareTime + dt : 0;
    if (input.exposure < .7) this.breathLatch = false;
    const heard = near && input.exposure >= 1 && !this.breathLatch;
    if (this.nextCheck <= 0 && Math.abs(this.x) <= this.layout.width / 2 - .6 &&
      (heard || this.stareTime > 1.4 || (facing && input.gaze === GazeState.Phone))) {
      if (heard) {
        this.breathLatch = true;
        this.emit(events, PatrolEventKind.Heard);
      }
      // 同一段过道已临时回头，不到一排的下一站只经过，不再原地查一次。
      const next = this.legs[0];
      if (next?.check && next.x === this.x && Math.abs(next.z - this.z) < this.rowSpacing - 1e-6) {
        delete next.check;
      }
      this.beginInspection(true, events);
    }
  }

  private asideYaw(stopZ: number): number {
    const l = this.layout;
    const player = yawTo(this.x, stopZ, l.phoneScreen.x, l.phoneScreen.z);
    const delta = wrapAngle(yawTo(this.x, stopZ, l.cols[l.emptyCol], l.rows[l.emptyRow]) - player);
    return player + (Math.sign(delta) || -1) * Math.min(1.32, Math.max(.62, Math.abs(delta)));
  }

  private beginInspection(towardPlayer: boolean, events: PatrolEvent[], stopZ = this.z): void {
    if (!this.rehearsal && this.otherChecks >= 2) towardPlayer = true;
    this.otherChecks = towardPlayer ? 0 : this.otherChecks + 1;
    this.inspection = {
      from: this._state, startZ: this.z, stopZ, yaw: this.bodyYaw, towardPlayer,
      hall: this.inHall, duration: this.inHall ? this.profile.hallCheckSeconds : this.profile.roomCheckSeconds,
    };
    if (!this.rehearsal && !this.inHall && this._state === PatrolState.Walking && this.behaviorRng.next(3) === 0) {
      this.inspection.duration += 1.6;
    }
    this._reading = false;
    this.stareTime = 0;
    this.setState(PatrolState.Pausing);
    if (!this.inHall) this.emit(events, PatrolEventKind.Sleeve);
    else if (this.stepIn < this.profile.stepInterval / 2) this.emit(events, PatrolEventKind.Footstep);
  }

  private captureNight(machine: GazeStateMachine, events: PatrolEvent[], results: TickResult[]): void {
    // 第三笔直接交给死亡演出，不能先播一次贴脸。
    if (machine.timesRecorded + 1 >= machine.recordsToDeath) {
      results.push(machine.recordViolation());
      return;
    }
    this.catchPlayer(machine, events, results);
  }

  private backToPost(): Leg[] {
    const l = this.layout;
    const legs = this.route(this.x, this.z, 1.6, l.aisleFrontZ);
    legs.push({ x: 1.6, z: l.teacherPost.z, pause: 0, stare: false }, { ...l.teacherPost, pause: 0, stare: false });
    return legs;
  }

  private get rowSpacing(): number { return this.layout.rows[1] - this.layout.rows[0]; }

  private nightRoute(startInHall = false): Leg[] {
    const l = this.layout;
    const rng = this.routeRng;
    const legs: Leg[] = [];
    const go = (x: number, z: number, check?: Leg['check'], stopZ?: number) => {
      // 走廊与后排每段路单独抽步速。检查目标、转身和停窗时间不跟着变速。
      const pace = x === l.hallX || z === l.aisleBackZ ? .84 + .16 * this.paceRng.next(3) : 1;
      legs.push({ x, z, pause: 0, stare: false, check, stopZ, pace });
    };
    const [frontDoor, backDoor] = l.hallDoors;
    const side = l.aisles[0];
    const aisle = l.aisles[2 + rng.next(2)];
    const target = () => rng.next(2) ? 'other' : 'player';
    if (!startInHall) {
      go(-1.6, l.teacherPost.z);
      go(-1.6, l.aisleFrontZ);
    }
    if (this.hallTour) {
      if (!startInHall) {
        go(side, l.aisleFrontZ);
        go(side, frontDoor);
        go(l.hallX, frontDoor);
      }
      const turnBack = rng.nextFloat() < .35;
      const firstStop = l.hallWindows[0] - .8;
      if (rng.next(3)) go(l.hallX, firstStop - .6, target(), firstStop);
      const stop = turnBack ? -.4 : l.hallPlayerStop;
      go(l.hallX, stop - .6, target(), stop);
      const exit = turnBack ? frontDoor : backDoor;
      go(l.hallX, exit);
      go(side, exit);
      if (turnBack) {
        go(side, l.aisleFrontZ);
        go(-1.6, l.aisleFrontZ);
        go(-1.6, 1.05, 'player');
        go(-1.6, l.aisleBackZ);
      }
    } else {
      const offset = this.earlyAisle ? this.rowSpacing : 0;
      this.earlyAisle = false;
      go(-1.6, -.35 - offset, target());
      go(-1.6, 1.2 - offset, target());
      go(-1.6, l.aisleBackZ);
    }
    go(aisle, l.aisleBackZ);
    go(aisle, .35 + rng.nextFloat() * .65, 'player');
    go(aisle, l.aisleFrontZ);
    if (aisle !== 1.6) go(1.6, l.aisleFrontZ);
    go(1.6, l.teacherPost.z);
    go(l.teacherPost.x, l.teacherPost.z);
    this.hallTour = !this.hallTour;
    return legs;
  }

  // ---- 状态行为 ----

  private tickPodium(dt: number, listening: boolean, events: PatrolEvent[]): void {
    const p = this.profile;
    this.bodyYaw = approachAngle(this.bodyYaw, 0, p.turnSpeed * dt);
    if (!listening) this.podiumLeft -= dt;

    this.readLeft -= dt;
    if (this._reading) {
      this.lookYaw = approachAngle(this.lookYaw, this.bodyYaw, p.headTurnSpeed * dt);
      this.pageTurnIn -= dt;
      if (this.pageTurnIn <= 0) {
        this.emit(events, PatrolEventKind.PageTurn);
        this.pageTurnIn = this.range(p.pageTurnMin, p.pageTurnMax);
      }
      if (this.readLeft <= 0) {
        this._reading = false;
        this.readLeft = this.range(p.scanMin, p.scanMax);
      }
    } else {
      this.scan(dt);
      if (this.readLeft <= 0) {
        this._reading = true;
        this.readLeft = this.range(p.readMin, p.readMax);
      }
    }

    if (this.podiumLeft <= 0 && !listening) {
      this.legs = this.planWalk();
      this._reading = false;
      this.returningForListening = false;
      this.setState(PatrolState.Walking);
    }
  }

  private tickWalk(dt: number, events: PatrolEvent[], deferStop = false): void {
    const p = this.profile;
    const leg = this.legs[0];
    if (!leg) { this.onRouteEnd(); return; }

    const speed = this._state === PatrolState.Investigating ? p.investigateSpeed :
      this._state === PatrolState.Leaving ? p.leaveSpeed : p.walkSpeed * (leg.pace ?? 1);
    const dx = leg.x - this.x;
    const dz = leg.z - this.z;
    const d = Math.hypot(dx, dz);
    if (deferStop && leg.check && d <= 1e-4) return;
    const step = Math.min(d, speed * dt);
    if (d > 1e-6) {
      this.x += (dx / d) * step;
      this.z += (dz / d) * step;
      this.bodyYaw = approachAngle(this.bodyYaw, Math.atan2(dx, dz), p.turnSpeed * dt);
    }
    this._speed = step / dt;
    this.swayPhase += dt * 1.3;
    this.lookYaw = approachAngle(this.lookYaw, this.bodyYaw + Math.sin(this.swayPhase) * 0.25, p.headTurnSpeed * dt);

    this.stepIn -= dt * (speed / p.walkSpeed);
    if (this.stepIn <= 0) {
      // 部分过道的最后两步刻意放轻，停步后的衣袖和合册预告始终保留。
      if (!(this.night && !this.rehearsal && !this.inHall && leg.check && d < 1.2 && this.x < 0)) {
        this.emit(events, PatrolEventKind.Footstep);
      }
      this.stepIn += p.stepInterval;
    }

    if (d - step <= 1e-4) {
      if (deferStop && leg.check) return;
      this.legs.shift();
      if (leg.check) {
        this.beginInspection(leg.check === 'player', events, leg.stopZ);
        return;
      }
      if (leg.pause > 0) {
        this.pauseLeft = leg.pause;
        this.pauseStare = leg.stare;
        this.afterPause = this._state;
        this.setState(PatrolState.Pausing);
        return;
      }
      if (this.legs.length === 0) this.onRouteEnd();
    }
  }

  private tickPause(dt: number): void {
    this.pauseLeft -= dt;
    if (this.pauseStare) this.faceTarget(this.layout.playerEye, dt);
    else this.scan(dt);
    if (this.pauseLeft > 0) return;
    this.setState(this.afterPause);
    if (this.legs.length === 0) this.onRouteEnd();
  }

  private tickAlert(dt: number, events: PatrolEvent[]): void {
    const p = this.profile;
    this.faceTarget(this.layout.playerEye, dt);
    if (this._stateTime < p.minAlertSeconds || this.suspicion > p.calmThreshold) return;

    this.emit(events, PatrolEventKind.Calmed);
    if (this.investigateNext || this.rng.nextFloat() < p.investigateChance) {
      this.investigateNext = false;
      this.startInvestigate();
      return;
    }
    this.legs = this.resumeLegs;
    this.resumeLegs = [];
    this.setState(this.resumeState);
    if (this._state === PatrolState.Podium) this._reading = false;
  }

  private onRouteEnd(): void {
    if (this._state === PatrolState.Investigating) {
      this.legs = this.route(this.x, this.z, this.layout.teacherPost.x, this.layout.teacherPost.z);
      this.setState(PatrolState.Walking);
      return;
    }
    const p = this.profile;
    this.podiumLeft = this.range(p.podiumMin, p.podiumMax);
    this._reading = true;
    this.readLeft = this.range(p.readMin, p.readMax);
    if (this.night) this.pageTurnIn = this.range(p.pageTurnMin, p.pageTurnMax);
    this.returningForListening = false;
    this.setState(PatrolState.Podium);
  }

  private enterAlert(events: PatrolEvent[]): void {
    const s = this._state;
    if (s === PatrolState.Caught || s === PatrolState.Glaring) return;
    this.resumeState = s === PatrolState.Pausing ? this.afterPause : s;
    this.resumeLegs = this.legs;
    this.legs = [];
    this.setState(PatrolState.Alert);
    this.emit(events, PatrolEventKind.Noticed);
  }

  private startInvestigate(): void {
    const eye = this.layout.playerEye;
    const desk = this.layout.playerDesk;
    const aisles = this.layout.aisles;
    const left = aisles.filter((a) => a < eye.x).pop() ?? aisles[0];
    const right = aisles.find((a) => a > eye.x) ?? aisles[aisles.length - 1];
    const aisle = Math.abs(this.x - left) <= Math.abs(this.x - right) ? left : right;
    this.legs = this.route(this.x, this.z, aisle, desk.z + 0.1);
    const last = this.legs[this.legs.length - 1];
    if (last) {
      last.pause = this.profile.investigateStareSeconds;
      last.stare = true;
    } else {
      this.legs.push({ x: this.x, z: this.z, pause: this.profile.investigateStareSeconds, stare: true });
    }
    this.setState(PatrolState.Investigating);
  }

  private awaitDefense(dt: number, events: PatrolEvent[]): void {
    if (this._state !== PatrolState.Alert) this.enterAlert(events);
    this._watching = true;
    this.faceTarget(this.layout.playerEye, dt);
  }

  catchPlayer(machine: GazeStateMachine, events: PatrolEvent[], results: TickResult[]): void {
    this.inspection = null;
    this.catches++;
    const spot = this.layout.besidePlayer;
    const eye = this.layout.playerEye;
    this.x = spot.x;
    this.z = spot.z;
    this.bodyYaw = this.lookYaw = yawTo(spot.x, spot.z, eye.x, eye.z);
    this.suspicion = 0;
    this.legs = [];
    this.resumeLegs = [];
    this.investigateNext = false;
    this._rage = 1;
    this._watching = true;
    this.setState(PatrolState.Caught);
    if (machine.activeGaze === GazeKind.Anomaly) machine.injectGaze(GazeKind.None);
    this.emit(events, PatrolEventKind.Caught);
    results.push(machine.recordViolation());
  }

  // ---- 路线 ----

  /** 一圈巡视：下讲台 → 一条过道走到后面 → 从后面换一条过道走回前面 → 回讲台。途中随机停下扫视。 */
  private planWalk(): Leg[] {
    const p = this.profile;
    const aisles = this.layout.aisles;
    const ai = this.rng.next(aisles.length);
    let bi = this.rng.next(aisles.length - 1);
    if (bi >= ai) bi++;
    const a = aisles[ai];
    const b = aisles[bi];
    const front = this.layout.aisleFrontZ;
    const back = this.layout.aisleBackZ;
    const post = this.layout.teacherPost;

    const legs: Leg[] = [];
    let cx = this.x;
    let cz = this.z;
    const go = (tx: number, tz: number, pause: number): void => {
      const r = this.route(cx, cz, tx, tz);
      if (r.length > 0) r[r.length - 1].pause = pause;
      legs.push(...r);
      cx = tx;
      cz = tz;
    };
    const maybePause = (): number => (this.rng.nextFloat() < p.pauseChance ? this.range(p.pauseMin, p.pauseMax) : 0);

    go(a, front + (back - front) * (0.2 + 0.5 * this.rng.nextFloat()), maybePause());
    go(a, back, 0);
    go(b, back, maybePause());
    go(b, front + (back - front) * (0.3 + 0.5 * this.rng.nextFloat()), maybePause());
    go(post.x, post.z, 0);
    return legs;
  }

  /** 只走过道和前后两条横道，不穿课桌。 */
  private route(fromX: number, fromZ: number, toX: number, toZ: number): Leg[] {
    const legs: Leg[] = [];
    const push = (x: number, z: number): void => {
      const prev = legs.length > 0 ? legs[legs.length - 1] : { x: fromX, z: fromZ };
      if (Math.hypot(prev.x - x, prev.z - z) > 1e-3) legs.push({ x, z, pause: 0, stare: false });
    };
    const front = this.layout.aisleFrontZ;
    const back = this.layout.aisleBackZ;
    const a0 = this.layout.nearestAisle(fromX);
    const ta = this.layout.nearestAisle(toX);
    push(a0, fromZ);
    let cz = fromZ;
    if (Math.abs(ta - a0) > 1e-3) {
      const viaFront = Math.abs(cz - front) + Math.abs(toZ - front);
      const viaBack = Math.abs(cz - back) + Math.abs(toZ - back);
      const end = viaFront <= viaBack ? front : back;
      push(a0, end);
      push(ta, end);
      cz = end;
    }
    push(ta, toZ);
    push(toX, toZ);
    return legs;
  }

  // ---- 小工具 ----

  private scan(dt: number): void {
    this.scanPhase += this.profile.scanSpeed * dt;
    const target = this.bodyYaw + Math.sin(this.scanPhase) * this.profile.scanAmplitude;
    this.lookYaw = approachAngle(this.lookYaw, target, this.profile.headTurnSpeed * dt);
  }

  private faceTarget(t: Point2, dt: number): void {
    const yaw = yawTo(this.x, this.z, t.x, t.z);
    this.bodyYaw = approachAngle(this.bodyYaw, yaw, this.profile.turnSpeed * dt);
    this.lookYaw = approachAngle(this.lookYaw, yaw, this.profile.headTurnSpeed * dt);
  }

  private distanceFactor(dist: number): number {
    const p = this.profile;
    if (dist <= p.nearDistance) return 1;
    if (dist >= p.farDistance) return p.farFactor;
    const t = (dist - p.nearDistance) / (p.farDistance - p.nearDistance);
    return 1 + (p.farFactor - 1) * t;
  }

  /** 她在你前方（你面朝黑板 -Z）：课桌挡在你的腿和她之间。 */
  private inFrontOfPlayer(): boolean {
    const eye = this.layout.playerEye;
    const dz = eye.z - this.z;
    return dz > 1 && Math.abs(this.x - eye.x) < dz * 1.2;
  }

  private setState(s: PatrolState): void {
    this._state = s;
    this._stateTime = 0;
  }

  private emit(events: PatrolEvent[], kind: PatrolEventKind): void {
    events.push({ kind, x: this.x, z: this.z });
  }

  private range(min: number, max: number): number {
    return min + (max - min) * this.rng.nextFloat();
  }
}
