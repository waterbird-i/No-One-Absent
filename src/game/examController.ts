import { makeRegister, registerHand } from './shen';
import { PaperHaunting } from './paperHaunting';
import { TransformNode, Vector3, type Scene } from '../babylon';
import {
  DeathCurve, ExamSession, formatTemplate, GazeKind, GazeState, InvigilatorProfile, PatrolEventKind, PatrolState,
  PhoneEventKind, RunState, RunTransition, SessionConfig, SessionEvents, SessionPhase, TickResult, wrapAngle, yawTo,
  type DeathPresentation, type GameData, type PhoneKey, type StringTable,
} from '../core';
import { Practice } from './practice';
import { RollCallView } from './rollCallView';
import { AnomalyView } from './anomalyView';
import { AudioDirector } from './audio';
import { idleTeacherPose, TeacherModel } from './characters';
import type { Classroom } from './classroom';
import { gazeFromPitch, PaperExitDeg } from './lookGaze';
import { PaperView } from './paperView';
import { PhoneView } from './phoneView';
import { PlayerView } from './playerView';

/** 直视异象的角度容差。 */
const STARE_TOLERANCE_DEG = 9;
/** 「和老师对上眼」的角度容差（瞄她的脸）。 */
const TEACHER_EYE_TOLERANCE_DEG = 12;
/** 按住 Enter 多久才交卷：防手滑，也让「交卷」本身成为一个要下决心的动作。 */
const SUBMIT_HOLD_SECONDS = 1.1;
/** 被抓时先黑一下（灯管跳闸），她就在这一黑里到了你身边。 */
const BLACKOUT_SECONDS = 0.14;
const CAPTION_SECONDS = 6;
/** 抓到你时她的脸比你的视线高多少（米）：略高一点 = 她俯下来盯着你，而不是从头顶压下来。 */
const CLOSE_FACE_RISE = 0.07;

interface DeathState {
  presentation: DeathPresentation;
  elapsed: number;
  duration: number;
  stung: boolean;
}

interface CatchState {
  elapsed: number;
  stung: boolean;
}

/**
 * 呈现层的总控：每帧推进 ExamSession，把输入翻译成 setGaze / select / pressPhoneKey，把结果交给各个 View 和声音。
 * 所有判定都在 core 里，这里只读不判。
 */
export class ExamController {
  run: RunState;
  session: ExamSession;
  readonly view: PlayerView;
  readonly haunting: RollCallView;
  private readonly paperHaunting: PaperHaunting;
  private readonly ledger: TransformNode;
  private buzzed = -1;
  readonly paper: PaperView;
  readonly phone: PhoneView;
  readonly anomaly: AnomalyView;
  readonly teacher: TeacherModel;
  readonly audio = new AudioDirector();
  readonly events = new SessionEvents();
  paused = true;
  runComplete = false;
  gentle = false;
  practice: Practice | null = null;
  private originalSeed = 0;
  private tension = 0;
  private audioDt = 0;
  private lastCue: ExamSession['warning'] = null;
  private defenseDown = false;
  get needsDefenseRelease(): boolean { return this.defenseDown && !this.session.breathingHeld; }
  private finalAnnounced = false;
  private callElapsed = 0;
  get submitProgress() { return Math.min(1,this.submitHold / SUBMIT_HOLD_SECONDS); }
  get warning() { return this.practice?.warning ?? this.session.warning; }
  get inCatch() { return this.caught !== null; }
  get practiceDirection() {
    const step = this.practice?.step;
    if (step === 'raise' || step === 'lower' || step === 'return') return this.view.deskTurn;
    const outside = (step === 'watch' || step === 'turn') && !this.session.teacherInView &&
      this.session.gaze.state === GazeState.LookingAround;
    return outside || this.practice?.needsDirection ? this.view.directionTo(this.face) : null;
  }

  startPractice(): void {
    // A throwaway paper prevents practice revealing the answers to the actual exam.
    this.restartRun(this.originalSeed ^ 0x518);
    this.practice = new Practice();
  }

  finishPractice(): void {
    if (!this.practice) return;
    this.practice = null;
    this.restartRun(this.originalSeed);
  }

  setDefense(held: boolean): void {
    this.defenseDown = held;
    if (held && (this.paused || this.runComplete || this.dying || this.session.inputLocked || this.session.calledBack)) return;
    if (held && !this.warning) return;
    this.session.breathingHeld = held;
    if (!held) {
      this.practice?.warning?.release();
      return;
    }
    this.submitHeld = false;
    this.submitHold = 0;
  }
  hoverKey: PhoneKey | null = null;
  // undefined 表示锁定准星，null 表示拖动中或光标已离开画布。
  pointer?: { x: number; y: number } | null;

