import { Vector3 } from '../babylon';
import { DEFENSE_HOLD_SECONDS, GazeState, PatrolState, type StringTable } from '../core';
import type { ExamController } from './examController';
import type { Practice } from './practice';

const el = (id:string) => document.getElementById(id)!;
const change = (node:HTMLElement, value:string) => {
  if (node.textContent !== value) node.textContent = value;
};
function show(node:HTMLElement, visible:boolean) {
  if (node.hidden === visible) node.hidden = !visible;
}

export class ExamHud {
  fullAnomalyHints = false;
  private firstAnomaly: ExamController['warning'] = null;
  private root = el('in-game');
  private badge = el('live-badge');
  private filled = document.createElement('span');
  private marks = Array.from(this.badge.querySelectorAll('i'));
  private coach = el('coach');
  private windowCue = document.createElement('div');
  private projected = new Vector3();
  private warning = el('threat');
  private notice = el('defense-feedback');
  private keys = el('guide-keys');
  private hold = this.warning.querySelector<HTMLElement>('.ruler i')!;
  private holdKey = this.warning.querySelector<HTMLElement>('kbd')!;
  private ruler = this.coach.querySelector<HTMLElement>('.ruler i')!;
  private lastStatus = '';
  private lastStep = '';
  private resultTime = 0;
  private introLeft = 0;
  private previousSession: ExamController['session'] | null = null;
  private refresh = 0;

  constructor(private table:StringTable) {
    this.badge.prepend(this.filled);
    this.windowCue.id = 'window-cue';
    this.windowCue.hidden = true;
    this.root.prepend(this.windowCue);
    this.set('practice-label', 'practice.tag');
    this.set('step-tip','practice.keys');
    this.set('live-marks','defense.marks');
  }
  private set(id:string,key:string) {
    change(el(id), this.table.get('ui.'+key));
  }

  update(game:ExamController, dt:number) {
    const live = !game.paused && !game.runComplete && !game.dying && !game.session.calledBack;
    show(this.root,live);
    if (!live) return;
    const s=game.session;
    const warning=game.warning;
    const practice=game.practice;
    if(this.previousSession!==s) {
      if (this.previousSession?.run !== s.run) this.firstAnomaly = null;
      this.previousSession=s;
      this.lastStatus=this.lastStep='';
      this.resultTime=this.refresh=0;
      this.introLeft=practice ? 0 : 4;
    }
    const event = game.events;
    const result = event.failed ? 'failed' : event.defended === 'call' ? 'safe' : '';
    if (result) {
      this.notice.className=result;
      this.set('defense-feedback',event.failed === 'call' ? 'defense.missed' : 'defense.'+result);
      this.resultTime=result==='safe' ? .9 : 2.45;
    }
    this.refresh-=dt;
    this.resultTime-=dt;
    this.introLeft=Math.max(0,this.introLeft-dt);
    const status = (warning?.kind ?? '') + (practice?.step ?? '') + result + (s.breathingHeld ? 'F' : '') + s.gaze.state;
    if (this.refresh>0 && status===this.lastStatus) return;
    this.lastStatus=status;
    this.refresh=1/24;
    show(this.warning,!!warning);
    show(this.coach,!!practice);
    this.guideWindow(game);
    show(this.badge,!practice && !warning);
    show(this.notice,!practice && !warning && !s.finalChoice && !game.inCatch && this.resultTime>0);
    const glare = s.patrol?.state === PatrolState.Glaring;
    const cue = glare ? 'keys.wait' :
      s.letters.pausedRow !== null ? (s.patrol?.loweringBook ? 'keys.saved_wait' : 'keys.saved') :
      s.recognizedBook && s.patrol?.loweringBook && game.phoneOut ? 'keys.hide' :
      s.recognizedBook && s.patrol?.whitePageOpen ? 'keys.pages' : this.introLeft > 0 ? 'practice.live' : '';
    const controls = s.breathingHeld || game.submitProgress>0 || s.finalChoice || s.clock.inListening || !!game.inputHint || !!cue;
    show(this.keys,controls && !practice && !warning && !game.inCatch);
    if(practice) this.instruct(game,practice);
    if(warning) {
      const held = s.breathingHeld && !game.phoneOut && s.gaze.state===GazeState.Paper;
      const anomaly = warning.kind==='anomaly';
      const staring = anomaly && s.gaze.state===GazeState.LookingAround && s.gaze.isAimingAtAnomaly;
      const progress = staring ? s.gaze.anomalyRepelProgress : warning.progress;
      const time = Math.max(0,warning.remaining);
      const needed = Math.max(0, (staring ? s.gaze.anomalyStareSeconds : DEFENSE_HOLD_SECONDS) * (1-progress));
      const canStare = anomaly && time >= s.gaze.anomalyStareSeconds * (1-s.gaze.anomalyRepelProgress);
      const late = !warning.canFinishBreath && !canStare;
      this.set('threat-name', 'defense.'+warning.kind);
      show(this.holdKey, warning.canFinishBreath && (!anomaly || s.breathingHeld || game.needsDefenseRelease));
      if (anomaly) this.firstAnomaly ??= warning;
      if (late) this.set('threat-act','defense.late');
      else if (staring) this.set('threat-act','defense.staring');
      else if (!warning.canFinishBreath) this.set('threat-act','defense.stare_only');
      else if (game.needsDefenseRelease) this.set('threat-act','defense.repress');
      else if (anomaly && !s.breathingHeld) {
        const explain = this.fullAnomalyHints || warning === this.firstAnomaly || time <= 2.6;
        this.set('threat-act', explain ? 'defense.choice' : 'defense.find');
      } else {
        const turn = game.view.deskTurn;
        const lower = s.breathingHeld ? 'defense.keep_lowering' : 'defense.lower';
        this.set('threat-act', game.phoneOut ? 'defense.close' : turn ? 'defense.'+turn :
          s.gaze.state === GazeState.LookingAround ? lower : held ? 'defense.holding' : 'defense.act');
      }
      change(el('threat-left'),time.toFixed(1)+'s');
      change(el('threat-meter'),Math.min(99, Math.floor(100*progress))+'%');
      this.hold.style.transform='scaleX('+progress+')';
      this.warning.classList.toggle('holding',!late && (held || staring));
      this.warning.classList.toggle('late',late);
      this.warning.classList.toggle('urgent',time<=needed+1);
      return;
    }
    if (practice) return;
    const time = Math.ceil(s.clock.remainingGameSeconds);
    change(this.filled, this.table.get('ui.menu.answered')+' '+s.filled+'/'+s.questions.length+'   · ');
    change(el('live-time'),Math.floor(time/60)+':'+String(time%60).padStart(2,'0'));
    this.marks.forEach((n,i)=>n.classList.toggle('ink', i<s.gaze.timesRecorded));
    if (!controls) return;
    const key = s.breathingHeld ? 'release' : game.submitProgress>0 ? 'submit' :
      s.finalChoice ? (game.phoneOut ? 'callback' : 'final') : s.clock.inListening ? 'listen' : 'input';
    this.keys.classList.toggle('attention',key==='listen'||s.finalChoice||!!cue);
    if (key==='submit') {
      change(this.keys,this.table.get('ui.keys.submit')+'  '+Math.floor(game.submitProgress*100)+'%');
    } else if (key==='input' && cue==='practice.live' && game.inputHint) {
      change(this.keys,this.table.get('ui.practice.live')+' '+game.inputHint);
    } else if (key==='input' && cue) this.set('guide-keys',cue);
    else if (key==='input') change(this.keys,game.inputHint);
    else this.set('guide-keys','keys.'+key);
  }

