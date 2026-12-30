#!/usr/bin/env node
/**
 * 无头冒烟：起 dev server → 用本机 Chrome 真跑一遍流程 → 断言没有运行时报错。
 *
 * 为什么需要它：Vitest 那 106 条全在 `src/core`（纯逻辑，不开浏览器）。
 * 呈现层改一行（教室、试卷、手机、镜头）都没有任何自动化守着 ——
 * 之前那次「无头 Chromium 全流程通过」是手跑的，跑完就没了。
 * 这个脚本把它固化成一条命令：`npm run smoke`。
 *
 * 零依赖：Node 18+ 自带 WebSocket（这里用 Node 24），Chrome 自带 CDP。
 * 它不替代真人测试（好不好玩只有人能答），只保证「打得开、不报错、流程走得通」。
 *
 * 环境变量：
 *   CHROME_BIN   指定 Chrome 可执行文件（默认 macOS 的 Google Chrome）
 *   SMOKE_HEADED=1  不带头跑（看得到画面，用来排查）
 *   SMOKE_URL=https://…  改测一个已经发出去的地址（不构建、不起本地服务）
 *   SMOKE_KEEP_PROFILE=1  保留本次独立的 Chrome 临时目录，便于检查
 */
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME_BIN ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const HEADED = process.env.SMOKE_HEADED === '1';
const DEV_PORT = 5199;
const CDP_PORT = Number(process.env.SMOKE_CDP_PORT || 9333);
// ?debug 是生产构建里打开调试钩子的开关（见 src/main.ts 的 wantsDebug）。
// SMOKE_URL 给了就用它（线上地址），否则构建本地产物自己起服务。
const REMOTE = (process.env.SMOKE_URL ?? '').replace(/\/$/, '');
const URL_ = `${REMOTE || `http://127.0.0.1:${DEV_PORT}`}/?seed=4242&debug=1${process.env.BENCH_GPU ? '&renderer=webgpu' : ''}`;
const VITE_BIN = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? '  — ' + detail : ''}`);
  return ok;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Advance only the receiving timer in deterministic ending fixtures. The
// opening scenario below exercises the same sequence with real frame timing.
function fillRows(g, count, wrong=false, defend=true) {
  const s=g.session;
  for(let i=0;i<count;i++){
    g.togglePhone();
    s.letters.tick(2.6);
    const choice='ABCD'.indexOf(s.letters.answer);
    if(choice<0) throw new Error('No answer received on row '+(i+1));
    g.togglePhone();
    g.select((choice+Number(wrong))%4);
    g.update(.05);
    if(defend && s.rollCall.due(s.filled)){
      for(let j=0;j<125 && !s.rollCall.active;j++)g.update(.1);
      if(!s.rollCall.active)throw new Error('Queued call never started on row '+(i+1));
      g.setDefense(true);
      for(let j=0;j<20;j++)g.update(.1);
      g.setDefense(false);
    }
  }
}

/** 轮询直到 fn() 为真或超时。 */
async function until(what, fn, ms = 30000, step = 150) {
  const t0 = Date.now();
  for (;;) {
    if (await fn()) return true;
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + what);
    await sleep(step);
  }
}

async function httpJson(path) {
  const r = await fetch(`http://127.0.0.1:${CDP_PORT}${path}`);
  return r.json();
}

class Cdp {
  constructor(ws) { this.ws = ws; this.seq = 0; this.pending = new Map(); this.listeners = []; }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('cdp connect failed')), { once: true });
    });
    const c = new Cdp(ws);
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id !== undefined) {
        const p = c.pending.get(msg.id);
        if (p) { c.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
        return;
      }
      for (const l of c.listeners) l(msg);
    });
    return c;
  }
  on(fn) { this.listeners.push(fn); }
  send(method, params = {}, sessionId) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  close() { this.ws.close(); }
}

const problems = [];   // 控制台 error / 未捕获异常
let vite, chrome, cdp, chromeProfile;

