import {
  Color3, DynamicTexture, Mesh, MeshBuilder, PointLight, StandardMaterial, Texture, TransformNode, Vector3,
  VertexBuffer, VertexData, type Camera, type Scene,
} from '../babylon';
import {
  PhoneKey, type ExamSession, type StringTable,
} from '../core';
import { bone, flatMaterial, hex, Kit, vertexColorMaterial } from './lowpoly';
import { casing, hands, movableThumb, roundedShell } from './phoneModel';

const SANS = '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
/** 逻辑分辨率：一行正好放下 9 个字（短信表 max_chars 的硬约束）。 */
const LCD_W = 160;
const LCD_H = 200;
/** 画布按 2 倍分辨率画，缩小显示时字边才干净。 */
const LCD_RES = 2;
const BG = [160, 209, 190] as const;
const INK = [15, 43, 41] as const;
const BG_CSS = 'rgb(' + BG.join(',') + ')';
const INK_CSS = 'rgb(' + INK.join(',') + ')';

interface KeyDef { key: PhoneKey; x: number; y: number; w: number; h: number; cell: number }

/** 键盘半边的局部坐标（米）：+Y 朝铰链，键面朝 -Z（朝着玩家的眼睛）。 */
const KEYS: KeyDef[] = [
  { key: PhoneKey.Ok, x: -0.0165, y: -0.013, w: 0.011, h: 0.006, cell: 15 },
  { key: PhoneKey.Back, x: 0.0165, y: -0.013, w: 0.011, h: 0.006, cell: 15 },
  { key: PhoneKey.Up, x: 0, y: -0.0105, w: 0.011, h: 0.0055, cell: 12 },
  { key: PhoneKey.Ok, x: 0, y: -0.0185, w: 0.011, h: 0.0075, cell: 14 },
  { key: PhoneKey.Down, x: 0, y: -0.0265, w: 0.011, h: 0.0055, cell: 13 },
];
const GRID: PhoneKey[] = [
  PhoneKey.D1, PhoneKey.D2, PhoneKey.D3, PhoneKey.D4, PhoneKey.D5, PhoneKey.D6,
  PhoneKey.D7, PhoneKey.D8, PhoneKey.D9, PhoneKey.Star, PhoneKey.D0, PhoneKey.Hash,
];
GRID.forEach((key, i) => KEYS.push({ key, x: -0.0155 + (i % 3) * 0.0155, y: -0.039 - Math.floor(i / 3) * 0.0135, w: 0.0125, h: 0.0105, cell: i }));
const LEGENDS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
const LETTERS = ['', 'ABC', 'DEF', 'GHI', 'JKL', 'MNO', 'PQRS', 'TUV', 'WXYZ', '', '+', ''];

interface KeyMesh { def: KeyDef; first: number; end: number; down: number }

const KEY_Z = -0.0072;
const KEY_DEPTH = 0.002;
function travel(down: number): number { return 0.0012 * Math.min(1, down * 2); }

/** One atlas and a single vertex buffer for every key. Only pressed caps move. */
function makeKeypad(scene: Scene, keys: KeyMesh[]) {
  const positions: number[] = [], normals: number[] = [], indices: number[] = [], uvs: number[] = [];
  for (const def of KEYS) {
    const box = roundedShell(def.w, def.h, KEY_DEPTH, Math.min(def.w, def.h) * .39, .0006);
    const points = box.positions;
    const first = positions.length;
    for (let i = 0; i < points.length; i += 3) {
      positions.push(def.x + points[i], def.y + points[i+1], KEY_Z + points[i+2]);
      normals.push(box.normals[i], box.normals[i+1], box.normals[i+2]);
      // The front face of each key points toward local -Z, with Y up.
      const u = .5 + points[i] / def.w * .96;
      const v = .5 - points[i+1] / def.h * .96;
      uvs.push((def.cell % 4 + u) / 4, 1 - (Math.floor(def.cell / 4) + v) / 4);
    }
    for (const i of box.indices) indices.push(first / 3 + i);
    keys.push({ def, first, end: positions.length, down: 0 });
  }
  const mesh = new Mesh('phone.keypad', scene);
  const data = new VertexData();
  const rest = Float32Array.from(positions);
  const moving = rest.slice();
  data.positions = moving;
  data.normals = normals;
  data.indices = indices;
  data.uvs = uvs;
  data.applyToMesh(mesh, true);
  mesh.isPickable = false;
  return { mesh, rest, moving };
}