  private guideWindow(game:ExamController) {
    const { practiceTarget, camera } = game.view;
    const cue = this.windowCue;
    if (!practiceTarget || !game.session.teacherInView) {
      show(cue,false);
      return;
    }
    // 用视口百分比定位，画质切换或动态降分辨率时标记仍跟随老师。
    const { x, y, z } = Vector3.TransformCoordinatesToRef(practiceTarget, camera.getTransformationMatrix(), this.projected);
    const visible = z < 1 && Math.abs(x) <= 1 && Math.abs(y) <= 1;
    show(cue,visible);
    if (visible) {
      cue.style.left = (1+x)*50 + '%';
      cue.style.top = (1-y)*50 + '%';
    }
  }

  private instruct(game:ExamController, p:Practice) {
    const state = p.step;
    let prompt: string = state;
    if (state === 'answer' || state === 'flip') {
      if (game.phoneOut) prompt = 'review';
      else if (state === 'answer' && game.session.questions[0].selected >= 0) prompt = 'correct';
      else if (state === 'flip' && game.paper.current === 0) prompt = 'edit';
    } else if (state === 'turn' && p.late) prompt = 'late';
    else if (state === 'pages' && !game.phoneOut) prompt = 'reopen';
    else if (state === 'pages' && game.session.letters.row === 1) prompt = 'partial';
    else if (state === 'watch' && p.expired) prompt = 'expired';
    else if (state === 'watch' && game.session.observingTeacher) prompt = 'observe';
    const drag = document.pointerLockElement === null;
    const release = state==='submit' && game.session.breathingHeld;
    const direction = game.practiceDirection;
    const tag=[prompt,drag,p.retry,release,direction].join('/');
    if (tag!==this.lastStep) {
      this.lastStep=tag;
      const t=(name:string)=>this.table.get('ui.practice.'+name);
      change(el('step-no'),String(p.index).padStart(2,'0')+' / '+p.count);
      this.ruler.style.transform='scaleX('+p.index/p.count+')';
      this.set('step-title','practice.'+prompt);
      const key = direction ? {left:'←',right:'→',up:'↑',down:'↓'}[direction] : release ? 'F ↑' : t(prompt+'.key');
      change(el('step-key'),key);
      const hint = direction ? (p.showingWindow ? 'adjust.' : 'center.')+direction : release ? 'release' :
        p.looking && drag ? state+'.drag' : state==='defend' && p.retry ? 'retry' : prompt+'.hint';
      change(el('step-copy'),t(hint));
    }
    if(state==='submit' && !release) {
      change(el('step-title'),this.table.get('ui.practice.submit')+'  '+Math.floor(game.submitProgress*100)+'%');
    }
  }
}
