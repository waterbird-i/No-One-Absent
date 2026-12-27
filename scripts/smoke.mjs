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
    if(defend && s.rollCall?.active){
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
    const step = name => until('practice: '+name, () => evaluate('window.__aplus.practice?.step==='+JSON.stringify(name)), 6500);
    await capture('menu');
    check('first visit explains the practice option', await evaluate('document.getElementById("gate").textContent===window.__aplus.table.get("ui.menu.train")'));
    await tap('KeyH');
    await sleep(300); await capture('manual');
    check('manual opens from the keyboard',await evaluate('document.querySelectorAll("#hint.open h3").length===4'));
    await tap('Escape');
    await evaluate('document.getElementById("gate").click(); true');
    await until('started guided rehearsal',()=>evaluate('!window.__aplus.paused && window.__aplus.practice?.step==="raise"'),5000);
    await sleep(300); await capture('practice');
    await evaluate('window.__aplus.look(0,-520); true');
    await step('lower');
    await evaluate('window.__aplus.look(0,540); true');
    await step('open');
    await tap('Space'); await step('close');
    check('practice received its first letter',await evaluate('window.__aplus.session.letters.hasRead(0)'));
    await sleep(160); await capture('practice-phone');
    await tap('Space'); await step('answer');
    await tap('Digit2'); await step('flip');
    await tap('KeyS'); await step('defend');
    await down('KeyF'); await sleep(430); await up('KeyF');
    check('releasing early resets the defense',await evaluate('window.__aplus.warning?.progress===0'));
    await evaluate('for(let i=0;i<90;i++) window.__aplus.update(.1); true');
    check('rehearsal retries with a frozen exam clock and no marks',await evaluate('window.__aplus.practice.retry && !window.__aplus.session.clock.gameSeconds && !window.__aplus.session.gaze.timesRecorded'));
    await down('KeyF'); await sleep(780); await capture('drill');
    await step('submit'); await up('KeyF');
    await down('Enter');
    await until('real paper',()=>evaluate('!window.__aplus.practice'),5000);
    await up('Enter');
    check('real exam restores phone, answers and time',await evaluate('(()=>{ const g=window.__aplus;return !g.runComplete && !g.paused && !g.session.letters.count && !g.session.filled && g.session.clock.gameSeconds<5; })()'));
    await evaluate('window.__aplus.restartRun(4242); true;');
  }
  // 无头里 requestPointerLock 不可靠，所以直接解除暂停（指针锁本身是浏览器行为，不是游戏逻辑）。
  await evaluate('document.getElementById("gate-bar").style.display = "none"; window.__aplus.audio.unlock(); window.__aplus.paused = false; true;');
  await until('session running', () => evaluate('window.__aplus.session.phase === "running"'), 15000);
  check('session is running', true);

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
  }
  check('F3 toggles the frame counter',await evaluate(`(()=>{
    const fps=document.getElementById('fps');
    const key=()=>window.dispatchEvent(new KeyboardEvent('keydown',{code:'F3'}));
    key(); const shown=!fps.hidden; key(); return shown && fps.hidden;
  })()`));
  await sleep(500);
  await capture('paper');
  console.log('[4/5] driving the core loop');
  check('unread rows cannot be filled',await evaluate('(()=>{const g=window.__aplus;g.select(1);return g.session.filled===0;})()'));
  await evaluate('window.__aplus.togglePhone(); true;');
  check('space opened the phone', await evaluate('window.__aplus.phoneOut === true'));
  await until('first text message', () => evaluate('window.__aplus.session.letters.storyNumber===1'),12000);
  await capture('phone');
  check('received answer on phone',await evaluate('/^[A-D]$/.test(window.__aplus.session.letters.answer)'));
  await evaluate('window.__aplus.pressPhone("down"); true;');
  await until('second text message', () => evaluate('window.__aplus.session.letters.hasRead(1)'),12000);
  await evaluate('window.__aplus.togglePhone(); true;');
  check('closing hides the answer', await evaluate('!window.__aplus.phoneOut && !window.__aplus.session.letters.answer'));

  // 翻题 + 作答 + 交卷。
  await evaluate('window.__aplus.select(0); true;');
  const answered = await evaluate('window.__aplus.session.questions.filter((q) => q.selected >= 0).length');
  check('picked an answer', answered >= 1, answered + ' answered');
  if (await evaluate('!!window.__aplus.session.rollCall')) {
    await evaluate('window.__aplus.select(1); true;');
    await until('roll call', () => evaluate('window.__aplus.session.rollCall.active'));
    await sleep(650);
    await capture('warning');
    check('visible advance warning before the ghost',await evaluate('!document.getElementById("threat").hidden && window.__aplus.warning?.kind==="call" && !window.__aplus.haunting.ghost.isEnabled()'));
    await until('warning window has elapsed',()=>evaluate('window.__aplus.session.rollCall.elapsed>3.9'),8000);
    await capture('ghost');
    check('ghost model is visible', await evaluate('window.__aplus.view.camera.getScene().getTransformNodeByName("rollCall").getChildMeshes().some(m => m.isEnabled() && m.getTotalVertices() > 0)'));
    await evaluate('window.__aplus.togglePhone(); true');
    await ev('Input.dispatchKeyEvent', {type: 'keyDown', key: 'f', code: 'KeyF'});
    await sleep(550);
    check('F puts away the phone and interrupts the approach', await evaluate('!window.__aplus.phoneOut && !window.__aplus.haunting.ghost.isEnabled() && window.__aplus.warning.progress>0'));
    await capture('holding');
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
    const defense = await evaluate(`(()=>{
      const g=window.__aplus;
      g.restartRun(4242);
      g.session.patrol.suspicion=1;
      g.togglePhone();
      for(let i=0;i<30 && !g.warning;i++)g.update(.05);
      if(g.warning?.kind!=='teacher' || g.inCatch || !g.phoneOut) return false;
      g.setDefense(true);
      g.flip(1); g.select(1); g.togglePhone();
      for(let i=0;i<19;i++)g.update(.1);
      g.setDefense(false);
      return !g.warning && !g.inCatch && !g.phoneOut && !g.session.gaze.timesRecorded &&
        !g.session.patrol.catches && g.paper.current===0 && g.session.questions[0].selected<0;
    })()`);
    check('teacher warning permits defense without forced camera or mark',defense);
    const catchPose=await evaluate(`(()=>{
      const g=window.__aplus,s=g.view.camera.getScene();
      g.restartRun(4242);
      const skin=s.getMeshByName('shen.portrait').material;
      const tears=s.getMeshByName('shen.tears');
      const calm=skin.diffuseTexture;
      g.session.patrol.suspicion=1;
      g.togglePhone();
      let warned=false;
      for(let i=0;i<145 && !tears.isVisible;i++){
        if(g.warning?.kind==='teacher'){
          if(skin.diffuseTexture!==calm)return false;
          warned=true;
        }
        g.update(.05);
      }
      if(!warned || !g.inCatch || !tears.isVisible || skin.diffuseTexture===calm)return false;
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
    const restrained=await evaluate(`(()=>{
      const g=window.__aplus, mode=document.getElementById('scares');
      mode.value='gentle';mode.dispatchEvent(new Event('change'));
      g.restartRun(4242);
      window.fillRows(g,2,false,false);
      let visible=false;
      for(let i=0;i<85;i++){
        g.update(.1);
        visible ||= g.haunting.ghost.isEnabled();
      }
      const pass = g.gentle && !visible && g.session.gaze.timesRecorded===1 && !g.view.camera.getScene().getMeshByName('shen.tears').isVisible &&
        document.getElementById('flash').style.opacity==='0';
      mode.value='normal';mode.dispatchEvent(new Event('change'));
      return pass;
    })()`);
    check('gentle mode keeps the penalty without a jump scare',restrained);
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
    const call = await evaluate(`(() => {
      const g=window.__aplus;
      g.restartRun(4242);g.paused=false;
      window.fillRows(g,9);
      g.togglePhone();
      g.pressPhone('ok');
      for(let i=0;i<45 && !g.runComplete;i++)g.update(.1);
      return g.session.calledBack && g.session.score===9;
    })()`);
    await until('call ending',()=>evaluate('window.__aplus.paused'),8000);
    check('nine rows and a call reach the rescue ending', call && await endingIs('perfect'));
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
  if (chromeProfile) { try { rmSync(chromeProfile, { recursive: true, force: true }); } catch { /* ignore */ } }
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