  private death: DeathState | null = null;
  private caught: CatchState | null = null;
  private closeLean = 1;
  private submitHeld = false;
  private submitHold = 0;
  private lights = 1;
  private flicker = 0;
  private flashLevel = 0;
  private flashColor = '#ffffff';
  private captionLeft = 0;
  private hitDelay = 0;
  private wasPhoneOut = false;
  private paperAtClose = -1;
  private lastBroadcast?: string;
  private hintLeft = 0;
  inputHint = '';
  private readonly pose = idleTeacherPose();
  private readonly face = new Vector3();

  constructor(
    private readonly scene: Scene,
    private readonly room: Classroom,
    private readonly data: GameData,
    private readonly table: StringTable,
    private readonly flash: HTMLElement,
    private readonly caption: HTMLElement,
    seed: number,
  ) {
    this.originalSeed = seed;
    this.view = new PlayerView(scene, room.eye);
    this.haunting = new RollCallView(scene, this.view.camera);
    this.paper = new PaperView(scene, room.desk);
    this.paperHaunting = new PaperHaunting(this.paper.mesh, table.get('ui.phone.scrawl'));
    this.ledger = new TransformNode('podium.ledger', scene);
    this.ledger.parent = this.view.camera;
    this.ledger.position.set(.119,-.209,.46);
    this.ledger.rotation.set(-.61,Math.PI,-.15);
    makeRegister(scene,this.ledger,table.get('ledger.cover'));
    registerHand(scene,this.ledger,1);
    for (const mesh of this.ledger.getChildMeshes()) mesh.name = 'podium.' + mesh.name;
    this.phone = new PhoneView(scene, this.view.camera, table);
    this.anomaly = new AnomalyView(scene, room.anomalySpots, room.eye);
    this.teacher = new TeacherModel(scene,table.get('ledger.cover'));
    room.glow.addIncludedOnlyMesh(this.teacher.pupils);
    this.run = new RunState(seed);
    this.session = this.beginSession();
  }

  private beginSession(): ExamSession {
    this.audio.clearSpeech();
    this.lastBroadcast = undefined;
    this.phone.connected = false;
    this.buzzed = -1;
    this.paperHaunting.hide();
    this.ledger.setEnabled(false);
    this.view.camera.position.copyFrom(this.room.eye);
    this.haunting.hide();
    this.events.clear();
    this.lastCue = null;
    this.defenseDown = false;
    this.callElapsed = 0;
    this.finalAnnounced = false;
    this.room.hallDark = false;
    this.tension = this.flicker = 0;
    this.captionLeft = 0;
    this.caption.style.opacity = '0';
    this.submitHeld = false;
    const config = new SessionConfig();
    config.rollCalls = true;
    config.useLetters = true;
    const s = new ExamSession(this.data, this.table, this.run, InvigilatorProfile.patrol(), config, DeathCurve.night(), this.room.layout);
    s.begin();
    this.session = s;
    this.anomaly.reseed(this.run.roundSeed);
    this.paper.current = 0;
    this.paper.draw(s);
    this.room.refresh(this.table.get('paper.header.title'), s.context.strings.get('header') ?? '', this.run.totalDeaths > 0);
    this.view.forceLook(null);
    this.view.setPhoneOut(false);
    this.view.resetToPaper();
    this.caught = null;
    this.inputHint = '';
    this.hintLeft = 0;
    this.submitHold = 0;
    this.lights = 1;
    this.wasPhoneOut = false;
    this.paperAtClose = -1;
    Object.assign(this.pose,idleTeacherPose());
    this.teacher.update(0,this.pose,true);
    this.teacher.setVisible(true);
    return s;
  }

  restartRun(seed: number): void {
    this.run = new RunState(seed);
    this.runComplete = false;
    this.death = null;
    this.flashLevel = 0;
    this.beginSession();
  }

  // ---- 输入 ----

  private get interactive(): boolean {
    return !this.paused && !this.session.calledBack && !this.runComplete && this.death === null && !this.session.inputLocked;
  }

  get phoneOut(): boolean {
    return this.session.phoneOut;
  }

  private paperHit() {
    if (!this.interactive || this.session.breathingHeld || this.warning || this.session.gaze.state !== GazeState.Paper) return null;
    const hit = this.pointer === undefined ? this.paper.hitTestAtCenter() :
      this.pointer && this.paper.hitTest(this.pointer.x, this.pointer.y);
    if (this.practice && (hit?.row !== 0 || !['answer','flip'].includes(this.practice.step))) return null;
    return hit;
  }