/**
 * 桌肚下面的翻盖机：摸出来的时候盖子翻开，收起来的时候合上。
 * 屏幕是 320×400 的点阵：先用系统字体画，再逐像素二值化成两种颜色 —— 所以看起来像真的 LCD。
 * 键是真的键：鼠标（屏幕上的虚拟光标）点、数字键按都行，按下去会凹、右手拇指会过去。
 */
export class PhoneView {
  readonly root: TransformNode;
  private readonly lower: TransformNode;
  private readonly upper: TransformNode;
  private readonly thumb: ReturnType<typeof movableThumb>;
  private readonly keys: KeyMesh[] = [];
  private readonly keypad: ReturnType<typeof makeKeypad>;
  private underCursor: KeyDef | null = null;
  private readonly hover: Mesh;
  private readonly lcd: DynamicTexture;
  private readonly lcdMat: StandardMaterial;
  private readonly light: PointLight;
  private readonly thumbRest = new Vector3(0.019, -0.074, -0.02);
  private readonly thumbAim = new Vector3();
  private shown = 0;
  private open = 0;
  private lastPage = '';
  private redrawIn = 0;
  private time = 0;
  private flash = 0;
  private buzz = 0;
  private aimKey: KeyMesh | null = null;
  private aimTime = 0;

  constructor(scene: Scene, camera: Camera, private readonly table: StringTable) {
    const vc = vertexColorMaterial(scene, 'phone.vc');
    this.root = bone(scene, 'phone', null, [0, -0.2, 0.15]);
    this.root.parent = camera;
    this.lower = bone(scene, 'phone.lower', this.root, [0, 0, 0], [-0.75, 0, 0]);
    this.upper = bone(scene, 'phone.upper', this.root, [0, 0, 0], [0.14, 0, 0]);

    // 机身：下半边（键盘）、上半边（屏幕）、铰链、挂饰。
    const k = new Kit(scene, 'phone.part');
    casing(scene, false).parent = this.lower;
    casing(scene, true).parent = this.upper;
    k.cyl(hex('#2b3434'), .0105, .0105, .053, [0, 0, .001], [0, 0, Math.PI / 2], undefined, 24);
    k.cyl(hex('#73786e'), .0107, .0107, .029, [0, 0, .001], [0, 0, Math.PI / 2], undefined, 24);
    for (const sign of [-1,1]) {
      for (const band of [.0155,.0164,.0245]) {
        k.cyl(hex('#c6bd9f'), .0108, .0108, .00052, [sign*band, 0, .001], [0, 0, Math.PI / 2], undefined, 24);
      }
    }
    // Double loop with a tiny red knot and a short, frayed silk tassel.
    const silk = hex('#801f19');
    for (const side of [-1, 1]) {
      k.limb(silk, .00052, [-.025, -.003, -.001], [-.035, -.008, -.001 + .001 * side]);
      k.limb(silk, .00052, [-.035, -.008, -.001 + .001 * side], [-.045, -.032, -.003 + .001 * side]);
    }
    k.ball(silk, [.005, .007, .005], [-.0455,-.033,-.003], undefined, undefined, 8);
    k.cyl(hex('#c09857'), .004, .004, .002, [-.046,-.036,-.003], [0,0,-.15]);
    for (let i = 0; i < 8; i++) {
      k.limb(silk, .0005, [-.046 + (i-4)*.00035,-.037,-.003],
        [-.053+(i-4)*.001, -.055+.003*Math.sin(i*3), -.002+.0004*i]);
    }
    this.attach(k, this.root, vc);

    // 屏幕。
    const lcdCanvas = document.createElement('canvas');
    lcdCanvas.width = LCD_W * LCD_RES;
    lcdCanvas.height = LCD_H * LCD_RES;
    // 先取一次上下文把 willReadFrequently 定下来：pixelate() 每次重画都要把像素读回来。
    lcdCanvas.getContext('2d', { willReadFrequently: true });
    this.lcd = new DynamicTexture('phone.lcd', lcdCanvas, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
    this.lcdMat = new StandardMaterial('phone.lcd.mat', scene);
    this.lcdMat.diffuseColor = Color3.Black();
    this.lcdMat.specularColor = Color3.Black();
    this.lcdMat.emissiveTexture = this.lcd;
    this.lcdMat.disableLighting = true;
    const screen = MeshBuilder.CreatePlane('phone.screen', { width: 0.041, height: 0.05125 }, scene);
    screen.parent = this.upper;
    screen.position.set(0, 0.05, -0.0062);
    screen.material = this.lcdMat;
    screen.isPickable = false;

    // 键：键帽（可点）+ 印字（图集里的一格）。
    const atlas = new DynamicTexture('phone.keys', { width: 256, height: 256 }, scene, true);
    drawKeyAtlas(atlas);
    const legendMat = new StandardMaterial('phone.keys.mat', scene);
    legendMat.diffuseTexture = atlas;
    this.keypad = makeKeypad(scene, this.keys);
    this.keypad.mesh.material = legendMat;
    this.keypad.mesh.parent = this.lower;
    legendMat.emissiveColor = new Color3(0.26, 0.28, 0.28);
    legendMat.specularColor = hex('#293130');
    this.hover = MeshBuilder.CreatePlane('phone.hover', { width: .93, height: .86 }, scene);
    this.hover.material = flatMaterial(scene, 'phone.hover.mat', hex('#ffe08a'), hex('#8a6a20'));
    (this.hover.material as StandardMaterial).alpha = 0.26;
    this.hover.parent = this.lower;
    this.hover.isPickable = false;
    this.hover.setEnabled(false);

    // 两只手从下面托着手机；右手拇指是单独的，会移到要按的那个键上。
    hands(scene).parent = this.lower;
    this.thumbAim.copyFrom(this.thumbRest);
    this.thumb = movableThumb(scene, this.thumbRest);
    this.thumb.mesh.parent = this.lower;

    this.light = new PointLight('phone.light', new Vector3(0, 0.03, -0.08), scene);
    // Keep the light in the same render pass while the phone opens and closes.
    this.light.parent = camera;
    this.light.includedOnlyMeshes = this.root.getChildMeshes().concat(scene.meshes.filter(m => m.name.startsWith('paper')));
    this.light.diffuse = new Color3(.32, .74, .66);
    this.light.specular = Color3.Black();
    this.light.range = 0.7;
    this.light.intensity = 0;
    this.root.setEnabled(false);
  }

  private attach(kit: Kit, node: TransformNode, mat: StandardMaterial): Mesh {
    const m = kit.merge(node.name + '.mesh', mat);
    m.parent = node;
    m.isPickable = false;
    return m;
  }

  /** 光标（CSS 像素，相对画布）下面是哪个键。 */
  keyAt(scene: Scene, x: number, y: number): PhoneKey | null {
    if (this.shown < .95 || !this.root.isEnabled()) return null;
    // Cast directly in the keypad frame, avoiding a full-scene pick and triangle tests.
    const { origin, direction } = scene.createPickingRay(x, y, this.lower.getWorldMatrix(), scene.activeCamera);
    if (Math.abs(direction.z) < 1e-6) return null;
    for (const { def, down } of this.keys) {
      const distance = (KEY_Z - KEY_DEPTH * .5 + travel(down) - origin.z) / direction.z;
      if (distance >= 0 &&
          Math.abs(origin.x + distance * direction.x - def.x) <= def.w * .5 &&
          Math.abs(origin.y + distance * direction.y - def.y) <= def.h * .5) {
        this.underCursor = def;
        return def.key;
      }
    }
    this.underCursor = null;
    return null;
  }

  /** 视觉上的一次按键：键帽凹下去、拇指过去。按的是哪个键就去哪个（Ok 有两个，挑中间那个）。 */
  press(key: PhoneKey): void {
    const km = this.keys.find((k) => k.def.key === key && (key !== PhoneKey.Ok || k.def.cell === 14)) ?? null;
    if (!km) return;
    km.down = 1;
    this.aimKey = km;
    this.aimTime = 0.35;
  }

  /** 来短信：屏幕闪一下；静音时整只手机震。 */
  notify(silent: boolean): void {
    this.flash = 1;
    if (silent) this.buzz = 0.8;
  }

  get buzzing(): number {
    return this.buzz;
  }

  update(dt: number, session: ExamSession, out: boolean, hoverKey: PhoneKey | null): void {
    this.time += dt;
    if (!out && this.shown === 0 && this.flash <= 0 && this.buzz <= 0) return;
    this.shown += ((out ? 1 : 0) - this.shown) * (1 - Math.exp(-dt * (out ? 11 : 14)));
    if (!out && this.shown < 0.02) this.shown = 0;
    const opening = out ? Math.max(0, (this.shown - 0.35) / 0.65) : this.shown;
    this.open += (opening - this.open) * (1 - Math.exp(-dt * 18));
    this.root.setEnabled(this.shown > 0.01);
    this.flash = Math.max(0, this.flash - dt * 1.4);
    this.buzz = Math.max(0, this.buzz - dt);
    if (this.shown <= 0.01) {
      this.light.intensity = 0;
      return;
    }

    const e = this.shown;
    const shake = this.buzz > 0 ? Math.sin(this.time * 90) * 0.0015 : 0;
    this.root.position.set(shake, -0.2 + (0.2 * e), 0.15 + 0.067 * e);
    this.root.rotation.x = (1 - e) * -0.5;
    this.light.position.copyFrom(this.root.position);
    this.light.position.y += .03;
    this.light.position.z -= .08;
    this.upper.rotation.x = Math.PI - 0.75 + (0.14 - (Math.PI - 0.75)) * this.open;

    const { mesh, rest, moving } = this.keypad;
    let dirty = false;
    for (const key of this.keys) {
      if (key.down === 0) continue;
      const was = travel(key.down);
      const pressed = key.down === 1;
      key.down = Math.max(0, key.down - dt * 8);
      const dz = travel(key.down);
      if (!pressed && was === dz) continue;
      for (let i = key.first + 2; i < key.end; i += 3) moving[i] = rest[i] + dz;
      dirty = true;
    }
    if (dirty) mesh.updateVerticesData(VertexBuffer.PositionKind, moving);
    const hovered = this.underCursor && this.underCursor.key === hoverKey ? this.underCursor : null;
    this.hover.setEnabled(hovered !== null);
    if (hovered) {
      this.hover.position.set(hovered.x, hovered.y, -0.0085);
      this.hover.scaling.set(hovered.w + 0.002, hovered.h + 0.002, 1);
    }

    this.aimTime = Math.max(0, this.aimTime - dt);
    const target = this.aimKey && this.aimTime > 0 ? new Vector3(this.aimKey.def.x, this.aimKey.def.y - 0.002, -0.016) : hovered ? new Vector3(hovered.x, hovered.y - 0.004, -0.02) : this.thumbRest;
    this.thumbAim.addInPlace(target.subtract(this.thumbAim).scale(1 - Math.exp(-dt * 22)));
    this.thumb.aim(this.thumbAim);

    const p = session.letters;
    this.light.intensity = .3 * e + this.flash * .09;
    this.redrawIn -= dt;
    const page = [out, p.row, p.answer, p.storyNumber, session.finalChoice, session.calledBack].join('/');
    if (page !== this.lastPage || this.redrawIn <= 0) {
      this.lastPage = page;
      this.redrawIn = p.answer ? .5 : .12;
      this.draw(session, out);
    }
    this.lcd.level = out ? 1 : 0;
  }

  private draw(s: ExamSession, out: boolean): void {
    const g = this.lcd.getContext() as CanvasRenderingContext2D;
    g.setTransform(LCD_RES, 0, 0, LCD_RES, 0, 0);
    if (!out) {
      g.fillStyle = '#17241f';
      g.fillRect(0, 0, LCD_W, LCD_H);
      this.lcd.update();
      return;
    }
    const p = s.letters;
    const t = (key: string): string => this.table.get('ui.phone.' + key);
    g.fillStyle = BG_CSS;
    g.fillRect(0, 0, LCD_W, LCD_H);
    g.fillStyle = INK_CSS;
    g.strokeStyle = INK_CSS;
    g.textBaseline = 'top';
    for (let i = 0; i < 4; i++) g.fillRect(4 + i * 4, 14 - (i + 1) * 2.4, 3, (i + 1) * 2.4);
    drawEnvelope(g, 26, 5, true, .76);
    g.font = 'bold 12px ' + SANS;
    g.textAlign = 'center';
    g.fillText(clockText(s.clock.wallClockMinutes(0)), 80, 3);
    g.lineWidth = 1.5;
    g.strokeRect(130, 5, 22, 10);
    g.fillRect(153, 8, 2, 4);
    g.fillRect(132, 7, Math.ceil(p.battery * 18), 6);
    g.fillRect(0, 20, LCD_W, 25);
    g.fillStyle = BG_CSS;
    g.font = 'bold 16px ' + SANS;
    g.fillText(t('sender'), 80, 24);
    g.fillStyle = INK_CSS;
    const row = String(p.row + 1).padStart(2, '0');
    if (s.calledBack) {
      g.font = 'bold 23px monospace';
      g.fillText('0601', 80, 76);
      g.font = 'bold 16px ' + SANS;
      g.fillText(t('connect'), 80, 116);
    } else if (p.answer) {
      g.font = 'bold 34px monospace';
      g.fillText(row + ' · ' + p.answer, 80, 56);
      g.font = 'bold 16px ' + SANS;
      g.textAlign = 'left';
      const text = p.storyNumber ? t('sms' + p.storyNumber) : '…';
      wrapText(g, text, 8, 103, 144, 22);
    } else {
      g.font = 'bold 21px ' + SANS;
      g.fillText(row + '  ' + t('wait'), 80, 79);
      g.fillRect(15, 119, 130 * p.progress, 5);
    }
    g.fillRect(4, 172, 152, 1.5);
    g.font = 'bold 14px ' + SANS;
    g.textAlign = 'center';
    const action = s.finalChoice ? 'OK  ' + t('callback') : t('received') + '  ' + p.count + ' / ' + s.questions.length;
    if (!s.calledBack) g.fillText(action, 80, 179);
    pixelate(g);
    this.lcd.update();
  }
}

function clockText(minutes: number): string {
  const m = ((Math.trunc(minutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
}

function wrapText(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number): number {
  let line = '';
  for (const ch of text) {
    if (g.measureText(line + ch).width > maxWidth && line.length > 0) {
      g.fillText(line, x, y);
      line = ch;
      y += lineHeight;
    } else line += ch;
  }
  if (line.length > 0) {
    g.fillText(line, x, y);
    y += lineHeight;
  }
  return y;
}

function drawEnvelope(g: CanvasRenderingContext2D, x: number, y: number, filled: boolean, scale = 1): void {
  const w = 18 * scale;
  const h = 12 * scale;
  g.lineWidth = 2 * scale;
  if (filled) g.fillRect(x, y, w, h);
  else g.strokeRect(x, y, w, h);
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + w / 2, y + h * 0.6);
  g.lineTo(x + w, y);
  if (filled) {
    const fill = g.fillStyle;
    g.strokeStyle = BG_CSS;
    g.stroke();
    g.strokeStyle = fill;
  } else g.stroke();
}

function pixelate(g: CanvasRenderingContext2D): void {
  const img = g.getImageData(0, 0, LCD_W * LCD_RES, LCD_H * LCD_RES);
  const d = img.data;
  const on = INK;
  const off = BG;
  const mid = (BG[0] + BG[1] + BG[2] + INK[0] + INK[1] + INK[2]) / 2;
  for (let i = 0; i < d.length; i += 4) {
    const c = d[i]! + d[i + 1]! + d[i + 2]! < mid ? on : off;
    d[i] = c[0];
    d[i + 1] = c[1];
    d[i + 2] = c[2];
    d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}

function drawKeyAtlas(t: DynamicTexture): void {
  const g = t.getContext() as CanvasRenderingContext2D;
  g.fillStyle = '#f3f4f6';
  g.fillRect(0, 0, 256, 192);
  g.fillStyle = '#c9ced6';
  g.fillRect(0, 192, 256, 64);
  g.fillStyle = '#26282c';
  g.strokeStyle = '#26282c';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let i = 0; i < 12; i++) {
    const cx = (i % 4) * 64 + 32;
    const cy = Math.floor(i / 4) * 64 + 32;
    g.font = 'bold 40px ' + SANS;
    g.fillText(LEGENDS[i]!, cx - (LETTERS[i] ? 10 : 0), cy + 2);
    if (LETTERS[i]) {
      g.font = 'bold 13px ' + SANS;
      g.fillText(LETTERS[i]!, cx + 18, cy + 14);
    }
  }
  const tri = (cx: number, cy: number, dir: number): void => {
    g.beginPath();
    g.moveTo(cx - 14, cy + 8 * dir);
    g.lineTo(cx + 14, cy + 8 * dir);
    g.lineTo(cx, cy - 10 * dir);
    g.closePath();
    g.fill();
  };
  tri(0 * 64 + 32, 3 * 64 + 32, 1);
  tri(1 * 64 + 32, 3 * 64 + 32, -1);
  g.font = 'bold 30px ' + SANS;
  g.fillText('OK', 2 * 64 + 32, 3 * 64 + 34);
  g.fillRect(3 * 64 + 12, 3 * 64 + 28, 40, 8);
  t.update();
}