async function main() {
  console.log('Night exam · headless smoke (npm run smoke)\n');

  // SMOKE_URL 指向一个已经发出去的地址（比如 GitHub Pages）时，不构建也不起本地服务，
  // 直接把它当被测对象 —— 「上传成功」和「能玩」是两件事，这一步量的就是后者。
  if (REMOTE) {
    console.log(`[1/5] skipping build, testing remote ${REMOTE}`);
  } else {
    console.log('[1/5] build + preview');
    // 冒烟跑的是**构建产物**，不是 dev server：分块路径、base、压缩，
    // 以及「同一个 Babylon 模块被拆成两份实例」这类问题，只有产物上才看得见。
    await new Promise((resolve, reject) => {
      const b = spawn(process.execPath, [process.env.npm_execpath ?? join(process.execPath, '..', 'node_modules/npm/bin/npm-cli.js'), 'run', 'build'], { stdio: ['ignore', 'inherit', 'inherit'] });
      b.on('error', reject);
      b.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('npm run build failed, exit ' + code))));
    });
    // 直接跑本地 vite 的入口，不经 npx：npx 会再套一层进程，
    // kill 掉 npx 之后孙进程还占着端口，第二次跑就起不来了。
    // --host 127.0.0.1 也不能省：vite 默认只绑 localhost，本机上会解析成 ::1，
    // 脚本去连 127.0.0.1 就会直接超时（这个坑真踩过一次）。
    vite = spawn(process.execPath, [VITE_BIN, 'preview', '--host', '127.0.0.1', '--port', String(DEV_PORT), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
    vite.stderr.on('data', (b) => { const s = String(b); if (!/VITE_CONFIG_NATIVE/.test(s)) process.stderr.write('[vite] ' + s); });
    await until('preview server', async () => {
      try { return (await fetch(`http://127.0.0.1:${DEV_PORT}/`)).ok; } catch { return false; }
    }, 60000);
  }

  console.log('[2/5] launching Chrome');
  chromeProfile = mkdtempSync(join(tmpdir(), 'aplus-smoke-'));
  const args = [
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${chromeProfile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    // 无头里没有真 GPU，得显式允许软件 WebGL（Chrome 120+ 的开关名）。
    // 不要再叠 --use-gl=angle / --use-angle=swiftshader：本机实测那反而打出一堆 EGL 报错，
    // 而不加它 WebGL2 照样可用。
    '--enable-unsafe-swiftshader',
    // 页面不可见时 Chrome 会节流 rAF，那样游戏就「不动」了。
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    process.env.BENCH_4K ? '--window-size=3862,2258' : (process.env.BENCH || process.env.SMOKE_SHOTS) ? '--window-size=1942,1178' : '--window-size=960,600',
    ...(HEADED ? [] : ['--headless=new']),
    'about:blank',
  ];
  chrome = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  chrome.stderr.on('data', (b) => { const s = String(b); if (/ERROR|FATAL/.test(s) && !/DevTools listening/.test(s)) process.stderr.write('[chrome] ' + s); });

  await until('cdp http', async () => { try { return !!(await httpJson('/json/version')).webSocketDebuggerUrl; } catch { return false; } }, 30000);
  const { webSocketDebuggerUrl } = await httpJson('/json/version');
  cdp = await Cdp.connect(webSocketDebuggerUrl);

  // Allow the browser's certificate verifier to initialize before TLS requests in a fresh profile.
  if (REMOTE.startsWith('https://')) await sleep(6000);
  const { targetId } = await cdp.send('Target.createTarget', { url: URL_ });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const ev = (method, params) => cdp.send(method, params, sessionId);

  cdp.on((msg) => {
    if (msg.method === 'Runtime.exceptionThrown') {
      problems.push('uncaught: ' + (msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text ?? '?'));
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      problems.push('console.error: ' + (msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' '));
    } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
      problems.push('log: ' + msg.params.entry.text);
    } else if (msg.method === 'Network.responseReceived' && (msg.params?.response?.status ?? 0) >= 400) {
      // 浏览器日志里只说「404」不带 URL，那等于没说 —— 所以自己再记一份。
      problems.push('http ' + msg.params.response.status + ': ' + msg.params.response.url);
    }
  });
  await ev('Runtime.enable');
  await ev('Log.enable');
  await ev('Network.enable');

  async function evaluate(expression) {
    const r = await ev('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval threw: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text) + '\n  expr: ' + expression);
    return r.result.value;
  }

  async function capture(name) {
    if (!process.env.SMOKE_SHOTS) return;
    const shot = await ev('Page.captureScreenshot', {format: 'jpeg', quality: 92});
    writeFileSync(join(tmpdir(), 'aplus-' + name + '.jpg'), Buffer.from(shot.data, 'base64'));
  }

  console.log('[3/5] waiting for the game to boot');
  // 先问引擎，再等 controller：controller 的构造里就会用到引擎扩展，
  // 如果引擎是假的，它会在那儿抛，而那时 __aplus 还没挂上 —— 就查不到根因了。
  await until('window.__engine', () => evaluate('!!window.__engine'), 60000);
  const engineName = await evaluate('window.__engine.getClassName()');
  check('Babylon gave us a real engine, not NullEngine', engineName !== 'NullEngine', engineName);
  await until('window.__aplus', () => evaluate('!!window.__aplus'), 90000);
  // 注意：**不要**在游戏画布上调 getContext —— 那会先替 Babylon 抢出一个默认属性的上下文，
  // 而浏览器不会给同一个画布第二个上下文，Babylon 随后拿到的就是这个缺 stencil 的，
  // EngineFactory 于是**静默**退回 NullEngine：画面全黑，却一条报错都没有。
  // 想知道 WebGL 在不在，用另一个一次性画布去问。
  const webgl2 = await evaluate('(() => { const c = document.createElement("canvas"); return !!c.getContext("webgl2"); })()');
  check('headless WebGL2 is available', webgl2 === true);
  const size = await evaluate('(() => { const c = document.getElementById("game"); return c.width + "x" + c.height; })()');
  check('game canvas has a non-zero size', !/^(0|1)x/.test(size), size);
  check('no errors during boot', problems.length === 0, problems.join(' | '));
  await evaluate(`window.fillRows=(${fillRows.toString()});true`);

  if (!process.env.BENCH) {
    const down = (code) => ev('Input.dispatchKeyEvent',{type:'keyDown', code});
    const up = (code) => ev('Input.dispatchKeyEvent',{type:'keyUp', code});
    const tap = async code => { await down(code); await up(code); };
    const step = name => until('practice: '+name, () => evaluate('window.__aplus.practice?.step==='+JSON.stringify(name)), 16000);
    await capture('menu');
    check('first visit explains the practice option', await evaluate('document.getElementById("gate").textContent===window.__aplus.table.get("ui.menu.train")'));
    await tap('KeyH');
    await sleep(300); await capture('manual');
    check('manual opens from the keyboard',await evaluate('document.querySelectorAll("#hint.open h3").length===4'));
    check('the manual saves full anomaly guidance independently from scare mode',await evaluate(`(()=>{
      const input=document.getElementById('always-anomaly-help'), mode=localStorage.getItem('night.scare');
      if(!input || input.checked)return false;
      input.click();
      const on=localStorage.getItem('night.anomalyHints')==='full';
      input.click();
      return on && localStorage.getItem('night.anomalyHints')==='auto' && mode===localStorage.getItem('night.scare');
    })()`));
    await tap('Escape');
    // 主动模拟浏览器拒绝指针锁定，在无头模式下也能验证真实的拖动和点击路径。
    const startDragging = () => evaluate(`(()=>{
      const canvas=document.getElementById('game'), request=canvas.requestPointerLock;
      canvas.requestPointerLock=()=>Promise.reject(new Error('pointer lock unavailable'));
      document.getElementById('gate').click();
      canvas.requestPointerLock=request;
      return true;
    })()`);
    await startDragging();
    await until('started guided rehearsal',()=>evaluate('!window.__aplus.paused && window.__aplus.practice?.step==="raise"'),5000);
    await sleep(300); await capture('practice');
    // 走浏览器的指针事件链，直接调用 look 或合成 mousemove 会漏掉被取消的 pointerdown。
    const drag = async (x, y, dx, dy) => {
      await ev('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await ev('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await ev('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x+dx, y: y+dy, button: 'left', buttons: 1 });
      await ev('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x+dx, y: y+dy, button: 'left', buttons: 0, clickCount: 1 });
    };
    await drag(400, 340, 210, 0);
    await until('sideways drag only asks for recentering',()=>evaluate('window.__aplus.practice.step==="raise" && document.getElementById("step-key").textContent==="←"'),3000);
    await drag(610, 340, -210, -218);
    await step('lower');
    check('a short drag levels the view', await evaluate('Math.abs(window.__aplus.view.pitchDeg)<1'));
    await drag(400, 122, 0, 218);
    await step('open');
    check('left drag raises and lowers the view without pointer lock',await evaluate('!document.pointerLockElement && window.__aplus.session.gaze.state==="paper"'));
    await tap('Space'); await step('watch');
    const letter = await evaluate('window.__aplus.session.letters.answer');
    check('practice received its first letter',/^[A-D]$/.test(letter));
    await sleep(160); await capture('practice-phone');
    await tap('KeyH');
    check('H pauses the practice before the first turn',await evaluate(`window.__aplus.paused &&
      window.__aplus.practice.step==='watch' && document.getElementById('hint').classList.contains('open')`));
    await tap('KeyH');
    await startDragging();
    await until('resume at the same window',()=>evaluate('!window.__aplus.paused && window.__aplus.practice.step==="watch"'));
    await drag(650, 340, -500, -218);
    await until('guide turns back from the wrong side',()=>evaluate('window.__aplus.practiceDirection==="right" && document.getElementById("step-key").textContent==="→"'),3000);
    await drag(150, 122, 500, 0);
    await drag(200, 240, 385, -22);
    await step('pages');
    check('the rehearsal points at the window and magnifies the book',await evaluate('!document.getElementById("window-cue").hidden && window.__aplus.view.camera.fov<.9'));
    check('the first demo opens white pages while the shoulder stays turned away',
      await evaluate('window.__aplus.session.patrol.openingBook>.95 && !window.__aplus.session.patrol.loweringBook && window.__aplus.teacher.pages.isVisible'));
    await capture('practice-other');
    await tap('KeyS'); await step('pause');
    check('the second practice letter waits halfway', await evaluate('window.__aplus.session.canKeepLetter && window.__aplus.session.letters.row===1'));
    await tap('Space'); await step('resume');
    await tap('Space'); await step('receive');
    check('reopening resumes the original preview',await evaluate('window.__aplus.session.letters.resuming'));
    await step('close');
    check('turning to the hall leaves the phone in the lap', await evaluate(`(()=>{
      const g=window.__aplus;
      return g.phoneOut && g.session.gaze.state==='looking_around' && g.phone.root.parent.name==='phone.lap' &&
        g.phone.cuff.isVisible && g.session.patrol.checkingWindow && g.session.patrol.loweringBook>.8 && !g.session.gaze.timesRecorded;
    })()`));
    await capture('practice-window');
    await tap('Space'); await step('return');
    check('closing removes the cuff light without lowering the camera',await evaluate('!window.__aplus.phoneOut && !window.__aplus.phone.cuff.isVisible && window.__aplus.view.pitchDeg<0'));
    await drag(585, 100, -385, 240);
    await step('answer');
    check('the window guide clears on return to the desk',await evaluate('document.getElementById("window-cue").hidden && !window.__aplus.view.practiceTarget'));
    const wrong = ('ABCD'.indexOf(letter) + 1) % 4;
    await tap('Digit'+(wrong + 1));
    check('wrong pencil mark stays on the first practice row',
      await evaluate(`window.__aplus.practice.step==='answer' && !window.__aplus.paper.current && window.__aplus.session.questions[0].selected===${wrong}`));
    await tap('Space');
    check('the first letter can be reviewed without another delivery',await evaluate('window.__aplus.session.letters.answer')===letter &&
      await evaluate('window.__aplus.session.letters.count===2'));
    await tap('Space');
    await ev('Input.dispatchKeyEvent',{type:'keyDown', code:'Key'+letter, key:letter, modifiers:8});
    await up('Key'+letter); await step('flip');
    check('shifted practice answer moves the pencil to the next empty row',
      await evaluate('window.__aplus.session.questions[0].isCorrect && window.__aplus.paper.current===1'));
    await step('defend');
    check('a quick glance between frames interrupts a held breath', await evaluate(`(()=>{
      const g=window.__aplus;
      g.setDefense(true);
      for(let i=0;i<4;i++)g.update(.1);
      const progress=g.warning.progress;
      g.look(0,-470);g.look(0,470);
      const reset=g.warning.progress===0;
      g.setDefense(false);
      return progress>0 && reset;
    })()`));
    await down('KeyF'); await sleep(430); await up('KeyF');
    check('releasing early resets the defense',await evaluate('window.__aplus.warning?.progress===0'));
    await evaluate('for(let i=0;i<90;i++) window.__aplus.update(.1); true');
    check('rehearsal retries with a frozen exam clock and no marks',await evaluate('window.__aplus.practice.retry && !window.__aplus.session.clock.gameSeconds && !window.__aplus.session.gaze.timesRecorded'));
    await down('KeyF'); await sleep(780); await capture('drill');
    await step('submit'); await up('KeyF');
    await down('Enter');
    await until('real paper',()=>evaluate('!window.__aplus.practice'),5000);
    await up('Enter');
    check('the objective survives the first broadcast',await evaluate('!document.getElementById("guide-keys").hidden && document.getElementById("guide-keys").textContent===window.__aplus.table.get("ui.practice.live")'));
    check('real exam restores phone, answers and time',await evaluate('(()=>{ const g=window.__aplus;return !g.runComplete && !g.paused && !g.session.letters.count && !g.session.filled && g.session.clock.gameSeconds<5; })()'));
    await evaluate('window.__aplus.startPractice();true');
    await tap('KeyG');
    check('skipping practice also restores a fresh exam',await evaluate('!window.__aplus.practice && !window.__aplus.session.filled && !window.__aplus.session.letters.count'));
    check('dragging does not mark the card, clicking uses the pointer even off center',await evaluate(`(async()=>{
      const g=window.__aplus, canvas=document.getElementById('game');
      if(!canvas.classList.contains('drag'))return false;
      const x=canvas.clientWidth/2+canvas.clientHeight*.175, y=canvas.clientHeight*.20;
      const mouse=(name,buttons,dx=0,dy=0)=>canvas.dispatchEvent(new MouseEvent(name,{button:0,buttons,clientX:x,clientY:y,movementX:dx,movementY:dy,bubbles:true}));
      g.restartRun(4242);
      g.togglePhone();g.session.letters.tick(2.5);g.togglePhone();
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const hit=g.paper.hitTest(x,y);
      if(hit?.row!==0 || hit?.choice!==3 || g.paper.hitTestAtCenter()?.row===0)return false;
      const pitch=g.view.pitchDeg;
      mouse('mousedown',1);mouse('mousemove',1,0,-48);
      const turned=g.view.pitchDeg<pitch-3;
      mouse('mousemove',1,0,48);mouse('mouseup',0);
      if(!turned || g.session.filled)return false;
      mouse('mousedown',1);mouse('mouseup',0);
      return g.session.questions[0].selected===3 && g.paper.current===1;
    })()`));
    check('number keys, uppercase keys, shortcuts and a held-open phone respect the active row',await evaluate(`(()=>{
      const g=window.__aplus;
      const key=(code,value,extra={})=>window.dispatchEvent(new KeyboardEvent('keydown',{code,key:value,...extra}));
      g.restartRun(4242);
      g.togglePhone();g.session.letters.tick(2.5);
      key('KeyD','D');key('Digit4','4');
      if(g.session.filled)return false;
      g.togglePhone();
      key('KeyA','a',{ctrlKey:true});key('KeyB','b',{isComposing:true});
      g.look(0,-485);key('Digit3','3');
      if(g.session.filled)return false;
      g.look(0,485);key('Digit3','3');
      if(g.session.questions[0].selected!==2 || g.paper.current!==1)return false;
      key('KeyW','w');key('KeyB','b',{repeat:true});
      if(g.session.questions[0].selected!==2 || g.paper.current!==0)return false;
      key('Numpad1','1');
      if(g.session.questions[0].selected!==0)return false;
      key('KeyW','w');key('KeyD','D');
      return g.session.questions[0].selected===3 && g.session.filled===1;
    })()`));
    check('the pencil waits on 04 through message 05 and taps only after looking back', await evaluate(`(()=>{
      const g=window.__aplus;
      g.restartRun(1);
      const {paper,session:s}=g;
      g.flip(3);
      const tip=paper.pencil.position.y;
      g.togglePhone();s.letters.tick(2.5);
      g.flip(1);s.letters.tick(2.5);
      if(s.letters.row!==4 || !s.letters.answer || paper.current!==3 || paper.pencil.position.y!==tip)return false;
      g.look(0,-480);g.togglePhone();
      for(let i=0;i<8;i++)g.update(.1);
      if(paper.accentLeft || !paper.returning || paper.current!==3)return false;
      g.look(0,480);g.update(.05);
      if(paper.accentLeft<.5 || paper.returning || paper.pencil.isPickable)return false;
      g.flip(1);g.select(2);
      return s.questions[3].selected===-1 && s.questions[4].selected===2 && paper.current===5 &&
        !paper.accentLeft && paper.pencil.position.y<tip;
    })()`));
    await evaluate('window.__aplus.restartRun(4242); true;');
  }
  // 无头里 requestPointerLock 不可靠，所以直接解除暂停（指针锁本身是浏览器行为，不是游戏逻辑）。
  await evaluate('document.getElementById("gate-bar").style.display = "none"; window.__aplus.audio.unlock(); window.__aplus.paused = false; true;');
  await until('session running', () => evaluate('window.__aplus.session.phase === "running"'), 15000);
  check('session is running', true);

  check('Shen GLB changes expression and lowers the register in the cover pose',await evaluate(`(()=>{
    const g=window.__aplus,t=g.teacher,scene=g.view.camera.getScene();
    const face=scene.getMeshByName('shen.portrait'),book=scene.getMeshByName('shen.register');
    if(!face || !book || !scene.getMeshByName('shen.trim')?.skeleton)return false;
    const pose={...g.pose,reading:false,scare:false,speed:0,inspect:0,press:0,brace:0,lower:0,pages:0,outside:false,rage:0};
    try {
      t.update(0,{...pose,cover:false},true);
      const smile=face.getVerticesData('position').slice();
      const lifted=book.computeWorldMatrix(true).m[13];
      t.update(0,{...pose,cover:true},true);
      const cold=face.getVerticesData('position');
      return lifted-book.computeWorldMatrix(true).m[13]>.25 && cold.every(Number.isFinite) &&
        cold.some((v,i)=>smile[i]-v>.003) && t.faceWorld().asArray().every(Number.isFinite);
    } finally { t.update(0,g.pose,true); }
  })()`));
  check('hair and dress move with the proctor', await evaluate('["shen.dress","shen.hair","shen.filaments"].every(n=>window.__aplus.teacher.root.getChildMeshes().some(m=>m.name===n && m.skeleton?.bones.length>=17 && m.getTotalVertices()>1000))'));
  check('hair layers have finite geometry and normalized bone weights',await evaluate(`(()=>{
    const scene=window.__aplus.view.camera.getScene();
    return ['shen.hair','shen.filaments'].every(name=>{
      const mesh=scene.getMeshByName(name), count=mesh?.getTotalVertices();
      if(!count)return false;
      for(const kind of ['position','normal']){
        const values=mesh.getVerticesData(kind);
        if(values?.length!==3*count || !values.every(Number.isFinite))return false;
      }
      const w=mesh.getVerticesData('matricesWeights');
      if(w?.length!==4*count || !w.every(v=>v>=0 && v<=1))return false;
      for(let i=0;i<w.length;i+=4){
        if(Math.abs(w[i]+w[i+1]+w[i+2]+w[i+3]-1)>1e-5)return false;
      }
      return true;
    });
  })()`));
  check('hair cards have varying unit tangents and per-lock offsets',await evaluate(`(()=>{
    const scene=window.__aplus.view.camera.getScene();
    return ['shen.hair','shen.filaments'].every(name=>{
      const mesh=scene.getMeshByName(name), flow=mesh?.getVerticesData('hairFlow');
      if(!flow?.length || flow.length!==4*mesh.getTotalVertices() || !flow.every(Number.isFinite))return false;
      let min=1,max=0,curves=false;
      for(let i=0;i<flow.length;i+=4){
        const x=flow[i],y=flow[i+1],z=flow[i+2],offset=flow[i+3];
        if(Math.abs(x*x+y*y+z*z-1)>1e-4 || offset<0 || offset>1)return false;
        if(x*flow[0]+y*flow[1]+z*flow[2]<.95)curves=true;
        min=Math.min(min,offset);
        max=Math.max(max,offset);
      }
      return curves && max-min>.01;
    });
  })()`));
  check('portrait has depth and a ready skin texture',await evaluate(`(()=>{
    const face=window.__aplus.view.camera.getScene().getMeshByName('shen.portrait');
    if(!face?.material.diffuseTexture?.isReady() || !face.parent)return false;
    const extent=face.getBoundingInfo().boundingBox.extendSize;
    return extent.x>.05 && extent.y>.09 && extent.z>.085;
  })()`));
  check('hair ends settle independently after a turn',await evaluate(`(()=>{
    const g=window.__aplus, teacher=g.teacher;
    const rig=g.view.camera.getScene().getMeshByName('shen.hair').skeleton;
    const ends=['endsL','endsR'].map(name=>rig.bones.find(b=>b.name===name));
    const p={...g.pose,speed:0,reading:false,bodyYaw:0,lookYaw:0};
    try {
      teacher.update(0,p,true);
      p.lookYaw=.7;
      teacher.update(.1,p);
      const early=ends.map(b=>b.getLocalMatrix().m[8]);
      for(let i=0;i<45;i++)teacher.update(.05,p);
      return Math.abs(early[0]-early[1])>.001 &&
        ends.every((b,i)=>Math.abs(early[i])>.015 && Math.abs(b.getLocalMatrix().m[8])<.002);
    } finally {teacher.update(0,g.pose,true);}
  })()`));
  check('window light and face bounce stay on separate surfaces',await evaluate(`(()=>{
    const scene=window.__aplus.view.camera.getScene();
    return ['shen.hair','shen.filaments','shen.dress','shen.portrait'].every(name=>{
      const mesh=scene.getMeshByName(name), face=name==='shen.portrait';
      const lights=mesh.lightSources.map(l=>l.name);
      return lights.length<=mesh.material.maxSimultaneousLights &&
        lights.includes('shen.window')===!face && lights.includes('shen.bounce')===face;
    });
  })()`));
  check('class shares body and head geometry', await evaluate('(()=>{const s=window.__aplus.room.students; return s.length>10 && s[1].head.sourceMesh===s[0].head && s[1].body.sourceMesh===s[0].body})()'));
  check('Blender desks instanced', await evaluate('window.__aplus.view.camera.getScene().getMeshByName("SchoolSet").thinInstanceCount>10'));

  if (process.env.BENCH) {
    const info = await cdp.send('SystemInfo.getInfo');
    console.log('Graphics',info.gpu.auxAttributes?.glRenderer);
    if(process.env.BENCH_MODE){
      await evaluate("(()=>{const el=document.querySelector('#graphics');el.value="+JSON.stringify(process.env.BENCH_MODE)+";el.dispatchEvent(new Event('change'));return true;})()");
    }
    await sleep(1500);
    if (process.env.BENCH_RUN) {
      // Sample presented scene frames throughout a continuous look / phone / roll-call sequence.
      const result=await evaluate(`(async()=>{
        const g=window.__aplus,s=g.view.camera.getScene(),e=window.__engine, t=[];
        const start=performance.now();
        let step=-1, calls=0, turns=0;
        window.fillRows(g,2,false,false);
        const watch=s.onAfterRenderObservable.add(()=>{
          const now=performance.now(), sec=(now-start)/1000;
          t.push(now);
          const k=Math.floor(sec);
          if(k===step)return;
          step=k;
          if(k===0 && !g.session.rollCall?.active)return;
          if(g.session.rollCall?.active){
            g.setDefense(true); calls++;
            return;
          }
          g.setDefense(false);
          switch(k%9){
            case 0: if(!g.phoneOut){g.look(0,-420);turns++} break;
            case 1: g.look(300,0);break;
            case 2: g.look(-600,0);break;
            case 3: g.look(300,430);break;
            case 5: if(!g.phoneOut)g.togglePhone();break;
            case 7: if(g.phoneOut)g.togglePhone();break;
          }
        });
        await new Promise(r=>setTimeout(r,36000));
        s.onAfterRenderObservable.remove(watch);
        const delays=t.slice(1).map((v,i)=>v-t[i]);
        const worstAt=(t[delays.indexOf(Math.max(...delays))+1]-start)/1000;
        delays.sort((a,b)=>a-b);
        return {canvas:[e.getRenderWidth(),e.getRenderHeight()],renderer:e.name,
          seconds:((t.at(-1)-t[0])/1000).toFixed(1),frames:t.length,turns,calls,
          fps:+(1000*(t.length-1)/(t.at(-1)-t[0])).toFixed(1),
          p95:+delays[Math.floor(delays.length*.95)]?.toFixed(2),
          p99:+delays[Math.floor(delays.length*.99)]?.toFixed(2),
          slow:delays.filter(v=>v>33.5).length, worstAt:worstAt.toFixed(2), worst:+delays.at(-1).toFixed(1)};
      })()`);
      console.log('run',JSON.stringify(result));
      check('continuous session rendered',result.seconds>35 && result.turns>=2 && result.calls>0 && !problems.length,problems.join(','));
      return;
    }
    const sample = async (name) => {
      const result = await evaluate(`(async () => {
        const g=window.__aplus, s=g.view.camera.getScene(), e=window.__engine, t=[];
        const start=performance.now(),calls=e._drawCalls.current,frame=s.getFrameId();
        const sampled=s.onAfterRenderObservable.add(()=>{
          const ts=performance.now(); if(ts-start>550) t.push(ts);
        });
        while (performance.now()-start < 4200) {
          await new Promise(resolve=>requestAnimationFrame(resolve));
        }
        s.onAfterRenderObservable.remove(sampled);
        const delays=t.slice(1).map((v,i)=>v-t[i]).sort((a,b)=>a-b);
        return {canvas:[e.getRenderWidth(),e.getRenderHeight()], renderer:e.getGlInfo?.().renderer ?? e.name,
          draw:Math.round((e._drawCalls.current-calls)/(s.getFrameId()-frame)), engineFrames:s.getFrameId()-frame, meshes:s.getActiveMeshes().length,
          frames:t.length, fps:+(1000*(t.length-1)/(t.at(-1)-t[0])).toFixed(1),
          p95:+delays[Math.floor(delays.length*.95)]?.toFixed(2), slow:delays.filter(v=>v>33.5).length};
      })()`);
      console.log(name,JSON.stringify(result));
      await capture(name);
    };
    await sample('desk');
    await evaluate('window.__aplus.look(0,-410); true');
    await sample('hall');
    await evaluate('window.__aplus.restartRun(4242);window.__aplus.togglePhone(); true;');
    await sample('mobile');
    await evaluate('window.__aplus.restartRun(4242);window.__aplus.view.setPhoneOut(false);window.__aplus.look(0,-405); true;');
    if (process.env.PROFILE) {
      await evaluate('window.__aplus.room.shadows.getShadowMap().refreshRate=0; true');
      await sample('cached');
      await evaluate('window.__aplus.room.glow.isEnabled=false; window.__aplus.view.pipeline.samples=1; true');
      await sample('noMSAA');
    }
    check('benchmark clean', !problems.length, problems.join(','));
    return;
  }
  const spatialAudio=await evaluate(`(async()=>{
    const g=window.__aplus,l=g.room.layout;
    g.audio.unlock();
    const results={};
    const cues=[['hallStep',l.hallX,l.hallPlayerStop],['doorLatch',l.hallWallX,l.hallDoors[1]],
      ['windowFrame',l.hallWallX,l.hallPlayerStop],['sleeve',-1.6,1.2],
      ['closeRegister',1.6,1.2],['rainGlass',l.outerWindow.x,l.outerWindow.z]];
    for (const [name,x,z] of cues) {
      const ctx=new OfflineAudioContext(2,44100,44100);
      ctx.listener.setPosition(l.playerEye.x,l.eyeHeight,-l.playerEye.z);
      ctx.listener.setOrientation(0,0,1,0,1,0);
      const audio=new g.audio.constructor();
      audio.ctx=ctx;audio.noiseBuffer=g.audio.noiseBuffer;
      audio.breathBus=ctx.createGain();
      audio.sfx=ctx.createGain();audio.sfx.connect(ctx.destination);
      audio[name](x,z);
      const result=await ctx.startRendering();
      const power=[0,1].map(c=>{
        const data=result.getChannelData(c);
        return data.reduce((s,v)=>s+v*v,0);
      });
      results[name]=power;
    }
    return results;
  })()`);
  const soundOK = Object.values(spatialAudio).every(([left,right])=>Number.isFinite(left+right) && left+right>.00001);
  check('all six spatial cues render non-silent, finite audio',soundOK);
  const snap = await evaluate(`(async()=>{
    const g=window.__aplus, ctx=new OfflineAudioContext(1,9600,48000), audio=new g.audio.constructor();
    audio.ctx=ctx; audio.sfx=ctx.createGain(); audio.sfx.connect(ctx.destination);
    audio.noiseBuffer=g.audio.noiseBuffer; audio.breathBus=ctx.createGain();
    audio.forcedClose();
    const samples=(await ctx.startRendering()).getChannelData(0);
    const power=(a,b)=>samples.slice(a*48,b*48).reduce((s,x)=>s+x*x,0)/((b-a)*48);
    return [power(0,40), power(57,59), power(59,94), power(105,150)];
  })()`);
  // Web Audio 的指数包络以非零值收尾。要求尾音功率低于卡扣至少 40 dB。
  check('forced close has a desk impact and a separate latch before the scare',
    snap.every(Number.isFinite) && snap[0]>.0001 && snap[2]>.0001 && snap[2]>snap[1]*100 &&
    snap[3]<snap[2]*.0001, JSON.stringify(snap));
  const breath = await evaluate(`(async()=>{
    const g=window.__aplus,ctx=new OfflineAudioContext(1,48000,48000);
    const audio=new g.audio.constructor(), constant=ctx.createConstantSource();
    audio.ctx=ctx;audio.breathBus=ctx.createGain();
    constant.connect(audio.breathBus).connect(ctx.destination);
    constant.start();
    audio.softenBreath();
    const held=ctx.suspend(.2);
    const rendered=ctx.startRendering();
    await held;audio.softenBreath();await ctx.resume();
    const data=(await rendered).getChannelData(0);
    return [.02,.06,.4,.56,.74,.95].map(t=>data[Math.round(t*48000)]);
  })()`);
  check('breath drops 6 dB, overlapping cues extend the hold and restore the same level',
    breath.every((v,i)=>Math.abs(v-[.75,.5,.5,.5,.75,1][i])<.02),JSON.stringify(breath));
  check('facing the board puts hallway footsteps on the right and the rain pane on the left',
    spatialAudio.hallStep[1]>spatialAudio.hallStep[0] && spatialAudio.rainGlass[0]>spatialAudio.rainGlass[1],
    JSON.stringify({hall:spatialAudio.hallStep,rain:spatialAudio.rainGlass}));
  for (const mode of ['fast','high','auto']) {
    const pass = await evaluate(`(async()=>{
      const el=document.getElementById('graphics');
      el.value="${mode}";el.dispatchEvent(new Event('change'));
      await new Promise(r=>setTimeout(r,200));
      const g=window.__aplus, fx=g.view.pipeline;
      return localStorage.getItem('night.graphics')===el.value && g.room.glow.isEnabled===(el.value!=='fast') &&
        g.room.sun.shadowEnabled===(el.value!=='fast') && !!fx.grainEnabled===(el.value==='high');
    })()`);
    check('render preset '+mode,pass);
    if (!await evaluate('window.__engine.isWebGPU')) {
      const error = await evaluate('window.__engine.getError()');
      check('no WebGL error after switching to '+mode, error===0, String(error));
    }
  }
  check('F3 toggles the frame counter',await evaluate(`(()=>{
    const fps=document.getElementById('fps');
    const key=()=>window.dispatchEvent(new KeyboardEvent('keydown',{code:'F3'}));
    key(); const shown=!fps.hidden; key(); return shown && fps.hidden;
  })()`));
  await sleep(500);
  await capture('paper');
  console.log('[4/5] driving the core loop');
  await evaluate('window.__aplus.restartRun(4242); true;');
  check('unread rows cannot be filled',await evaluate('(()=>{const g=window.__aplus;g.select(1);return g.session.filled===0;})()'));
  await evaluate('window.__aplus.togglePhone(); true;');
  check('space opened the phone', await evaluate('window.__aplus.phoneOut === true'));
  await until('first text message', () => evaluate('window.__aplus.session.letters.storyNumber===1'),12000);
  check('story appears before the answer or receipt',await evaluate('!window.__aplus.session.letters.answer && !window.__aplus.session.letters.count'));
  await capture('phone-preview');
  await until('first full receipt',()=>evaluate('window.__aplus.session.letters.hasRead(0)'),6000);
  await capture('phone');
  check('received answer on phone',await evaluate('/^[A-D]$/.test(window.__aplus.session.letters.answer)'));
  await evaluate('window.__aplus.pressPhone("down"); true;');
  await until('second text message', () => evaluate('window.__aplus.session.letters.hasRead(1)'),12000);
  await evaluate('window.__aplus.togglePhone(); true;');
  check('closing hides the answer', await evaluate('!window.__aplus.phoneOut && !window.__aplus.session.letters.answer'));

  // 翻题 + 作答 + 交卷。
  await ev('Input.dispatchKeyEvent', {type:'keyDown', code:'KeyA', key:'a'});
  await ev('Input.dispatchKeyEvent', {type:'keyDown', code:'KeyA', key:'a', autoRepeat:true});
  await ev('Input.dispatchKeyEvent', {type:'keyUp', code:'KeyA', key:'a'});
  const answered = await evaluate('window.__aplus.session.questions.filter((q) => q.selected >= 0).length');
  check('lowercase a fills one row even on key repeat', answered === 1 && await evaluate('window.__aplus.session.questions[0].selected===0'), answered + ' answered');
  if (await evaluate('!!window.__aplus.session.rollCall')) {
    await ev('Input.dispatchKeyEvent', {type:'keyDown', code:'Numpad2', key:'2', isKeypad:true});
    await ev('Input.dispatchKeyEvent', {type:'keyUp', code:'Numpad2', key:'2', isKeypad:true});
    check('numpad two still selects B',await evaluate('window.__aplus.session.questions[1].selected===1'));
    await until('roll call', () => evaluate('window.__aplus.session.rollCall.active'));
    await sleep(650);
    await capture('warning');
    check('visible advance warning before the ghost',await evaluate('!document.getElementById("threat").hidden && window.__aplus.warning?.kind==="call" && !window.__aplus.haunting.ghost.isEnabled()'));
    await until('warning window has elapsed',()=>evaluate('window.__aplus.session.rollCall.elapsed>3.3'),8000);
    await capture('ghost');
    check('ghost model is visible', await evaluate('window.__aplus.view.camera.getScene().getTransformNodeByName("rollCall").getChildMeshes().some(m => m.isEnabled() && m.getTotalVertices() > 0)'));
    await evaluate('window.__aplus.look(0,-470); window.__aplus.togglePhone(); true');
    await ev('Input.dispatchKeyEvent', {type: 'keyDown', key: 'f', code: 'KeyF'});
    check('F never moves the head or closes the phone', await evaluate('window.__aplus.phoneOut && window.__aplus.view.pitchDeg<0 && !window.__aplus.warning.progress'));
    await ev('Input.dispatchKeyEvent', {type:'keyDown', code:'Space', key:' '});
    await ev('Input.dispatchKeyEvent', {type:'keyUp', code:'Space', key:' '});
    await evaluate('window.__aplus.look(0,470); true');
    await sleep(550);
    check('closed phone and manual look down permit defense', await evaluate('!window.__aplus.phoneOut && !window.__aplus.haunting.ghost.isEnabled() && window.__aplus.warning.progress>0'));
    await capture('holding');
    check('opening and closing between frames resets the call progress',await evaluate(`(()=>{
      const g=window.__aplus;
      if(!g.warning?.progress)return false;
      g.togglePhone();g.togglePhone();
      return !g.warning.progress && !g.phoneOut && g.session.breathingHeld;
    })()`));
    await until('survived roll call', () => evaluate('window.__aplus.session.rollCall.escaped === 1'), 10000);
    await ev('Input.dispatchKeyEvent', {type: 'keyUp', key: 'f', code: 'KeyF'});
    check('held breath avoids mark', await evaluate('window.__aplus.session.gaze.timesRecorded === 0'));
    if (process.env.SMOKE_SHOTS) {
      await evaluate('window.__aplus.look(0, -400); true;');
      await sleep(800);
      await capture('room');
      // Controlled close-ups use the live rig, camera, and the same rush distance as the scare.
      await evaluate(`(() => {
        const g=window.__aplus;
        g.saved=g.update; g.update=()=>{};
        document.getElementById('threat').hidden=true;
        const c=g.view.camera;
        c.rotation.set(0,Math.PI,0); c.fov=1.12;
        for(let i=0;i<50;i++)g.room.update(.06,{wallClockMinutes:0,lights:1,stare:1,eye:c.position});
        return true;
      })()`);
      await sleep(230);
      await capture('stare');
      await evaluate(`(()=>{
        const g=window.__aplus;
        Object.assign(g.pose,{x:0,y:0,z:-.73,bodyYaw:.16,lookYaw:.06,lookPitch:.13,lean:0,reading:false,speed:.48,rage:0});
        g.teacher.setWindowLight(1);
        const c=g.view.camera; g.savedPosition=c.position.clone(); c.position.set(0,1.24,1.7);
        for(let i=0;i<60;i++)g.room.update(.06,{wallClockMinutes:0,lights:1,stare:0,eye:c.position});
        g.teacher.update(.12,g.pose,true); return true;
      })()`);
      await sleep(220); await capture('patrol');
      await evaluate('window.__aplus.pose.reading=true; window.__aplus.teacher.update(0,window.__aplus.pose,true);true');
      await sleep(220); await capture('reading');
      // A reverse angle from the lectern and a look toward the windows.
      // Keep the normal in-game view and the art review angles distinct.
      await evaluate(`(()=>{
        const g=window.__aplus,c=g.view.camera;
        g.caption.style.visibility='hidden';
        c.position.set(0,1.16,-3.1); c.rotation.set(.075,-.2,0); c.fov=.96;
        Object.assign(g.pose,{z:-.84,bodyYaw:Math.PI-.15,lookYaw:Math.PI,reading:false,speed:0});
        g.teacher.update(.12,g.pose,true);return true;
      })()`);
      await sleep(300); await capture('moon');
      await evaluate(`(()=>{
        const c=window.__aplus.view.camera;
        c.position.copyFrom(window.__aplus.savedPosition);
        c.rotation.set(-.09,2.06,0); c.fov=1.12;return true;
      })()`);
      await sleep(300); await capture('windows');
      await evaluate(`(()=>{
        const g=window.__aplus,c=g.view.camera;
        c.position.set(0,1.6,1.7);c.rotation.set(0,Math.PI,0);c.fov=.73;
        Object.assign(g.pose,{z:.96,bodyYaw:-.66,lookYaw:-.66,lookPitch:.09,reading:false});
        g.teacher.update(.1,g.pose,true);return true;
      })()`);
      await sleep(300);await capture('profile');
      // The exposed side of the face from the player's end of the aisle.
      await evaluate(`(()=>{
        const g=window.__aplus,c=g.view.camera;
        c.position.set(0,1.69,1.7);c.rotation.set(0,Math.PI,0);c.fov=.46;
        Object.assign(g.pose,{z:.8,bodyYaw:.5,lookYaw:.5,lookPitch:.095,reading:false,speed:0});
        g.teacher.update(0,g.pose,true);return true;
      })()`);
      await sleep(300);await capture('turn');
      // Reverse portrait at the lectern, with window light on camera right.
      await evaluate(`(()=>{
        const g=window.__aplus,c=g.view.camera;
        c.position.set(0,1.65,-3.1); c.rotation.set(0,0,0); c.fov=.318;
        Object.assign(g.pose,{z:-.84,bodyYaw:Math.PI,lookYaw:Math.PI,lookPitch:.12,reading:false,speed:0});
        g.teacher.update(0,g.pose,true);return true;
      })()`);
      await sleep(300);await capture('apparition');
      if(process.env.SMOKE_MOTION){
        // Record the actual skinned meshes in the engine, without HUD or
        // scare flash. The camera stays fixed while she looks down and up.
        const video=await evaluate(`(async()=>{
          const g=window.__aplus, c=g.view.camera, p={...g.pose};
          const scene=c.getScene(), canvas=scene.getEngine().getRenderingCanvas();
          c.position.set(0,1.59,-3.1);c.fov=.397;
          const stream=canvas.captureStream(30), chunks=[];
          const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:6500000});
          recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
          const stopped=new Promise(resolve=>recorder.onstop=resolve);
          const ease=t=>.5-.5*Math.cos(Math.PI*Math.min(1,Math.max(0,t)));
          const start=performance.now();
          let last=start;
          recorder.start();
          await new Promise(resolve=>{
            const frame=now=>{
              const dt=Math.min(.08,(now-last)*.001), t=(now-start)*.001;
              last=now;
              const glance=ease((t-.3)/1.1)-ease((t-2)/1.05);
              p.bodyYaw=Math.PI+.18*glance;
              p.lookYaw=Math.PI+.61*glance;
              p.reading=t>2.7 && t<3.92;
              p.lookPitch=.12+.13*(ease((t-2.61)/.48)-ease((t-3.88)/.55));
              g.teacher.update(dt,p);
              g.room.update(dt,{wallClockMinutes:0,lights:1,stare:0,eye:c.position});
              if(t<5.5)requestAnimationFrame(frame);else resolve();
            };
            requestAnimationFrame(frame);
          });
          recorder.stop();await stopped;
          stream.getTracks().forEach(track=>track.stop());
          const blob=new Blob(chunks,{type:'video/webm'});
          const player=document.createElement('video');
          const url=URL.createObjectURL(blob);
          player.src=url;player.muted=true;
          await player.play();
          const info=[player.videoWidth,player.videoHeight];
          player.pause();URL.revokeObjectURL(url);
          const reader=new FileReader();
          const data=await new Promise(resolve=>{reader.onload=()=>resolve(reader.result);reader.readAsDataURL(blob)});
          return {data:data.split(',')[1],info};
        })()`);
        const clip=Buffer.from(video.data,'base64');
        check('the hair motion clip decodes',clip.length>4096 && video.info.every(size=>size>0),video.info.join('x'));
        writeFileSync(join(tmpdir(),'aplus-hair.webm'),clip);
      }
      await evaluate(`(()=>{
        const g=window.__aplus,c=g.view.camera;
        c.position.copyFrom(g.savedPosition);c.fov=1.12;return true;
      })()`);
      await evaluate('window.__aplus.caption.style.visibility=""; window.__aplus.view.camera.rotation.set(0,Math.PI,0); true;');
      for (const [name,rage,distance] of [['teacher',0,.68],['rage',1,.22]]) {
        await evaluate(`(() => {
          const g=window.__aplus, c=g.view.camera;
          Object.assign(g.pose,{x:0,y:0,z:0,bodyYaw:0,lookYaw:0,lookPitch:0,lean:${rage}*.45,reading:false,speed:0,rage:${rage},scare:${!!rage}});
          g.teacher.update(0,g.pose,true);
          const target=c.position.clone();target.z-=${distance};g.teacher.placeFaceAt(target);return true;
        })()`);
        await sleep(300);
        await capture(name);
      }
      await evaluate('window.__aplus.update=window.__aplus.saved; true');
    }
  }
    const safeTurn = await evaluate(`(()=>{
      const g=window.__aplus;
      g.restartRun(4242);
      const p=g.session.patrol;
      for(let i=0;i<140 && !p.inspecting;i++)g.update(.05);
      if(!p.inspecting || g.warning)return false;
      g.togglePhone();
      const screen=g.view.camera.getScene().getMeshByName('phone.screen');
      for(let i=0;i<22;i++)g.update(.05);
      const before=screen.computeWorldMatrix(true).getTranslation();
      g.look(0,-475);
      for(let i=0;i<22;i++)g.update(.05);
      const after=screen.computeWorldMatrix(true).getTranslation();
      if(!g.session.letters.hasRead(0) || g.warning || !g.phoneOut || !g.session.patrol.turning ||
          before.subtract(after).length()>.008 || g.session.gaze.state!=='looking_around')return false;
      g.setDefense(true);
      if(g.session.breathingHeld || !g.phoneOut)return false;
      g.togglePhone();
      for(let i=0;i<12;i++)g.update(.05);
      return p.watchingPlayer && !g.warning && !g.inCatch && !g.phoneOut && !g.session.gaze.timesRecorded &&
        g.view.pitchDeg<0 && !g.phone.light.intensity && g.session.questions[0].selected<0;
    })()`);
    check('a turn can be evaded by closing while looking up, with no F timer',safeTurn);
    await evaluate(`(()=>{
      const g=window.__aplus;
      g.restartRun(4242);
      g.session.gaze.injectGaze('anomaly');
      g.update(.05);
      g.togglePhone();
      return true;
    })()`);
    await until('both anomaly defenses are explained',()=>evaluate(`document.getElementById('threat-act').textContent===
      window.__aplus.table.get('ui.defense.choice')`),3000);
    await evaluate(`(()=>{
      const g=window.__aplus;
      const {x,y,z}=g.anomaly.spot.subtract(g.room.eye);
      const yaw=Math.atan2(x,z);
      g.look(Math.atan2(Math.sin(yaw-Math.PI),Math.cos(yaw-Math.PI))/.0022,
        (Math.atan2(-y,Math.hypot(x,z))-g.view.pitchDeg*Math.PI/180)/.0022);
      return true;
    })()`);
    await until('the camera reaches the anomaly',()=>evaluate('window.__aplus.session.gaze.anomalyRepelProgress>.08'),4000);
    check('the anomaly recognizes direct eye contact and stops asking the player to look down',
      await evaluate(`document.getElementById('threat-act').textContent===window.__aplus.table.get('ui.defense.staring') &&
        document.querySelector('#threat-hold kbd').hidden && parseInt(document.getElementById('threat-meter').textContent)>0`));
    await until('the stare repels the anomaly',()=>evaluate('!window.__aplus.warning'),4200);
    check('direct eye contact repels the anomaly without a mark',await evaluate('!window.__aplus.session.gaze.timesRecorded'));
    await until('letter after stare',()=>evaluate('!!window.__aplus.session.letters.answer'),3000);
    check('staring lets a letter arrive and clears the classmates’ reaction',await evaluate(`(()=>{
      const g=window.__aplus;
      g.view.resetToPaper();g.update(.05);
      return g.phoneOut && !!g.session.letters.answer && g.room.glancing.length===0;
    })()`));
    await evaluate(`(()=>{
      const g=window.__aplus;
      g.togglePhone();
      for(let i=0;i<13;i++)g.update(.1);
      g.session.gaze.injectGaze('anomaly');g.update(.05);
      return true;
    })()`);
    await until('a repeat anomaly asks who is watching',()=>evaluate(`document.getElementById('threat-act').textContent===
      window.__aplus.table.get('ui.defense.find')`),3000,50);
    await until('full choices return with enough time to hold F',()=>evaluate(`document.getElementById('threat-act').textContent===
      window.__aplus.table.get('ui.defense.choice')`),5000,50);
    check('the second anomaly still permits the fallback defense',await evaluate(`(()=>{
      const g=window.__aplus, remaining=g.warning.remaining;
      g.setDefense(true);
      for(let i=0;i<19;i++)g.update(.1);
      g.setDefense(false);
      return remaining>1.8 && remaining<=2.6 && !g.warning && !g.session.gaze.timesRecorded;
    })()`));
    const windowStop = await evaluate(`(()=>{
      const g=window.__aplus;
      g.restartRun(4242);
      const s=g.session, p=s.patrol, scene=g.view.camera.getScene();
      const cues=[];
      const hooks=['hallStep','sleeve','closeRegister','windowFrame','doorLatch'];
      const originals=hooks.map(k=>g.audio[k]);
      hooks.forEach((k,i)=>g.audio[k]=function(...args){cues.push([k,...args]);return originals[i].apply(this,args)});
      try {
        for(let i=0;i<1200 && !(p.checkingWindow && p.z>1.4 && p.stateTime>=3.6 && p.loweringBook>.95);i++){
          if(s.warning) {s.setGaze('paper');g.setDefense(true);}
          else g.setDefense(false);
          g.update(.1);
        }
        g.setDefense(false);
        g.look(690,-484);
        g.update(.05);g.update(.05);
        const passage=scene.getMeshByName('hall.glass') && scene.getMeshByName('hall.door.0') &&
          scene.getMeshByName('hall.door.1') && !scene.getMeshByName('corridorGlass');
        const signals=hooks.every(k=>cues.some(cue=>cue[0]===k)) &&
          cues.some(([k,x,z])=>k==='windowFrame' && x===s.layout.hallWallX && z>1.4);
        const ready=!!passage && signals && p.checkingWindow && p.bracing>.95 && !p.watchingPlayer &&
          g.pose.lean>0 && !s.warning && !g.inCatch && !s.gaze.timesRecorded &&
          scene.transformNodes.filter(n=>n.name==='proctor').length===1;
        g.saved=g.update;g.update=()=>{};
        return {ready,signals,brace:p.bracing,z:p.z,time:p.stateTime};
      } finally {hooks.forEach((k,i)=>g.audio[k]=originals[i]);}
    })()`);
    check('one actor pauses behind real glass with positional footsteps, latch, sleeve, book and frame cues',windowStop.ready,JSON.stringify(windowStop));
    if(process.env.SMOKE_SHOTS){
      await sleep(290);await capture('window');
      await evaluate(`(()=>{
        const g=window.__aplus;g.room.hallDark=true;
        for(let i=0;i<14;i++)g.present(.08);
        return true;
      })()`);
      await sleep(250);await capture('window-dark');
      await evaluate(`(()=>{
        const g=window.__aplus;g.look(-690,484);g.togglePhone();
        for(let i=0;i<15;i++)g.present(.08);
        return true;
      })()`);
      await sleep(250);await capture('window-phone');
      await evaluate('window.__aplus.togglePhone();window.__aplus.look(690,-484);true');
    }
    check('even with hall lights off the already focused teacher catches an opened phone immediately',await evaluate(`(()=>{
      const g=window.__aplus,s=g.session,p=s.patrol;
      g.update=g.saved; g.room.hallDark=true;
      for(let i=0;i<21 && !p.watchingPlayer;i++)g.update(.05);
      if(!p.inHall || !p.watchingPlayer || s.warning)return false;
      g.togglePhone();
      const opened=g.phoneOut;
      g.update(.05);
      return opened && !g.phoneOut && g.inCatch && s.gaze.timesRecorded===1 && p.catches===1 &&
        p.x===s.layout.besidePlayer.x && !s.warning;
    })()`));
    check('the latch plays once, the pen writes under glare, and the heel follows release',await evaluate(`(()=>{
      const g=window.__aplus, audio=g.audio;
      const cues=[], names=['flip','forcedClose','whoosh','sting','pen','closeRegister','footstep'];
      const originals=names.map(k=>audio[k]);
      names.forEach(k=>audio[k]=()=>cues.push(k));
      try {
        for(const gentle of [true,false]){
          g.gentle=gentle;
          g.restartRun(4242);
          const p=g.session.patrol;
          for(let i=0;i<80 && !p.watchingPlayer;i++)g.update(.1);
          if(!p.watchingPlayer)return false;
          cues.length=0;
          g.togglePhone();
          if(!gentle)g.togglePhone();
          g.update(.1);
          if(g.phoneOut || cues[0]!=='forcedClose' || cues.includes('sting'))return false;
          for(let i=0;i<60 && !cues.includes('pen');i++)g.update(.1);
          if(g.pose.press!==1 || !p.watchingPlayer || !cues.includes('pen') || cues.includes('closeRegister'))return false;
          for(let i=0;i<12 && p.watchingPlayer;i++)g.update(.1);
          if(p.watchingPlayer || g.pose.press || cues.at(-1)!=='closeRegister')return false;
          g.update(.1);
          const expected=gentle?'forcedClose,pen,closeRegister,footstep':'forcedClose,whoosh,sting,pen,closeRegister,footstep';
          if(cues.join(',')!==expected)return false;
        }
        return true;
      } finally {g.gentle=false;names.forEach((k,i)=>audio[k]=originals[i]);}
    })()`));
    check('preview and rereading never replay vibration, the dropped latch or the blackout',await evaluate(`(()=>{
      const g=window.__aplus;
      g.restartRun(1);
      const s=g.session,a=g.audio,vibrate=a.vibrate,latch=a.droppedLatch;
      let buzzes=0,previews=0,drops=0;
      a.vibrate=soft=>soft ? previews++ : buzzes++;
      a.droppedLatch=()=>drops++;
      const advance=n=>{for(let i=0;i<n;i++)g.update(.1)};
      const received=row=>{s.letters.open(row);s.letters.tick(2.5);s.letters.close()};
      try {
        received(0);received(1);
        g.paper.current=8;g.togglePhone();advance(5);
        if(s.letters.storyNumber!==3 || s.letters.answer || drops || buzzes || previews)return false;
        for(let i=0;i<16 && !s.letters.answer;i++)advance(1);
        if(!s.letters.answer || drops!==1 || buzzes!==1 || previews!==1 || !g.phone.buzzing)return false;
        g.flip(1);g.flip(-1);advance(3);g.togglePhone();
        if(drops!==1 || buzzes!==1 || g.phone.buzzing)return false;
        received(2);received(3);
        g.paper.current=6;g.togglePhone();advance(5);
        if(s.letters.storyNumber!==6 || s.letters.answer || g.room.hallDark)return false;
        advance(17);
        if(!g.room.hallDark || !s.letters.answer || buzzes!==2)return false;
        g.room.hallDark=false;
        g.togglePhone();g.togglePhone();advance(3);
        return !g.room.hallDark && s.letters.count===6 && !!s.letters.answer && buzzes===2 && previews===2 && drops===1;
      } finally { a.vibrate=vibrate;a.droppedLatch=latch; }
    })()`));
    check('the sixth new letter sends the same teacher to the rain window without a mark',await evaluate(`(()=>{
      const g=window.__aplus;
      g.restartRun(1);
      const s=g.session,p=s.patrol;
      for(let i=0;i<5;i++){s.letters.open(i);s.letters.tick(2.5);s.letters.close();}
      g.paper.current=5;g.togglePhone();
      for(let i=0;i<78 && !(p.atRainWindow && !p.outOfSight);i++)g.update(.1);
      if(!s.phoneOut || !g.room.hallDark || !g.pose.cover || !p.atRainWindow || p.outOfSight)return false;
      g.look(-781,-492);
      for(let i=0;i<5;i++)g.update(.1);
      g.saved=g.update;g.update=()=>{};
      return !p.watchingPlayer && s.letters.count===6 && !s.gaze.timesRecorded &&
        g.pose.x===s.layout.outerWindow.x && g.teacher.root.isEnabled();
    })()`));
    if(process.env.SMOKE_SHOTS){await sleep(280);await capture('rain-window');}
    check('looking through the curtain does not shorten or prolong the visit',await evaluate(`(()=>{
      const g=window.__aplus,p=g.session.patrol;
      g.update=g.saved;
      for(let i=0;i<26;i++)g.update(.1);
      const covered=p.atRainWindow && p.rainCurtain>.9;
      g.update(.1);
      return covered && !p.atRainWindow && !p.rainPrint && !g.session.gaze.timesRecorded;
    })()`));
    const catchPose=await evaluate(`(()=>{
      const g=window.__aplus,s=g.view.camera.getScene();
      g.restartRun(4242);
      const skin=s.getMeshByName('shen.portrait').material;
      const tears=s.getMeshByName('shen.tears');
      const calm=skin.diffuseTexture;
      const p=g.session.patrol;
      for(let i=0;i<220 && !p.watchingPlayer;i++)g.update(.05);
      if(!p.watchingPlayer || g.warning)return false;
      g.togglePhone();
      for(let i=0;i<15 && !tears.isVisible;i++){
        if(g.warning)return false;
        g.update(.05);
      }
      if(!g.inCatch || !tears.isVisible || skin.diffuseTexture===calm || g.session.gaze.timesRecorded!==1)return false;
      const first=tears.getVerticesData('position').slice();
      for(let i=0;i<10;i++)g.update(.05);
      const second=tears.getVerticesData('position');
      if(!second.every(Number.isFinite) || !second.some((n,j)=>Math.abs(n-first[j])>.015))return false;
      g.saved=g.update;g.update=()=>{};
      return true;
    })()`);
    check('only the catch close-up reveals bloodshot eyes and moving tears',catchPose);
    if(catchPose) {
      // The close-up freezes gameplay with all three surfaces in view. Inspect
      // the linked effects during their actual draws, before the pass changes.
      if(await evaluate('!window.__engine.isWebGPU')){
        const missing=await evaluate(`(async()=>{
          const scene=window.__aplus.view.camera.getScene();
          const surfaces=['shen.hair','shen.filaments','shen.portrait'];
          const results=await Promise.all(surfaces.map(name=>new Promise(resolve=>{
            const mesh=scene.getMeshByName(name), hair=name!=='shen.portrait';
            const finish=result=>{
              clearTimeout(timer);
              mesh.unregisterAfterRender(inspect);
              resolve(result);
            };
            const inspect=()=>{
              const linked=mesh.subMeshes.some(({effect})=>effect?.isReady() &&
                effect.fragmentSourceCode.includes(hair?'vShenFlow':'shenPart') &&
                (!hair || effect.getAttributeLocationByName('hairFlow')>=0));
              if(linked)finish(null);
            };
            const timer=setTimeout(()=>finish(name),5000);
            mesh.registerAfterRender(inspect);
          })));
          return results.filter(Boolean);
        })()`);
        check('WebGL close-up draws the hair and skin shaders',!missing.length,missing.join(', '));
      }
      if(process.env.SMOKE_SHOTS){await sleep(275);await capture('caught');}
      check('ordinary gaze returns after the close-up',await evaluate(`(()=>{
        const g=window.__aplus,s=g.view.camera.getScene();
        g.update=g.saved;
        for(let i=0;i<35 && g.inCatch;i++)g.update(.05);
        return !g.inCatch && !s.getMeshByName('shen.tears').isVisible &&
          s.getMeshByName('shen.portrait').material.diffuseTexture.name==='shen.calm';
      })()`));
    }
    check('story props follow new mail and reset on a fresh paper',await evaluate(`(()=>{
      const g=window.__aplus,r=g.room;
      g.restartRun(4242);
      const inbox=g.session.letters;
      for(let i=0;i<9;i++){
        inbox.open(i);inbox.tick(2.6);inbox.close();g.update(.05);
        if(r.schoolbag.isEnabled()!==(i>=3) || r.failingTube.isEnabled()!==(i<4) ||
          r.shoes.isEnabled()!==(i===4 || i===7))return false;
      }
      g.restartRun(4242);
      return !r.schoolbag.isEnabled() && !r.shoes.isEnabled() && r.failingTube.isEnabled();
    })()`));
    const restrained=await evaluate(`(()=>{
      const g=window.__aplus, mode=document.getElementById('scares');
      mode.value='gentle';mode.dispatchEvent(new Event('change'));
      g.restartRun(4242);
      window.fillRows(g,2,false,false);
      let visible=false;
      for(let i=0;i<85;i++){
        g.update(.1);
        visible ||= g.haunting.ghost.isEnabled() || g.paperHaunting.hair.isVisible || g.paperHaunting.hand.isVisible;
      }
      const pass = g.gentle && !visible && g.session.gaze.timesRecorded===1 && !g.view.camera.getScene().getMeshByName('shen.tears').isVisible &&
        document.getElementById('flash').style.opacity==='0';
      mode.value='normal';mode.dispatchEvent(new Event('change'));
      return pass;
    })()`);
    check('gentle mode keeps the penalty without a jump scare',restrained);
    check('gentle mode records a phone sighting without forced close-up, flash or sting',await evaluate(`(()=>{
      const g=window.__aplus;
      g.restartRun(4242);g.gentle=true;
      let loud=false;
      const sting=g.audio.sting, rush=g.audio.whoosh;
      g.audio.sting=g.audio.whoosh=()=>{loud=true;};
      try {
        const p=g.session.patrol;
        for(let i=0;i<150 && !p.watchingPlayer;i++)g.update(.1);
        g.togglePhone();g.update(.1);
        if(g.inCatch || g.phoneOut || g.session.gaze.timesRecorded!==1 || g.view.forced || g.teacher.root.isEnabled())return false;
        for(let i=0;i<17;i++)g.update(.1);
        return !loud && g.teacher.root.isEnabled() && !g.view.forced && g.session.gaze.timesRecorded===1 &&
          !g.view.camera.getScene().getMeshByName('shen.tears').isVisible && document.getElementById('flash').style.opacity==='0';
      } finally {g.gentle=false;g.audio.sting=sting;g.audio.whoosh=rush;}
    })()`));
  // 实测就是这样：新一轮刚建好还没 tick，phase 还是 not_started，于是 submit() 什么都不做
  // （它只认 running），看着像「交卷坏了」。
  await evaluate('window.__aplus.restartRun(4242); true;');
  await until('a fresh round is running', () => evaluate('window.__aplus.session.phase === "running"'), 20000);
  // 交卷要求「按住 Enter 1.1 秒」且「正看着卷子」（examController.canSubmit）。
  // 被抓的那几秒会锁输入，所以循环里每一步都重新断言一次。
  check('blank submission blocked', await evaluate('(()=>{const s=window.__aplus.session;s.submit();return s.phase==="running";})()'));
  await evaluate('window.fillRows(window.__aplus,6,true); window.__aplus.look(0, 40); window.__aplus.setSubmitHeld(true); true;');
  let settled = false;
  let sawSubmitted = false;
  for (let i = 0; i < 40 && !settled; i++) {
    const st = await evaluate('(() => { const g = window.__aplus; return { phase: g.session.phase, done: g.runComplete, paused: g.paused, gaze: g.session.gaze.state }; })()');
    if (st.phase === 'submitted') sawSubmitted = true;
    // 不能靠轮询去抓 submitted：它只活一帧，下一帧就 finish 了。
    // 要断言的是整条链的结果 —— 交卷 → finish → 这一轮结束。
    settled = st.done === true;
    if (!settled) {
      await evaluate('(() => { const g = window.__aplus; if (g.paused) return; if (g.session.gaze.state !== "paper") g.look(0, 40); g.setSubmitHeld(true); })(); true;');
      await sleep(200);
    }
  }
  const submitState = await evaluate('(() => { const g = window.__aplus; return { runComplete: g.runComplete, attempt: g.run.attempt, deaths: g.run.totalDeaths, paused: g.paused }; })()');
  // deaths === 0 是「交上去的」而不是「被抓死的」的证据 —— 死亡那条路也会让这一轮结束。
  check('holding Enter 1.1s submits and ends the round', settled && submitState.deaths === 0, `${sawSubmitted ? 'saw the submitted phase - ' : ''}${JSON.stringify(submitState)}`);

  if (await evaluate('!!window.__aplus.session.rollCall')) {
    const endingIs = (ending) => evaluate('document.getElementById("verdict").textContent === window.__aplus.table.get("ui.ending.' + ending + '")');
    check('incorrect answers lead to repeat', await endingIs('repeat'));
    check('Tripo H2.5 desk clock loaded', await evaluate('window.__aplus.view.camera.getScene().getTransformNodeByName("deskClock").getChildMeshes().some(m => m.name === "TwinBellH25" && m.getTotalVertices() > 0)'));
    const fiveRight = await evaluate(`(() => {
      const g=window.__aplus;
      g.restartRun(4242);g.paused=false;
      window.fillRows(g,6);
      g.flip(-1);
      g.select((g.session.questions[5].selected+1)%4);
      g.setSubmitHeld(true);
      for(let i=0;i<13;i++)g.update(.1);
      return g.runComplete && g.session.score===5 && g.session.filled===6;
    })()`);
    await until('five correct ending',()=>evaluate('window.__aplus.paused'),5000);
    check('six filled with five correct leads to repeat',fiveRight && await endingIs('repeat'));
    const escaped = await evaluate(`(() => {
      const g = window.__aplus;
      g.restartRun(4242);
      g.paused = false;
      window.fillRows(g,6);
      g.setSubmitHeld(true);
      for (let i = 0; i < 13; i++) g.update(.1);
      return g.runComplete && g.session.score === 6 && g.session.rollCall.escaped === 2;
    })()`);
    await until('ending screen', () => evaluate('window.__aplus.paused'), 5000);
    check('six correct answers lead to escape', escaped && await endingIs('escape'));
    await capture('escape');
    for (const score of [8, 9]) {
      const call = await evaluate(`(() => {
        const g=window.__aplus;
        g.restartRun(4242);g.paused=false;
        window.fillRows(g,9);
        if (${score}===8) g.select((g.session.questions[g.paper.current].selected+1)%4);
        g.togglePhone();
        g.pressPhone('ok');
        for(let i=0;i<45 && !g.runComplete;i++)g.update(.1);
        return g.session.calledBack && g.session.score===${score};
      })()`);
      await until('call ending',()=>evaluate('window.__aplus.paused'),8000);
      check('a call with '+score+' correct answers reaches the rescue ending', call && await endingIs('perfect'));
    }
    await capture('rescue');
    const retry = await evaluate(`(() => {
      const g = window.__aplus;
      g.restartRun(4242);
      g.paused = false;
      for (let i = 0; i < 600 && g.run.attempt === 1; i++) {
        if(!g.warning && !g.inCatch && g.session.filled<8) window.fillRows(g,1,false,false);
        else g.update(.1);
      }
      return !g.runComplete && g.run.totalDeaths === 1 && g.run.attempt === 2 &&
        g.run.year < g.run.startYear && g.session.gaze.timesRecorded === 0;
    })()`);
    check('missing three calls restarts the exam in an earlier year', retry);
    check('five deaths end at the lectern, then a new run restores the seat and hides the register',await evaluate(`(()=>{
      const g=window.__aplus,c=g.view.camera,sting=g.audio.sting;
      let loud=0;
      g.audio.sting=()=>loud++;
      try {
        g.restartRun(4242);
        for(let n=1;n<=5;n++){
          for(let i=0;i<3;i++)g.session.gaze.recordViolation();
          g.update(.05);
          if(g.death?.presentation.deathOrdinal!==n)return false;
          for(let i=0;i<40 && g.death.elapsed<g.death.presentation.leadInSilenceSeconds+.4;i++)g.update(.05);
          if(g.ledger.isEnabled()!==(n===5) || g.teacher.root.isEnabled()!==(n<5))return false;
          if(n===5 && (c.position.z>=-3 || c.position.y<1.7))return false;
          for(let i=0;i<80 && g.dying;i++)g.update(.1);
        }
        if(!g.runComplete || g.run.heldBackCount!==1 || loud!==3)return false;
        g.restartRun(4242);g.update(.05);
        return c.position.equals(g.room.eye) && !g.ledger.isEnabled() && !g.runComplete;
      } finally {g.audio.sting=sting;}
    })()`));
    check('reading lowers the eyelids and looking up restores the glints',await evaluate(`(()=>{
      const g=window.__aplus, teacher=g.teacher, scene=g.view.camera.getScene();
      const lids=scene.getMeshByName('shen.lids'), skin=scene.getMeshByName('shen.portrait').material;
      const pose={...g.pose,reading:true,scare:false,speed:0,rage:0};
      try {
        teacher.update(0,pose,true);
        const calm=skin.diffuseTexture;
        if(!lids?.isVisible || teacher.pupils.isVisible || !calm?.isReady())return false;
        const lowered=lids.getVerticesData('position').slice();
        pose.reading=false;
        // Allow a spontaneous blink to finish before requiring the eyes to reopen.
        let moved=false;
        for(let i=0;i<30;i++){
          teacher.update(.05,pose);
          if(skin.diffuseTexture!==calm)return false;
          if(!lids.isVisible)return moved && teacher.pupils.isVisible;
          const points=lids.getVerticesData('position');
          if(!points.every(Number.isFinite))return false;
          moved ||= points.some((value,j)=>value!==lowered[j]);
        }
        return false;
      } finally { teacher.update(0,g.pose,true); }
    })()`));
  }
  const fps = await evaluate('window.__aplus.view.camera.getScene().getEngine().getFps()');
  check('render loop is running', fps > 0, fps.toFixed(1) + ' fps');

  console.log('[5/5] wrapping up');
  check('no runtime errors at all', problems.length === 0, problems.slice(0, 5).join(' | '));
}

async function cleanup() {
  try { cdp?.close(); } catch { /* ignore */ }
  try { chrome?.kill('SIGKILL'); } catch { /* ignore */ }
  try { vite?.kill('SIGKILL'); } catch { /* ignore */ }
  if (chromeProfile && process.env.SMOKE_KEEP_PROFILE !== '1') { try { rmSync(chromeProfile, { recursive: true, force: true }); } catch { /* ignore */ } }
}

let exitCode = 1;
try {
  await main();
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${failed.length === 0 ? 'ALL PASS' : failed.length + ' FAILED'} (${checks.length} checks)`);
  exitCode = failed.length === 0 ? 0 : 1;
} catch (e) {
  console.error('\nSMOKE ABORTED: ' + (e instanceof Error ? e.message : String(e)));
  if (problems.length) console.error('  problems seen:\n   - ' + problems.slice(0, 10).join('\n   - '));
  exitCode = 1;
} finally {
  await cleanup();
}
process.exit(exitCode);