  /** Click a number to focus its row, or click a bubble to fill it. */
  click(): void {
    if (!this.interactive || this.session.breathingHeld) return;
    if (this.phoneOut) {
      const key = this.pointedKey();
      if (key) this.pressPhone(key);
      return;
    }
    const hit = this.paperHit();
    if (!hit) return;
    this.paper.current = hit.row;
    this.paper.draw(this.session);
    if (hit.choice !== null) this.select(hit.choice);
  }

  togglePhone(): void {
    if (!this.interactive || (this.practice && !this.practice.canToggle)) return;
    if (this.practice?.step === 'pages' && this.phoneOut) return;
    if (this.practice?.step === 'pause' && !this.phoneOut) return;
    if (this.practice?.step === 'resume' && this.phoneOut) return;
    if (this.practice && this.paper.current !== 0 && !this.phoneOut) return;
    const wasOpen = this.phoneOut;
    const wasLooking = this.session.gaze.state === GazeState.LookingAround;
    // 翻信不挪笔尖。合盖后没换行就回到暂停的那封，主动换行则以新行号为准。
    const row = this.paper.current;
    if (wasOpen) this.paperAtClose = row;
    const saved = this.paperAtClose === row ? this.session.letters.pausedRow : null;
    this.session.setGaze(wasOpen ? GazeState.Paper : GazeState.Phone, saved ?? row);
    if (this.phoneOut !== wasOpen) this.paper.onPhoneToggle(this.phoneOut, this.session);
    if (wasLooking) this.session.setLookingAround(true);
    this.syncLook();
    this.submitHeld = false;
    this.submitHold = 0;
  }

  private syncLook(): void {
    const around = !this.view.facingDesk || gazeFromPitch(this.session.gaze.state, this.view.pitchDeg) === GazeState.LookingAround;
    this.session.setLookingAround(around);
    // 哪怕抬头或开盖只发生在两个渲染帧之间，屏息也已中断。
    if (this.session.breathingHeld && (around || this.phoneOut)) this.warning?.release();
  }

  look(dx: number, dy: number): void {
    if (!this.interactive) return;
    this.view.addLook(dx, dy);
    this.syncLook();
  }

  pressPhone(key: PhoneKey): boolean {
    if (!this.interactive) return false;
    if (this.practice) {
      if (!this.phoneOut || this.practice.step !== 'pages' || key !== 'down' || this.session.letters.row !== 0) return false;
      this.session.letters.move(1);
      return true;
    }
    if (key === 'back') {
      this.togglePhone();
      return true;
    }
    return this.session.pressPhoneKey(key);
  }

  select(choice: number): void {
    if (!this.interactive || this.session.breathingHeld || this.session.gaze.state !== GazeState.Paper) return;
    if (this.practice && (this.paper.current !== 0 || !['answer','flip'].includes(this.practice.step))) return;
    if (this.warning) return;
    if (!this.session.letters.hasRead(this.paper.current)) {
      this.showCaption(this.table.get('ui.keys.unread'));
      return;
    }
    if (this.session.select(this.paper.current, choice)) {
      const rows = this.session.questions;
      if (!this.practice || this.practice.onAnswer(this.session)) {
        for (let i = 1; i < rows.length; i++) {
          const next = (this.paper.current + i) % rows.length;
          if (rows[next].selected < 0) {
            this.paper.current = next;
            break;
          }
        }
      }
      this.paper.draw(this.session);
      this.audio.pen();
    }
  }

  flip(delta: number): void {
    if (this.phoneOut) {
      this.pressPhone(delta > 0 ? 'down' : 'up');
      return;
    }
    if (this.practice && (this.practice.step !== 'flip' || this.paper.current + delta < 0 || this.paper.current + delta > 1)) return;
    if (this.interactive && !this.session.breathingHeld && this.session.gaze.state === GazeState.Paper) this.paper.flip(delta, this.session);
  }

  notify(message: string): void {
    this.inputHint = message;
    this.hintLeft = 3;
  }

  private showCaption(message: string, seconds = 3): void {
    this.caption.textContent = message;
    this.captionLeft = seconds;
  }

  /** Enter 按下 / 松开：按满 SUBMIT_HOLD_SECONDS 才交卷。 */
  setSubmitHeld(held: boolean): void {
    if (!held) this.submitHold = 0;
    if (held && !this.practice && !this.session.enoughFilled) {
      this.showCaption(this.table.get('ui.keys.minimum'));
      return;
    }
    this.submitHeld = held && this.interactive && !this.warning && (!this.practice || this.practice.step === 'submit');
  }

  // ---- 每帧 ----

