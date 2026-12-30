import { Engine, EngineFactory, Scene } from './babylon';
import { GazeState, PhoneKey } from './core';
import { loadBundledData } from './data/browserData';
import { Classroom } from './game/classroom';
import { DebugOverlay } from './game/debugOverlay';
import { ExamController } from './game/examController';
import { ExamHud } from './game/examHud';
import { HintOverlay } from './game/hintOverlay';
import { Graphics } from './game/graphics';
import { prepareMenu, showMenu } from './game/menu';
import { answerKey, RowWheel } from './game/paperLayout';
import './style.css';
import './menu.css';
import './hud.css';

/** 手机掏着时，键盘怎么落到手机键上。先看 e.key（Shift+8 = *，Shift+3 = #），再看物理键位。 */
function phoneKeyFor(e: KeyboardEvent): PhoneKey | null {
  if (e.key === '*') return PhoneKey.Star;
  if (e.key === '#') return PhoneKey.Hash;
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
  if (digit) return digit[1] as PhoneKey;
  switch (e.code) {
    case 'Enter':
    case 'NumpadEnter': return PhoneKey.Ok;
    case 'Backspace':
    case 'Delete': return PhoneKey.Back;
    case 'KeyW':
    case 'ArrowUp': return PhoneKey.Up;
    case 'KeyS':
    case 'ArrowDown': return PhoneKey.Down;
    case 'KeyQ':
    case 'NumpadMultiply': return PhoneKey.Star;
    case 'KeyE':
    case 'NumpadDivide': return PhoneKey.Hash;
    default: return null;
  }
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const gateBar = document.getElementById('gate-bar')!;
  const gate = document.getElementById('gate') as HTMLButtonElement;
  const gateHelp = document.getElementById('gate-help') as HTMLButtonElement;
  const flash = document.getElementById('flash') as HTMLElement;

  const { table, data } = loadBundledData();
  const prologue = prepareMenu(table);
  const problems = [...table.problems, ...data.problems, ...data.labels.problems];
  if (problems.length > 0) console.warn(problems);

  gate.textContent = table.get('ui.menu.loading');
  const opts = { antialias: false, stencil: true, powerPreference: 'high-performance' as const };
  // Default to WebGL for consistent frame times when showing the phone and changing views.
  const webgl = new URLSearchParams(location.search).get('renderer') !== 'webgpu' && Engine.IsSupported;
  if (!webgl) await import('@babylonjs/core/Engines/webgpuEngine.js');
  const engine = webgl ? new Engine(canvas, false, opts) : await EngineFactory.CreateAsync(canvas, opts);
  // 「要调试」= 开发构建，或生产版带了 ?debug。
  // 引擎必须在 controller 之前就能看到：万一 EngineFactory 静默退回 NullEngine
  // （画面全黑却一条报错都没有），得有个地方能把「你到底给了我哪个引擎」问出来。
  const wantsDebug = import.meta.env.DEV || location.search.includes('debug');
  if (wantsDebug) (window as unknown as { __engine: unknown }).__engine = engine;
  const scene = new Scene(engine);
  // 取消 pointerdown 会让浏览器跳过左键拖动和点击所需的鼠标事件。
  scene.preventDefaultOnPointerDown = false;
  const graphics = new Graphics(engine, scene, table);
  document.getElementById('quality-label')!.textContent = table.get('ui.graphics.label');
  const room = new Classroom(scene, table);
  const seed = Number(new URLSearchParams(location.search).get('seed') ?? Date.now() % 1000000) | 0;
  const caption = document.createElement('div');
  caption.id = 'caption';
  document.body.appendChild(caption);
  const game = new ExamController(scene, room, data, table, flash, caption, seed);
  const hud = new ExamHud(table);
  const alternate = document.getElementById('alternate') as HTMLButtonElement;
  const scares = document.getElementById('scares') as HTMLSelectElement;
  const scareTitle = table.get('ui.defense.mode');
  document.getElementById('scare-label')!.textContent = scareTitle;
  scares.setAttribute('aria-label',scareTitle);
  for (const option of scares.options) option.text = table.get('ui.defense.'+option.value);
  const saved = localStorage.getItem('night.scare');
  const restrained = saved === 'gentle' || (!saved && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  scares.value = restrained ? 'gentle' : 'normal';
  game.gentle = restrained;
  scares.disabled = true;
  scares.onchange = () => {
    game.gentle = scares.value === 'gentle';
    localStorage.setItem('night.scare',scares.value);
    scares.blur();
    refreshGate();
  };
  let trained = localStorage.getItem('night.trained') === 'sms';
  scene.activeCamera = game.view.camera;
  const configure = () => {
    // 关闭阴影后，旧着色器仍会采样已解绑的深度贴图。等无阴影的版本就绪再绘制。
    if (webgl) {
      for (const mesh of scene.meshes) {
        if (mesh.receiveShadows && mesh.material) mesh.material.allowShaderHotSwapping = graphics.quality !== 'fast';
      }
    }
    game.view.configure(graphics.quality);
    room.configure(graphics.quality);
  };
  document.getElementById('graphics')!.addEventListener('change', configure);
  configure();
  await Promise.all([game.teacher.ready, game.haunting.ready, room.propReady, room.interiorReady, room.studentsReady]);
  // Trigger first-use shader compilation and texture uploads behind the cover.
  // No gameplay tick: no patrol, clock, or consumption of phone charge.
  const camera = game.view.camera;
  const phone = game.phone.root;
  const rotation = camera.rotation.clone();
  const initialFov = camera.fov;
  const position = phone.position.clone();
  try {
    camera.rotation.set(0,Math.PI,0);
    camera.fov = 1.22;
    phone.position.set(0,0,.241);
    phone.setEnabled(true);
    for (let pass=0; pass<3; pass++) {
      if (pass === 2) camera.rotation.x = Math.PI / 3;
      if (pass===1) await Promise.race([scene.whenReadyAsync(),new Promise(r=>setTimeout(r,360))]);
      engine.beginFrame();
      try { scene.render(); } finally { engine.endFrame(); }
    }
  } finally {
    camera.rotation.copyFrom(rotation);
    camera.fov = initialFov;
    phone.position.copyFrom(position);
    phone.setEnabled(false);
  }
  scares.disabled = gate.disabled = gateHelp.disabled = alternate.disabled = false;

  // 调试面板：默认关着，按 ` 才出来（而且只有开发构建或 ?debug 才有这个东西）。
  const debug = wantsDebug ? new DebugOverlay(document.body) : null;
  // scripts/smoke.mjs 也读它 —— 冒烟跑的是**构建产物**（那才是要发出去的东西），所以这里不能只认 DEV。
  if (wantsDebug) (window as unknown as { __aplus: unknown }).__aplus = game;

  // 「怎么玩」自己占一屏：平时不出现，只有玩家点开始按钮旁边那颗、或按 H 才弹。
  const help = new HintOverlay(document.body, table, 'ui.menu.back', () => refreshGate());
  hud.fullAnomalyHints = help.fullAnomalyHints.checked = localStorage.getItem('night.anomalyHints') === 'full';
  help.fullAnomalyHints.onchange = () => {
    hud.fullAnomalyHints = help.fullAnomalyHints.checked;
    localStorage.setItem('night.anomalyHints', hud.fullAnomalyHints ? 'full' : 'auto');
  };
  const reticle = document.createElement('div');
  reticle.id = 'reticle';
  document.body.appendChild(reticle);
  let started = false;
  let dragMode = false;
  let dragDistance = Infinity;
  const wheel = new RowWheel();

  // 只有没锁鼠标时（开始 / 暂停 / 一轮结束）才露按钮；教学那一屏开着时按钮让位。
  function refreshGate(): void {
    const locked = document.pointerLockElement === canvas;
    const showBar = !locked && !dragMode && !help.visible;
    gateBar.style.display = showBar ? 'flex' : 'none';
    if (showBar) showMenu(game, table, started, trained);
  }

  /** 开教学就等于暂停：顺带退出鼠标锁定，所以它永远不会盖在正在进行的考试上。 */
  const setHelp = (open: boolean): void => {
    if (open === help.visible) return;
    if (open && dragMode) setPlaying(false);
    if (open) help.show();
    else help.hide();
    if (open && document.pointerLockElement === canvas) void document.exitPointerLock();
  };

  // 浏览器规定：锁鼠标、出声音都必须由一次用户点击触发 —— 开场这一下就是它。
  gate.textContent = table.get('ui.menu.start');
  gateHelp.textContent = table.get('ui.hint.title');
  refreshGate();
  function rememberPractice() {
    trained = true;
    localStorage.setItem('night.trained','sms');
  }

  async function play(other: boolean) {
    game.audio.unlock();
    alternate.blur();
    if (game.practice && other) {
      game.finishPractice();
      rememberPractice();
    } else if (!started || game.runComplete) {
      const rehearse = !started && !trained ? !other : other;
      if (rehearse) game.startPractice();
      else {
        if (game.runComplete) game.restartRun((Date.now() % 1000000) | 0);
        rememberPractice();
      }
    }
    started = true;
    gate.blur();
    try {
      await canvas.requestPointerLock();
    } catch {
      setPlaying(true, true);
    }
  }
  gate.addEventListener('click', () => { void play(false); });
  alternate.addEventListener('click', () => { void play(true); });
  function setPlaying(live: boolean, drag = false): void {
    wheel.reset();
    dragDistance = Infinity;
    dragMode = live && drag;
    game.pointer = dragMode ? null : undefined;
    game.paused = !live;
    game.audio.setPaused(!live);
    game.setSubmitHeld(false);
    game.setDefense(false);
    if (!live) hud.update(game,0);
    canvas.classList.toggle('drag', dragMode);
    if (live) game.notify(dragMode ? table.get('ui.menu.drag') : '');
    refreshGate();
  }
  gateHelp.addEventListener('click', () => setHelp(true));
  document.addEventListener('pointerlockchange', () => setPlaying(document.pointerLockElement === canvas));
  document.addEventListener('pointerlockerror', () => {
    if (started && !game.runComplete && !help.visible) setPlaying(true, true);
  });
  window.addEventListener('blur', () => {
    if (dragMode) setPlaying(false);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    dragDistance = 0;
    if (!dragMode) game.click();
  });
  canvas.addEventListener('mouseup', (e) => {
    if (dragMode && e.button === 0) {
      game.pointer = { x: e.offsetX, y: e.offsetY };
      if (dragDistance < 4) game.click();
    }
    dragDistance = Infinity;
  });
  canvas.addEventListener('mouseleave', () => {
    if (dragMode) game.pointer = null;
  });
  document.addEventListener('mousemove', (e) => {
    if (game.paused) return;
    if (dragMode) {
      game.pointer = e.target === canvas && !e.buttons ? { x: e.offsetX, y: e.offsetY } : null;
      if (e.buttons !== 1) return;
    }
    if (dragMode) dragDistance += Math.hypot(e.movementX, e.movementY);
    // 拖动受窗口边界限制，缩短转头行程。点击判定仍使用原始像素距离。
    const sensitivity = dragMode ? 2 : 1;
    game.look(e.movementX * sensitivity, e.movementY * sensitivity);
  });
  canvas.addEventListener('wheel', (e) => {
    if (game.paused || game.session.breathingHeld || game.session.inputLocked) return;
    const delta = wheel.turn(e,game.phoneOut);
    if (delta) game.flip(delta);
  }, { passive: true });
  window.addEventListener('keydown', (e) => {
    if (prologue.open || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Backquote') { debug?.toggle(); return; }
    // 教学那一屏：H 开关（游玩中开它 = 暂停），ESC 关掉。它在游玩流程之外，所以先于 game.paused 判。
    if (e.code === 'KeyH') { e.preventDefault(); setHelp(!help.visible); return; }
    if (e.code === 'Escape' && help.visible) { setHelp(false); return; }
    if (game.paused) return;
    wheel.reset();
    if (e.code === 'KeyG' && game.practice && !e.repeat) {
      game.finishPractice();
      rememberPractice();
      return;
    }
    if (e.code === 'Escape' && dragMode) { setPlaying(false); return; }
    if (e.code === 'KeyF') { e.preventDefault(); if (!e.repeat) game.setDefense(true); return; }
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) game.togglePhone();
      return;
    }
    if (game.session.breathingHeld) return;
    if (game.phoneOut) {
      const key = phoneKeyFor(e);
      if (key) {
        e.preventDefault();
        if (!e.repeat) game.pressPhone(key);
      }
      return;
    }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); if (!e.repeat) game.setSubmitHeld(true); return; }
    if (e.code === 'ArrowDown' || e.code === 'KeyS') game.flip(1);
    if (e.code === 'ArrowUp' || e.code === 'KeyW') game.flip(-1);
    const choice = answerKey(e);
    if (choice !== null) game.select(choice);
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyF') game.setDefense(false);
    if (e.code === 'Enter' || e.code === 'NumpadEnter') game.setSubmitHeld(false);
  });

  let menuDrawn = false;
  let wasPaper = false;
  engine.runRenderLoop(() => {
    if (game.paused && menuDrawn) return;
    menuDrawn = game.paused;
    const dt = engine.getDeltaTime() / 1000;
    if (!game.paused) graphics.sample(dt);
    const practicing = !!game.practice;
    game.update(dt);
    if (practicing && !game.practice) rememberPractice();
    hud.update(game, Math.min(.1,dt));
    if (game.runComplete && !game.paused) {
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      else setPlaying(false);
    }
    scene.render();
    // 只有锁定模式才使用中央准星。
    const live = !game.paused && !game.runComplete && !game.dying;
    const onPaper = live && !dragMode && game.session.gaze.state !== GazeState.LookingAround && !game.inCatch;
    if (onPaper !== wasPaper) reticle.style.opacity = onPaper ? '1' : '0';
    wasPaper = onPaper;
    debug?.render(game, engine.getFps());
  });
}

void boot().catch((error) => {
  console.error(error);
  const gate = document.getElementById('gate') as HTMLButtonElement;
  gate.textContent = loadBundledData().table.get('ui.menu.reload');
  gate.disabled = false;
  gate.onclick = () => location.reload();
});
