import { DEFENSE_HOLD_SECONDS, GazeState, PhoneScreen, type StringTable } from '../core';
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
  private root = el('in-game');
  private badge = el('live-badge');
  private marks = Array.from(this.badge.querySelectorAll('i'));
  private coach = el('coach');
  private warning = el('threat');
  private notice = el('defense-feedback');
  private keys = el('guide-keys');
  private hold = this.warning.querySelector<HTMLElement>('.ruler i')!;
  private ruler = this.coach.querySelector<HTMLElement>('.ruler i')!;
  private lastStatus = '';
  private lastStep = '';
  private resultTime = 0;
  private previousSession: ExamController['session'] | null = null;
  private refresh = 0;

  constructor(private table:StringTable) {
    this.set('practice-label', 'practice.tag');
    this.set('step-tip','practice.keys');
    this.set('live-marks','defense.marks');
  }
  private set(id:string,key:string) {
    change(el(id), this.table.get('ui.'+key));
  }

  update(game:ExamController, dt:number) {
    const live = !game.paused && !game.runComplete && !game.dying;
    show(this.root,live);
    if (!live) return;
    const s=game.session;
    const warning=game.warning;
    const practice=game.practice;
    if(this.previousSession!==s) {
      this.previousSession=s;
      this.lastStatus=this.lastStep='';
      this.resultTime=this.refresh=0;
    }
    const event = game.events;
    const result = event.defended ? 'safe' : event.failed ? 'failed' : '';
    if (result) {
      this.notice.className=result;
      this.set('defense-feedback','defense.'+result);
      this.resultTime=2.45;
    }
    this.refresh-=dt;
    this.resultTime-=dt;
    const status = (warning?.kind ?? '') + (practice?.step ?? '') + result + (s.breathingHeld ? 'F' : '') + s.gaze.state;
    if (this.refresh>0 && status===this.lastStatus) return;
    this.lastStatus=status;
    this.refresh=1/24;
    show(this.warning,!!warning);
    show(this.coach,!!practice);
    show(this.badge,!practice && !warning);
    show(this.notice,!practice && !warning && this.resultTime>0);
    show(this.keys,!practice && !warning && this.resultTime<=0 && !game.inCatch);
    if(practice) this.instruct(game,practice);
    if(warning) {
      const held = s.breathingHeld;
      const time = Math.max(0,warning.remaining);
      const needed = Math.max(0, DEFENSE_HOLD_SECONDS * (1-warning.progress));
      this.set('threat-name', 'defense.'+warning.kind);
      this.set('threat-act',held?'defense.holding':'defense.act');
      change(el('threat-left'),time.toFixed(1)+'s');
      change(el('threat-meter'),Math.min(99, Math.floor(100*warning.progress))+'%');
      this.hold.style.transform='scaleX('+warning.progress+')';
      this.warning.classList.toggle('holding',held);
      this.warning.classList.toggle('urgent',time<=needed+1);
      return;
    }
    if (practice) return;
    const time = Math.ceil(s.clock.remainingGameSeconds);
    change(el('live-time'),Math.floor(time/60)+':'+String(time%60).padStart(2,'0'));
    this.marks.forEach((n,i)=>n.classList.toggle('ink', i<s.gaze.timesRecorded));
    const key = s.breathingHeld ? 'release' : game.submitProgress>0 ? 'submit' :
      s.clock.inListening ? 'listen' : (s.patrol?.suspicion ?? 0)>.4 ? 'caution' :
      s.patrol?.state==='glaring' ? 'wait' : game.phoneOut ? 'phone' :
      s.gaze.state===GazeState.LookingAround ? 'look' : 'paper';
    this.keys.classList.toggle('attention',key==='caution'||key==='listen'||key==='wait');
    if (key==='submit') {
      change(this.keys,this.table.get('ui.keys.submit')+'  '+Math.floor(game.submitProgress*100)+'%');
    } else this.set('guide-keys','keys.'+key);
  }

  private instruct(game:ExamController, p:Practice) {
    const phone=game.session.phone;
    const step = p.step;
    const state = step==='code' && phone.screen===PhoneScreen.Searching ? 'wait'
      : step==='code' && phone.input.length===4 ? 'confirm' : step;
    const drag = document.pointerLockElement === null;
    const release = step==='submit' && game.session.breathingHeld;
    const tag=[state,p.wrong,drag,phone.input,p.retry,release].join('/');
    if (tag!==this.lastStep) {
      this.lastStep=tag;
      const t=(name:string)=>this.table.get('ui.practice.'+name);
      change(el('step-no'),String(p.index).padStart(2,'0')+' / '+p.count);
      this.ruler.style.transform='scaleX('+p.index/p.count+')';
      this.set('step-title','practice.'+state);
      const key = release ? 'F ↑' : state==='code' ? phone.codeFor(game.paper.current) : t(state+'.key');
      change(el('step-key'),key);
      const hint = release ? 'release' : p.wrong ? 'wrong' :
        p.looking && drag ? 'drag' : step==='defend' && p.retry ? 'retry' : state+'.hint';
      change(el('step-copy'),t(hint).replace('{code}',phone.codeFor(game.paper.current)));
    }
    if(step==='submit' && !release) {
      change(el('step-title'),this.table.get('ui.practice.submit')+'  '+Math.floor(game.submitProgress*100)+'%');
    }
  }
}