  update(dt: number): void {
    if (this.paused || this.runComplete) return;
    dt = Math.min(dt, 0.1);
    if (this.death) {
      this.updateDeath(dt);
      return;
    }

    const s = this.session;
    if (s.calledBack) {
      this.events.clear();
      if (this.callElapsed === 0) {
        this.audio.callBack();
        this.showCaption(this.table.get('ui.phone.connect'));
      }
      const previous = this.callElapsed;
      this.callElapsed += dt;
      if (previous < 1.4 && this.callElapsed >= 1.4 && s.score >= 6) {
        const reply = this.table.get('ui.phone.voice');
        this.phone.connected = true;
        this.showCaption(reply);
        this.audio.reply(reply);
      }
      this.present(dt);
      if (this.callElapsed >= 2.8) this.advance(s.finish());
      return;
    }
    this.syncLook();
    const out = this.phoneOut;
    this.teacher.faceWorld(this.face);
    const lookingAtPage = s.patrol?.whitePageOpen &&
      this.view.isAimingAt(this.teacher.pagePosition, TEACHER_EYE_TOLERANCE_DEG);
    s.setLookingAtTeacher(s.gaze.state === GazeState.LookingAround && !s.patrol?.outOfSight &&
      (lookingAtPage || this.view.isAimingAt(this.face, this.practice ? 27 : TEACHER_EYE_TOLERANCE_DEG)));
    s.teacherInView = (!!this.practice || s.letters.count >= 6) && !s.patrol?.outOfSight && this.teacher.inView(this.view.camera);
    const aim = this.anomaly.spot !== null && this.view.isAimingAt(this.anomaly.spot, STARE_TOLERANCE_DEG);
    s.gaze.setAimingAtAnomaly(s.gaze.state === GazeState.LookingAround && aim);

    const canSubmit = !this.warning && !s.breathingHeld && this.submitHeld && this.interactive && s.gaze.state === GazeState.Paper;
    this.submitHold = canSubmit ? this.submitHold + dt : Math.max(0, this.submitHold - dt * 3);
    if (this.submitHold >= SUBMIT_HOLD_SECONDS) {
      this.submitHold = 0;
      this.submitHeld = false;
      if (this.practice) {
        this.finishPractice();
        return;
      }
      s.submit();
    }

    this.events.clear();
    if (this.practice) {
      this.practice.lookingAtBoard = this.view.facingDesk && this.view.pitchDeg <= PaperExitDeg;
      this.practice.tick(dt, s, this.paper.current, this.events);
    } else {
      s.tick(dt, this.events);
    }
    // 先结算目击，再根据最终开合状态发声。同帧开合也只能触发一次强制收机。
    const forcedClose = this.events.caught || (this.practice && out && !s.phoneOut);
    if (forcedClose || this.wasPhoneOut !== s.phoneOut) {
      this.wasPhoneOut = s.phoneOut;
      this.view.setPhoneOut(s.phoneOut);
      if (forcedClose) {
        this.paper.onPhoneToggle(false, s);
        this.audio.forcedClose();
      } else if (!s.gaze.isDead) this.audio.flip(s.phoneOut);
    }
    this.handleEvents();
    if (s.finalChoice && !this.finalAnnounced) {
      this.finalAnnounced = true;
      this.showCaption(this.table.get('ui.phone.final'));
      this.audio.pageTurn(this.face.x, this.face.z);
    }
    const l = s.letters;
    if (!this.practice && l.isOpen && !l.answer && l.progress >= .79 && this.buzzed !== l.count) {
      this.buzzed = l.count;
      this.audio.vibrate(true);
    }
    if (s.inputLocked || this.practice || this.gentle || s.gaze.isDead) this.haunting.hide();
    else this.haunting.update(dt, s.rollCall, this.events.call === 'marked');
    this.updateCatch(this.events.caught ? 0 : dt);
    this.present(dt);

    if (s.phase === SessionPhase.Died && s.death) this.startDeath(s.death);
    else if (s.phase === SessionPhase.Submitted) this.advance(s.finish());
  }

  private pointedKey(): PhoneKey | null {
    if (this.pointer === null) return null;
    if (this.pointer) return this.phone.keyAt(this.scene, this.pointer.x, this.pointer.y);
    const canvas = this.scene.getEngine().getRenderingCanvas();
    return canvas ? this.phone.keyAt(this.scene, canvas.clientWidth / 2, canvas.clientHeight / 2) : null;
  }

  private handleEvents(): void {
    const e = this.events;
    const layout = this.room.layout;
    const patrol = this.session.patrol;
    for (const p of e.patrol) {
      switch (p.kind) {
        case PatrolEventKind.Footstep:
          if (p.x < layout.hallWallX) this.audio.hallStep(p.x, p.z);
          else this.audio.footstep(p.x, p.z, !!patrol?.onPlatform, patrol?.state === PatrolState.Investigating ? 1.3 : 1);
          break;
        case PatrolEventKind.Sleeve:
          this.audio.sleeve(p.x, p.z);
          break;
        case PatrolEventKind.Register:
          this.audio.closeRegister(p.x, p.z);
          break;
        case PatrolEventKind.Window:
          this.audio.windowFrame(layout.hallWallX, p.z);
          break;
        case PatrolEventKind.Door:
          this.audio.doorLatch(layout.hallWallX, p.z);
          break;
        case PatrolEventKind.Glass:
          this.audio.rainGlass(p.x, p.z);
          break;
        case PatrolEventKind.PageTurn:
          this.audio.pageTurn(p.x, p.z);
          break;
        case PatrolEventKind.Noticed:
        case PatrolEventKind.Heard:
          this.audio.hmm(this.face.x, this.face.y, this.face.z);
          break;
        case PatrolEventKind.Caught:
          this.startCatch();
          break;
        case PatrolEventKind.GlareStart:
          this.view.forceLook(null);
          this.view.resetToPaper();
          break;
        case PatrolEventKind.WriteName:
          this.audio.pen();
          break;
        case PatrolEventKind.GlareEnd:
          this.audio.closeRegister(p.x, p.z);
          break;
        default:
          break;
      }
    }
    for (const ph of e.phone) {
      switch (ph.kind) {
        case PhoneEventKind.Key:
          if (ph.key) {
            this.audio.key(ph.key, ph.audible);
            this.phone.press(ph.key);
          }
          break;
        case PhoneEventKind.Ring:
          this.audio.ring();
          this.phone.notify(false);
          break;
        case PhoneEventKind.SilentArrival:
          this.audio.vibrate();
          this.phone.notify(true);
          if (this.session.letters.count === 3) this.audio.droppedLatch();
          if (this.session.letters.count === 6) this.room.hallDark = true;
          if (!this.gentle && !this.practice) {
            const count = this.session.letters.count;
            const eye = this.room.eye;
            if (count === 4 || count === 7) this.audio.pageTurn(eye.x + (count === 4 ? 1 : -1),eye.z+.3);
            if (count === 5) this.audio.behind(eye);
            if (count === 8) {
              const text = this.table.get('ui.phone.strange');
              this.audio.reply(text);
              this.showCaption(text, 3);
            }
          }
          if (!this.phoneOut && !this.gentle) this.view.kick(0.3, 0, 0);
          break;
        case PhoneEventKind.SearchDone:
        case PhoneEventKind.Sent:
          this.audio.searchDone(ph.audible);
          break;
        case PhoneEventKind.Denied:
        case PhoneEventKind.BatteryLow:
        case PhoneEventKind.BatteryDead:
          this.audio.denied(ph.audible);
          break;
        default:
          break;
      }
    }
    for (const cue of e.broadcasts) {
      const text = formatTemplate(this.table.get(cue.key), cue.arg);
      this.audio.broadcast(text);
      if (!this.audio.broadcastCaption) this.showCaption(text, CAPTION_SECONDS);
    }
    const alert = this.warning;
    if (alert && alert !== this.lastCue) {
      // 早按或从上一轮一直按住的 F 需要重新按下。本轮里转回桌面则可以直接续按。
      this.session.breathingHeld = false;
      this.submitHold = 0;
      this.submitHeld = false;
      if (this.practice && alert.kind === 'call') {
        this.room.ringAlarm();
        this.audio.knock(this.room.desk.x, this.room.desk.z, .45);
      }
    }
    this.lastCue = alert;
    if (e.call === 'knock') {
      this.room.ringAlarm();
      this.audio.knock(this.room.desk.x, this.room.desk.z, this.gentle ? .38 : .68);
    }
    if (e.call === 'marked' && !this.gentle && !this.dying && !this.session.gaze.isDead) {
      this.audio.sting(0.55);
      this.view.kick(0.62, 0.4, .8);
    }
    if (e.defended || e.failed) {
      if (e.defended) this.audio.pen();
      this.captionLeft = 0;
    }
    // 记名：她在记录本上写你的名字 —— 一阵笔尖声，画面边缘红一下。
    if (e.gaze.includes(TickResult.Recorded)) {
      this.paper.draw(this.session);
      if (!e.caught) this.audio.pen();
      this.pulse('#8a0000', 0.3);
    }
  }

  private pulse(color: string, level: number): void {
    this.flashColor = color;
    this.flashLevel = Math.max(this.flashLevel, level);
  }

  // ---- 被抓：黑一下 → 她已经站在你身边 → 镜头被扭到她脸上 + 惊吓音 → 回到卷子，她盯着你 ----

  private startCatch(): void {
    if (this.gentle || this.session.gaze.isDead) {
      this.view.forceLook(null);
      this.view.resetToPaper();
      this.submitHold = 0;
      return;
    }
    this.caught = { elapsed: 0, stung: false };
    this.closeLean = this.solveCloseLean();
    this.audio.whoosh();
    this.lights = 0;
    this.submitHold = 0;
  }

  /** 弯腰越深脸越低：二分出让她的脸刚好比你视线高一点的那个弯腰量。 */
  private solveCloseLean(): number {
    const p = this.session.patrol;
    if (!p) return 1;
    const eye = this.room.eye;
    const pose = this.pose;
    pose.x = p.x;
    pose.z = p.z;
    pose.y = p.onPlatform ? this.room.layout.platformHeight : 0;
    pose.brace = pose.carry = pose.inspect = pose.lower = pose.pages = pose.bookYaw = pose.press = 0;
    pose.outside = false;
    pose.bodyYaw = pose.lookYaw = yawTo(p.x, p.z, eye.x, eye.z);
    pose.speed = 0;
    pose.reading = false;
    pose.rage = 1;
    pose.scare = false;
    pose.lookPitch = 0.15;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 12; i++) {
      pose.lean = (lo + hi) / 2;
      this.teacher.update(0, pose, true);
      this.teacher.faceWorld(this.face);
      if (this.face.y > eye.y + CLOSE_FACE_RISE) lo = pose.lean;
      else hi = pose.lean;
    }
    return (lo + hi) / 2;
  }

  private updateCatch(dt: number): void {
    const c = this.caught;
    if (this.gentle && c) {
      this.caught = null;
      this.view.forceLook(null);
      this.view.resetToPaper();
    }
    if (!c || this.gentle) {
      this.lights += (1 - this.lights) * (1 - Math.exp(-dt * 8));
      return;
    }
    c.elapsed += dt;
    if (c.elapsed < BLACKOUT_SECONDS) {
      this.lights = 0;
      return;
    }
    this.teacher.faceWorld(this.face);
    if (!c.stung) {
      c.stung = true;
      this.audio.sting(0.85, 0);
      this.pulse('#b00000', 0.55);
      this.view.kick(1, 1, 1);
      this.flicker = 0.7;
    }
    this.lights = this.flicker > 0 ? 0.55 + 0.45 * Math.random() : 1;
    if (this.session.patrol?.state === PatrolState.Caught) {
      this.view.forceLook(this.face);
    } else {
      this.view.forceLook(null);
      this.caught = null;
    }
  }

  // ---- 画面、声音 ----

  private present(dt: number): void {
    const s = this.session;
    const p = s.patrol;
    const L = this.room.layout;
    const eye = this.room.eye;
    const pose = this.pose;
    const close = p !== null && (p.state === PatrolState.Caught || p.state === PatrolState.Glaring);
    // Glaring keeps the same rage value after the forced close-up ends.
    pose.cover = this.room.hallDark;
    pose.scare = !this.gentle && !!this.caught?.stung && p?.state === PatrolState.Caught;
    if (p) {
      pose.x = p.x;
      pose.z = p.z;
      pose.y = p.onPlatform ? L.platformHeight : 0;
      pose.bodyYaw = p.bodyYaw;
      pose.lookYaw = close ? yawTo(p.x, p.z, eye.x, eye.z) : p.lookYaw;
      pose.speed = s.finalChoice ? 0 : p.speed;
      pose.reading = s.finalChoice || p.reading;
      pose.rage = this.gentle ? 0 : p.rage;
      pose.outside = p.inHall || p.atRainWindow;
      pose.brace = p.bracing;
      pose.inspect = p.checkingWindow ? p.bracing : Number(p.inspecting);
      pose.lower = p.loweringBook;
      pose.pages = p.openingBook;
      pose.bookYaw = wrapAngle(yawTo(p.x, p.z, eye.x, eye.z) - p.bodyYaw);
      pose.press = p.busy ? Math.min(1, p.stateTime / .24) : Number(p.state === PatrolState.Glaring);
      pose.carry = p.atRainWindow ? .04 : p.inHall ? .88 : p.inspecting ? .98 : .37;
      pose.lean = close && !this.gentle ? this.closeLean : p.atRainWindow ? .13 :
        p.checkingWindow ? .12 * p.bracing + .17 * p.turning : .11 * p.turning;
      const eyeOnYou = close || p.watchingPlayer || p.state === PatrolState.Alert || p.state === PatrolState.Investigating;
      const faceDistance = Math.max(0.2, Math.hypot(eye.x - this.face.x, eye.z - this.face.z));
      pose.lookPitch = eyeOnYou ? Math.atan2(this.face.y - (close ? eye.y : L.phoneScreen.y), faceDistance) :
        p.reading ? .25 : p.atRainWindow ? .14 : .12 + .09 * p.turning;
    } else {
      pose.x = L.teacherPost.x;
      pose.z = L.teacherPost.z;
      pose.y = L.platformHeight;
    }
    const hidden = !!p?.outOfSight || (this.gentle && p?.state === PatrolState.Caught);
    if (this.teacher.root.isEnabled() === hidden) this.teacher.setVisible(!hidden);
    this.teacher.update(dt, pose);
    this.paper.shadeFromTeacher(pose.x, pose.z, (p?.windowShade ?? 0) * (this.room.hallDark ? .38 : 1), dt, p?.turning);

    this.flicker = Math.max(0, this.flicker - dt);
    const anomaly = s.gaze.activeGaze === GazeKind.Anomaly;
    const warning = this.warning;
    const calling = !!warning;
    // Ease down the room lights instead of popping a face into view at the first sound.
    const target = warning ? .62 + .38 * (1 - warning.remaining / warning.duration) : 0;
    this.tension += (target - this.tension) * (1 - Math.exp(-dt * 3.1));
    const lights = this.lights * (1 - this.tension * (this.gentle ? .27 : .61));
    this.teacher.setWindowLight(lights);
    const eerie = !this.practice && !this.gentle;
    this.room.setStory(eerie ? s.letters.count : 0);
    if (!eerie || s.inputLocked || s.gaze.isDead || anomaly) this.paperHaunting.hide();
    else this.paperHaunting.update(dt,s.letters.count,s.gaze.state === GazeState.Paper,s.rollCall,this.run.roundSeed);
    this.anomaly.update(dt, s.gaze);
    this.room.update(dt, {
      wallClockMinutes: s.clock.wallClockMinutes(s.context.clockOffset),
      lights,
      stare: close ? 1 : anomaly ? 0 : Math.min(1, this.tension * 1.45),
      anomalySpot: this.anomaly.spot,
      eye,
      teacher: pose,
      rainCurtain: p?.rainCurtain,
      rainPrint: p?.rainPrint,
    });

    const suspicion = p?.suspicion ?? 0;
    const rage = this.gentle ? 0 : p?.rage ?? 0;
    const watched = p?.watchingPlayer ?? false;
    this.view.practiceTarget = this.practice?.showingWindow ? this.face : null;
    this.view.update(dt, s.gaze, { watched, suspicion, rage });
    this.paper.updatePencil(dt, s);
    this.paper.setSubmitProgress(this.submitHold / SUBMIT_HOLD_SECONDS);

    const out = this.phoneOut;
    this.hitDelay -= dt;
    if (!out) this.hoverKey = null;
    if (this.hitDelay <= 0) {
      if (out) this.hoverKey = this.pointedKey();
      this.paper.setHover(!out && this.pointer ? this.paperHit() : null, s);
      this.hitDelay = 1 / 45;
    }
    this.phone.update(dt, s, out, this.hoverKey, eerie);

    const pressure = watched && s.gaze.state !== GazeState.Paper ? 0.35 : 0;
    // Keep Web Audio automation independent of the screen's refresh rate.
    this.audioDt += dt;
    if (this.audioDt >= 1 / 40) {
      this.audio.update(this.audioDt, {
        listener: this.view.camera.position,
        forward: this.view.forward(),
        up: this.view.up(),
        heartbeat: Math.min(1, (calling ? .75 : 0) + suspicion * 1.2 + pressure + rage),
        breath: s.breathingHeld ? 0 : s.gaze.exposure,
        anomaly,
        story: this.practice ? -1 : s.letters.count,
        warning: calling,
        lights,
        rage,
      });
      this.audioDt = 0;
    }
    this.presentOverlay(dt);
  }

  private presentOverlay(dt: number): void {
    this.hintLeft = Math.max(0, this.hintLeft - dt);
    if (!this.hintLeft) this.inputHint = '';
    const broadcast = this.audio.broadcastCaption;
    if (broadcast && broadcast !== this.lastBroadcast) this.showCaption(broadcast, CAPTION_SECONDS);
    this.lastBroadcast = broadcast;
    this.flashLevel = Math.max(0, this.flashLevel - dt * 1.3);
    if (this.flashLevel || this.flash.style.opacity !== '0') {
      this.flash.style.background = this.flashColor;
      this.flash.style.opacity = String(this.gentle ? 0 : this.flashLevel);
    }
    // 暂停后可能从句首重播，念完之前保留当前字幕。其他提示和主动清屏仍按原计时。
    const keepVoice = broadcast && this.captionLeft > 0 && this.caption.textContent === broadcast;
    this.captionLeft = Math.max(keepVoice ? 1 : 0, this.captionLeft - dt);
    const opacity = this.warning || this.practice ? '0' : String(Math.min(1, this.captionLeft));
    if (this.caption.style.opacity !== opacity) this.caption.style.opacity = opacity;
  }

  // ---- 重考时逐步撤掉冲击、白闪和声音，最后切到讲台。 ----

  private startDeath(p: DeathPresentation): void {
    this.death = { presentation: p, elapsed: 0, duration: Math.max(1.6, p.leadInSilenceSeconds + p.postDeathDwellSeconds + 1.2), stung: false };
    this.haunting.hide();
    this.caption.style.opacity = '0';
    this.audio.silence(p.leadInSilenceSeconds);
    this.paperHaunting.hide();
    this.view.setPhoneOut(false);
    this.teacher.setVisible(false);
    this.caught = null;
    this.view.forceLook(null);
    this.submitHold = 0;
  }

  private updateDeath(dt: number): void {
    const d = this.death!;
    const p = d.presentation;
    d.elapsed += dt;
    const after = d.elapsed - p.leadInSilenceSeconds;
    const camera = this.view.camera;
    const cam = camera.position;
    const silent = p.stingerVolume === 0;
    this.view.update(dt, this.session.gaze, { watched: false, suspicion: 0, rage: 0 });
    if (p.eventless) {
      cam.set(0,1.79,-3.98);
      camera.rotation.set(.15,0,0);
      this.ledger.setEnabled(true);
      this.room.hallDark = false;
      this.room.setStory(0);
    } else if (!this.gentle && p.deathOrdinal === 1) {
      camera.rotation.x = Math.min(.17, Math.max(-.17, camera.rotation.x));
    } else if (!this.gentle) {
      camera.rotation.set(0, p.deathOrdinal === 3 && after >= 0 ? 0 : Math.PI, 0);
    }
    camera.getViewMatrix(true);
    const fwd = this.view.forward();

    if (!this.gentle && p.faceAppears && !p.eventless && after >= 0) {
      const rush = Math.min(1, after / 0.22);
      const near = 1.1 + (0.22 - 1.1) * p.cameraRush;
      const distance = silent ? .67 : p.cameraRush ? 1.1 + (near - 1.1) * rush : .52;
      const pose = this.pose;
      pose.rage = silent ? 0 : 1;
      pose.scare = !silent;
      pose.lean = silent ? .18 : .45;
      pose.brace = pose.carry = pose.inspect = pose.lower = pose.pages = pose.bookYaw = pose.press = 0;
      pose.outside = false;
      pose.speed = 0;
      pose.reading = false;
      pose.bodyYaw = Math.atan2(-fwd.x, -fwd.z);
      pose.lookYaw = pose.bodyYaw;
      pose.lookPitch = Math.asin(Math.max(-1, Math.min(1, fwd.y)));
      this.teacher.update(dt, pose);
      this.teacher.placeFaceAt(cam.add(fwd.scale(distance)));
      this.teacher.setVisible(true);
    } else if (p.eventless || this.gentle) {
      this.teacher.setVisible(false);
    }
    if (!this.gentle && !silent && !d.stung && after >= p.audioDelaySeconds) {
      d.stung = true;
      this.audio.sting(p.stingerVolume, p.stingerMuffle);
      this.view.kick(0.8, 0.6, 1);
    }

    const flash = this.gentle || p.eventless ? 0 : after >= 0 ? p.flashIntensity * Math.exp(-after * 6) : 0;
    const dark = Math.min(1, Math.max(0, after - p.postDeathDwellSeconds) / 0.8);
    const blackout = !this.gentle && p.deathOrdinal === 2 && after < 0;
    this.flash.style.background = flash > dark ? '#fff' : '#000';
    this.flash.style.opacity = String(blackout ? 1 : Math.max(flash, dark));
    this.room.update(dt, {
      wallClockMinutes: this.session.clock.wallClockMinutes(this.session.context.clockOffset),
      lights: this.gentle ? .75 : blackout ? 0 : 1,
      stare: p.eventless || this.gentle ? 0 : 1,
      eye: cam,
    });
    this.phone.update(dt, this.session, false, null);
    this.paper.setSubmitProgress(0);
    if (d.elapsed < d.duration) return;

    this.death = null;
    this.flashLevel = 0;
    this.flash.style.opacity = '0';
    this.advance(this.session.finish());
  }

  private advance(next: RunTransition): void {
    if (next === RunTransition.RunComplete) {
      this.audio.clearSpeech();
      this.runComplete = true;
      return;
    }
    this.beginSession();
  }

  get teacherWatching(): boolean {
    return this.session.patrol?.watchingPlayer ?? this.session.gaze.activeGaze === GazeKind.Teacher;
  }

  get dying(): boolean {
    return this.death !== null;
  }
}
