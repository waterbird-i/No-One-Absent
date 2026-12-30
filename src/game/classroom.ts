import {
  ImportMeshAsync, Color3, DirectionalLight, DynamicTexture, GlowLayer, HemisphericLight, Mesh, MeshBuilder, ShadowGenerator,
  StandardMaterial, TransformNode, Vector3, UniversalCamera, type AbstractMesh, Scene, VertexData,
} from '../babylon';
import { buildCorridor } from './corridor';
import { furnish, wear } from './interior';
import { MOON_DROP, MOON_SKEW } from './curtains';
import type { Quality } from './graphics';
import { ClassroomLayout, DeterministicRng, wrapAngle, yawTo, type Point2, type StringTable } from '../core';
import { buildClass, type StudentMesh } from './characters';
import { flatMaterial, hex, Kit, vertexColorMaterial } from './lowpoly';
import { drawBlackboard, drawBoardNewspaper, drawClockFace, drawRules, drawSky, terrazzoTexture, wornDesk } from './roomTextures';

/** 每帧喂给教室的东西。 */
export interface RoomFrame {
  /** 挂钟上的时刻（从午夜起的分钟数）。 */
  wallClockMinutes: number;
  /** 0..1：灯光（被抓前那一下跳闸就是把它拉到 0）。 */
  lights: number;
  /** 0..1：全班慢慢回头看你。 */
  stare: number;
  /** 玩家眼睛（回头看的目标）。 */
  eye: Vector3;
  anomalySpot?: Vector3 | null;
  teacher?: Point2;
  rainCurtain?: number;
  rainPrint?: number;
}

const C = {
  wall: hex('#aeac95'), wainscot: hex('#30524b'), trim: hex('#304d42'), ceiling: hex('#8f998e'),
  frame: hex('#353a32'), sill: hex('#7d826d'), rail: hex('#41534e'),
  doorFrame: hex('#6b3526'), metal: hex('#b9bec2'),
  deskTop: hex('#b28b65'), deskBox: hex('#c9996a'), steel: hex('#324c4c'), seat: hex('#dba86b'),
  paper: hex('#f4f1e8'), podium: hex('#a8784e'), podiumEdge: hex('#7e5636'),
  lectern: hex('#694538'), lecternTop: hex('#947254'), lecternPanel: hex('#583c2e'),
  boardFrame: hex('#4c4c3d'), speaker: hex('#785b40'), grille: hex('#291f1c'),
  handle: hex('#5b6770'), bin: hex('#3a78c2'), broom: hex('#c9a15e'), bristle: hex('#6b5a3e'),
  fixture: hex('#60675f'), fan: hex('#524b40'), fanBlade: hex('#534c3d'), clockRim: hex('#2a2a2e'),
  trunk: hex('#6b4f3a'), navy: hex('#262f4a'), shoe: hex('#f5f5f2'), red: hex('#c8352f'), white: hex('#f7f7f2'),
};
const LOCKERS = [hex('#3b5459'), hex('#8a8375')];
const CASES = ['#885c51', '#466161', '#987855', '#547463', '#59465b', '#867568'].map(hex);
const BOOKS = ['#8b4b39', '#40536b', '#94735c', '#52775e', '#726072', '#adab99'].map(hex);
const BOTTLES = ['#5c8588', '#895f59', '#969370'].map(hex);
const CHALK = ['#ffffff', '#fff3a6', '#ffc2d1'].map(hex);

const WINDOWS = [-2.6, 0, 2.6];
const WIN_W = 1.8;
const SILL = 0.9;
const WIN_TOP = 2.5;
const FANS: [number, number][] = [[-1.6, -1.0], [1.6, 0.6]];
const FAN_RPS = 0.23;
const GLANCE_END = 1.8;

class TubeGlow extends GlowLayer {
  inView = true;
  override shouldRender(): boolean { return this.inView && super.shouldRender(); }
}

// Faint light scattered by dust between each pair of window bars. The
// vertices follow the floor projection, fading before the opposite aisle.
function windowHaze(scene:Scene) {
  const mat=new StandardMaterial('room.moonHaze',scene);
  mat.disableLighting=true;
  mat.backFaceCulling=false;
  mat.emissiveColor=hex('#83e1df');
  mat.fogEnabled=false;
  const data=new VertexData();
  const xyz:number[]=[], rgba:number[]=[], indices:number[]=[];
  const panes=[.91,1.32,1.68,2.02,2.28,2.49];
  for(const w of WINDOWS)for(const slice of [-.63,-.21,.21,.63]){
    for(let bar=1;bar<panes.length;bar++){
      for(let i=0;i<=8;i++){
        const t=i/8, distance=5.8*t;
        for(let j=0;j<=6;j++){
          const v=j/6, h=panes[bar-1]*(1-v)+panes[bar]*v;
          const n=xyz.length/3;
          xyz.push(3.99-distance,h-distance*MOON_DROP,w+slice+distance*MOON_SKEW);
          const height=.45+.55*h/WIN_TOP;
          const pane=.76+.24*Math.sin(w*29+slice*23+bar*4);
          const weight=Math.sin(v*Math.PI)**.55 * (1-t)**1.2 * height*pane;
          rgba.push(1,1,1,weight);
          if(i<8 && j<6)indices.push(n,n+1,n+7,n+1,n+8,n+7);
        }
      }
    }
  }
  const haze=new Mesh('moon.haze',scene);
  data.positions=xyz;data.colors=rgba;data.indices=indices;
  data.applyToMesh(haze);
  haze.hasVertexAlpha=true;
  haze.material=mat;
  haze.isPickable=false;
  haze.freezeWorldMatrix();
  return haze;
}

/**
 * 夜考教室。斜月光按窗框的实际位置投向过道。
 * 黑板在 -Z，窗在 +X（玩家的左手边），门在 -X。所有尺寸来自 core 的 ClassroomLayout ——
 * 老师的巡逻路线和这里的桌椅用的是同一套数。
 */
export class Classroom {
  readonly eye: Vector3;
  readonly desk: Vector3;
  readonly anomalySpots: Vector3[];
  readonly material: StandardMaterial;
  readonly shadows: ShadowGenerator;
  private readonly corridor: ReturnType<typeof buildCorridor>;
  private readonly atmosphere: ReturnType<typeof wear>;
  hallDark = false;
  readonly interiorReady: Promise<void>;
  readonly propReady: Promise<void>;
  private readonly alarm: TransformNode;
  private alarmTime = 0;

  ringAlarm(): void {
    this.alarmTime = 1.45;
  }

  readonly glow: TubeGlow;
  readonly students: StudentMesh[] = [];
  readonly studentsReady: Promise<void>;

  private readonly hemi: HemisphericLight;
  private readonly sun: DirectionalLight;
  private story = 0;
  private storyAge = 0;
  private boardTitle = '';
  private boardHeader = '';
  private readonly failingTube: Mesh;
  private readonly schoolbag: Mesh;
  private readonly shoes: Mesh;
  private readonly tubeMat: StandardMaterial;
  private readonly skyTex: DynamicTexture;
  private readonly haze: Mesh;
  private readonly fans: Mesh[] = [];
  private readonly hourHand: TransformNode;
  private readonly minuteHand: TransformNode;
  private readonly boardTex: DynamicTexture;
  private readonly rulesTex: DynamicTexture;
  private stare = 0;
  private roomTime = 0;
  private fast = false;
  private poseAge = 0;
  private glancing: StudentMesh[] = [];
  private glanceAge = 0;

  constructor(private readonly scene: Scene, private readonly table: StringTable, readonly layout: ClassroomLayout = new ClassroomLayout()) {
    const L = layout;
    const W = L.width;
    const D = L.depth;
    const H = L.height;
    const x0 = -W / 2;
    const x1 = W / 2;
    const z0 = -D / 2;
    const z1 = D / 2;
    const vc = vertexColorMaterial(scene);
    this.material = vc;

    // ── 冷色反射光、带阴影的低角度月光和独立的灯管泛光。
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = 0.075;
    scene.fogColor = hex('#10242a');
    this.hemi = new HemisphericLight('room.fill', new Vector3(.41,1,-.11).normalize(), scene);
    this.hemi.intensity = 0.62;
    this.hemi.diffuse = hex('#8cbdbe');
    this.hemi.groundColor = hex('#353d41');
    this.hemi.specular = Color3.Black();
    this.sun = new DirectionalLight('room.sun', new Vector3(-1, -MOON_DROP, MOON_SKEW).normalize(), scene);
    this.sun.position = new Vector3(10, 1 + 10 * MOON_DROP, -10 * MOON_SKEW);
    this.sun.intensity = 1.05;
    this.sun.diffuse = hex('#99e7d9');
    this.sun.specular = hex('#a3dfd4');
    this.shadows = new ShadowGenerator(1536, this.sun);
    this.shadows.usePercentageCloserFiltering = true;
    this.shadows.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
    this.shadows.bias = 0.0012;
    this.shadows.normalBias = 0.012;
    this.shadows.setDarkness(.057);
    this.glow = new TubeGlow('room.glow', scene, { mainTextureRatio: 0.25, blurKernelSize: 24 });
    this.glow.intensity = .51;

    // ── 墙、天花、护墙板、门、窗框、窗帘。
    const T = L.wallThickness;
    const shell = new Kit(scene, 'shell');
    shell.box(C.wall, [W + 2 * T, H, T], [0, H / 2, z0 - T / 2]);
    shell.box(C.wall, [W + 2 * T, H, T], [0, H / 2, z1 + T / 2]);
    this.corridor = buildCorridor(scene, L, shell, vc);
    let from = z0;
    for (const w of WINDOWS) {
      const a = w - WIN_W / 2;
      shell.box(C.wall, [T, H, a - from], [x1 + T / 2, H / 2, (from + a) / 2]);
      shell.box(C.wall, [T, SILL, WIN_W], [x1 + T / 2, SILL / 2, w]);
      shell.box(C.wall, [T, H - WIN_TOP, WIN_W], [x1 + T / 2, (WIN_TOP + H) / 2, w]);
      from = w + WIN_W / 2;
    }
    shell.box(C.wall, [T, H, z1 - from], [x1 + T / 2, H / 2, (from + z1) / 2]);
    shell.box(C.ceiling, [W + 2 * T, 0.1, D + 2 * T], [0, H + 0.05, 0]);

    shell.box(C.wainscot, [W, SILL, 0.02], [0, SILL / 2, z0 + 0.01]);
    shell.box(C.wainscot, [W, SILL, 0.02], [0, SILL / 2, z1 - 0.01]);
    shell.box(C.wainscot, [0.02, SILL, D], [x1 - 0.01, SILL / 2, 0]);
    shell.box(C.trim, [W, 0.04, 0.035], [0, SILL + 0.02, z0 + 0.017]);
    shell.box(C.trim, [W, 0.04, 0.035], [0, SILL + 0.02, z1 - 0.017]);

    // Old surface wiring, conduit clips and a row of ceramic fuses above the classroom doors.
    for (const y of [2.89,2.94]) {
      shell.box(C.metal,[7.98,.019,.024],[0,y,z0+.033]);
      shell.box(C.metal,[.026,.019,D],[x0+.032,y,0]);
      for (let i=0;i<9;i++) shell.box(C.steel,[.04,.048,.046],[-3.74+i*.93,y,z0+.034]);
    }
    for (const q of L.hallDoors){
      shell.box(C.doorFrame,[.14,.22,.72],[x0+.08,2.48,q]);
      for(let j=-3;j<=3;j++)shell.box(C.metal,[.03,.125,.06],[x0+.161,2.48,q+.09*j]);
      shell.box(C.steel,[.03,.62,.017],[x0+.028,2.64,q]);
    }
    for (const x of [-3.86,3.86]){
      shell.box(C.trim,[.26,H,.27],[x,H*.5,z0+.135]);
      for(let i=0;i<8;i++)shell.box(C.steel,[.13,.015,.06],[x,.25+i*.365,z0+.287]);
      for (const d of [-.03,.03]) shell.cyl(C.metal,.025,.025,H,[x+d,H*.5,z0+.295],undefined,undefined,8);
    }
    const glassMat = new StandardMaterial('room.glass', scene);
    glassMat.diffuseColor = hex('#a3ccc9');
    glassMat.specularColor = new Color3(0.5, 0.5, 0.5);
    glassMat.alpha = .15;
    glassMat.emissiveColor = hex('#50958c');
    glassMat.backFaceCulling = false;
    shell.box(C.rail, [0.03, 0.03, D - 0.6], [x1 - 0.14, 2.64, 0]);
    const rust=hex('#704e31'), putty=hex('#686955');
    const frameRng = new DeterministicRng(713);
    for (const w of WINDOWS) {
      const fx = x1 + 0.06;
      shell.box(C.frame, [0.05, 0.05, WIN_W], [fx, SILL + 0.025, w]);
      shell.box(C.frame, [0.05, 0.05, WIN_W], [fx, WIN_TOP - 0.025, w]);
      shell.box(C.frame, [0.05, 0.04, WIN_W], [fx, 2.02, w]);
      for (const dz of [-WIN_W / 2 + 0.025, 0, WIN_W / 2 - 0.025]) shell.box(C.frame, [0.05, WIN_TOP - SILL, 0.04], [fx, (SILL + WIN_TOP) / 2, w + dz]);
      shell.box(C.sill, [0.3, 0.04, WIN_W + 0.12], [x1 - 0.05, SILL + 0.005, w]);
      shell.box(C.rail,[.26,.014,WIN_W+.17],[x1-.045,SILL-.023,w]);
      // Recess each sash behind its weathered trim, with raised catches and
      // isolated strips of pale putty on the inner edge of the frame.
      shell.box(C.frame,[.13,.057,1.91],[x1-.026,2.51,w]);
      for(const side of [-1,1]){
        shell.box(C.frame,[.12,1.69,.066],[x1-.026,1.705,w+side*.924]);
        shell.box(C.trim,[.078,1.66,.027],[x1-.04,1.705,w+side*.963]);
        shell.box(rust,[.029,.096,.031],[fx-.041,1.50+side*.033,w+side*.017]);
        shell.cyl(C.metal,.009,.009,.041,[fx-.063,1.50+side*.033,w+side*.017],[0,0,Math.PI/2]);
        shell.box(C.rail,[.019,.021,.08],[fx-.088,1.50+side*.033,w+side*.043]);
        for(let i=0;i<5;i++) shell.torus(C.rail,.044,.006,[x1-.14,2.636,w+side*.82+(i-2)*.077],[Math.PI/2,0,0],undefined,10);
      }
      for(let i=0;i<28;i++){
        const z=w+.45*(frameRng.next(5)-2);
        const y=SILL+.075+frameRng.nextFloat()*1.38;
        shell.box(i%3 ? putty : rust,[.005,.012+frameRng.nextFloat()*.074,.007],[fx-.017,y,z+.008]);
      }
      for(const dz of [-.45,.45])shell.box(C.frame,[.032,WIN_TOP-SILL,.019],[fx,(SILL+WIN_TOP)/2,w+dz]);
      for(const h of [1.32,1.68,2.28])shell.box(C.frame,[.032,.018,WIN_W],[fx,h,w]);
      const pane = MeshBuilder.CreatePlane('room.glass.' + w, { width: WIN_W, height: WIN_TOP - SILL, sideOrientation: Mesh.DOUBLESIDE }, scene);
      pane.position.set(fx, (SILL + WIN_TOP) / 2, w);
      pane.rotation.y = Math.PI / 2;
      pane.material = glassMat;
      pane.isPickable = false;
      pane.freezeWorldMatrix();
    }

    this.haze=windowHaze(scene);
    // ── 前墙：黑板、粉笔槽、旧广播喇叭、考场规则。
    shell.box(C.boardFrame, [4.34, 1.39, 0.05], [0, 1.575, z0 + 0.025]);
    shell.box(C.boardFrame, [4.2, 0.03, 0.1], [0, 0.9, z0 + 0.08]);
    for (let i = 0; i < 5; i++) shell.cyl(CHALK[i % CHALK.length]!, 0.013, 0.013, 0.07, [-1.4 + i * 0.13, 0.922, z0 + 0.09], [0, 0.3 * i, Math.PI / 2], undefined, 6);
    shell.box(hex('#a0673a'), [0.15, 0.035, 0.06], [1.2, 0.93, z0 + 0.08]);
    shell.box(C.speaker, [.56,.29,.15], [0,2.61,z0+.075]);
    shell.box(C.grille, [.50,.23,.01], [0,2.61,z0+.152]);
    for(let i=-4;i<=4;i++) shell.box(C.speaker,[.50,.009,.01],[0,2.61+i*.024,z0+.161]);
    shell.box(C.steel,[.013,.22,.016],[.14,2.82,z0+.024]);
    shell.box(C.sill,[.113,.027,.008],[.15,2.528,z0+.17]);

    this.boardTex = new DynamicTexture('tex.board', { width: 2048, height: 610 }, scene, true);
    const board = this.texturedPlane(scene, 'room.board', 4.2, 1.25, this.boardTex, new Color3(.035, .05, .045));
    (board.material as StandardMaterial).diffuseColor=hex('#788783');
    board.position.set(0, 1.575, z0 + 0.052);
    board.rotation.y = Math.PI;
    this.rulesTex = new DynamicTexture('tex.rules', { width: 512, height: 726 }, scene, true);
    this.rulesTex.hasAlpha = true;
    const rules = this.texturedPlane(scene, 'room.rules', 0.6, 0.85, this.rulesTex, new Color3(0.2, 0.2, 0.19));
    rules.position.set(-3.05, 1.55, z0 + 0.012);
    rules.rotation.y = Math.PI;

    // ── 讲台：台阶、讲桌、点名册、粉笔盒、搪瓷杯、一摞空白卷子、椅子。
    shell.box(C.podium, [3.8, L.platformHeight, L.platformDepth], [0, L.platformHeight / 2, z0 + L.platformDepth / 2]);
    shell.box(C.podiumEdge, [3.82, 0.035, 0.035], [0, L.platformHeight - 0.015, z0 + L.platformDepth]);
    const lx = L.lectern.x;
    const lz = L.lectern.z;
    const top = L.platformHeight + 0.97;
    shell.box(C.lectern, [1.2, 0.93, 0.56], [lx, L.platformHeight + 0.465, lz]);
    shell.box(C.lecternTop, [1.28, 0.04, 0.62], [lx, top - 0.02, lz]);
    shell.box(C.lecternPanel, [1.0, 0.66, 0.02], [lx, L.platformHeight + 0.47, lz + 0.285]);
    shell.box(hex('#27498a'), [0.42, 0.012, 0.3], [lx - 0.05, top + 0.006, lz]);
    for (const s of [-1, 1]) shell.box(C.paper, [0.2, 0.012, 0.28], [lx - 0.05 + s * 0.105, top + 0.014, lz], [0, 0, -s * 0.04]);
    shell.box(C.white, [0.12, 0.08, 0.08], [lx + 0.45, top + 0.04, lz - 0.08]);
    shell.box(hex('#3a6ab8'), [0.122, 0.025, 0.082], [lx + 0.45, top + 0.05, lz - 0.08]);
    shell.cyl(C.red, 0.08, 0.075, 0.1, [lx - 0.46, top + 0.05, lz - 0.06], undefined, undefined, 12);
    shell.torus(C.white, 0.076, 0.01, [lx - 0.46, top + 0.1, lz - 0.06], undefined, undefined, 12);
    shell.box(C.paper, [0.22, 0.04, 0.3], [lx + 0.24, top + 0.02, lz + 0.1], [0, 0.1, 0]);

    // ── 后墙：一排储物柜、黑板报、挂钟、垃圾桶、扫把。
    for (let i = 0; i < 10; i++) {
      const x = -3.24 + i * 0.72;
      shell.box(LOCKERS[i % 2]!, [0.7, 0.82, 0.34], [x, 0.41, z1 - 0.17]);
      shell.box(C.handle, [0.01, 0.78, 0.006], [x, 0.41, z1 - 0.342]);
      for (const s of [-1, 1]) shell.box(C.handle, [0.02, 0.1, 0.02], [x + s * 0.04, 0.55, z1 - 0.35]);
    }
    const shelfRng = new DeterministicRng(9);
    for (let i = 0; i < 9; i++) {
      const h = 0.18 + shelfRng.nextFloat() * 0.1;
      shell.box(BOOKS[shelfRng.next(BOOKS.length)]!, [0.05, h, 0.24], [-3.4 + i * 0.8 + shelfRng.nextFloat() * 0.2, 0.82 + h / 2, z1 - 0.18], [0, 0, (shelfRng.nextFloat() - 0.5) * 0.3]);
    }
    shell.box(C.boardFrame, [3.42, 1.32, 0.03], [0, 1.62, z1 - 0.015]);
    const backTex = new DynamicTexture('tex.backboard', { width: 1024, height: 372 }, scene, true);
    drawBoardNewspaper(backTex);
    const backBoard = this.texturedPlane(scene, 'room.backboard', 3.3, 1.2, backTex, new Color3(.04,.055,.05));
    (backBoard.material as StandardMaterial).diffuseColor=hex('#83938d');
    backBoard.position.set(0, 1.62, z1 - 0.032);
    shell.cyl(C.clockRim, 0.42, 0.42, 0.05, [0, 2.62, z1 - 0.025], [Math.PI / 2, 0, 0], undefined, 24);
    const faceTex = new DynamicTexture('tex.clock', { width: 256, height: 256 }, scene, true);
    faceTex.hasAlpha = true;
    drawClockFace(faceTex);
    const face = this.texturedPlane(scene, 'room.clock', 0.37, 0.37, faceTex, new Color3(0.3, 0.3, 0.3));
    face.position.set(0, 2.62, z1 - 0.052);
    const handMat = flatMaterial(scene, 'room.clock.hand', hex('#1c1c20'));
    this.hourHand = this.clockHand(scene, 'hour', 0.1, 0.02, handMat, new Vector3(0, 2.62, z1 - 0.058));
    this.minuteHand = this.clockHand(scene, 'minute', 0.15, 0.012, handMat, new Vector3(0, 2.62, z1 - 0.062));
    shell.cyl(C.bin, 0.3, 0.24, 0.38, [3.78, 0.19, z1 - 0.2], undefined, undefined, 12);
    shell.cyl(C.broom, 0.025, 0.025, 1.2, [-3.86, 0.62, z1 - 0.12], [0.12, 0, -0.1], undefined, 6);
    shell.box(C.bristle, [0.26, 0.14, 0.06], [-3.8, 0.07, z1 - 0.2], [0.12, 0, -0.1]);

    // ── 天花：六盏日光灯（灯管单独一个发光网格）、两台吊扇。
    const tubes = new Kit(scene, 'tubes');
    const failing = new Kit(scene, 'tube.middle');
    // Heavier painted lintels interrupt the old concrete ceiling. Exposed
    // wiring is clipped to the beam rather than a full bright square grid.
    for(const z of [-1.3,1.3]) {
      shell.box(C.ceiling,[W,.153,.218],[0,H-.077,z]);
      shell.box(C.trim,[W,.012,.008],[0,H-.112,z+.112]);
      shell.box(C.steel,[W,.011,.01],[0,H-.068,z+.112]);
      for (let j=-3;j<=3;j++)shell.box(C.rail,[.024,.079,.017],[j*1.13,H-.078,z+.113]);
    }
    for (const fx of [-1.6,1.6]){
      shell.box(C.steel,[.028,.03,D],[fx,H-.023,0]);
      for(const fz of [-2.6,0,2.6]){
        for(const s of [-1,1]) shell.box(C.steel,[.21,.044,.05],[fx,H-.321,fz+s*.612]);
      }
    }
    for (const fx of [-1.6, 1.6]) {
      for (const fz of [-2.6, 0, 2.6]) {
        shell.box(C.fixture, [0.16, 0.05, 1.3], [fx, H - 0.3, fz]);
        for(const s of [-1,1]) {
          shell.box(C.steel,[.014,.041,1.3],[fx+s*.087,H-.317,fz],[0,0,s*.24]);
          shell.cyl(C.rail,.023,.016,.032,[fx,H-.163,fz+s*.5]);
          shell.box(C.frame,[.183,.016,.024],[fx,H-.35,fz+s*.621]);
        }
        for (const s of [-1, 1]) shell.cyl(C.metal, 0.008, 0.008, 0.28, [fx, H - 0.14, fz + s * 0.5], undefined, undefined, 4);
        const live = (fx>0 && fz===-2.6) || (fx<0 && fz===0);
        for (const s of [-1, 1]) (live ? (fz === 0 ? failing : tubes) : shell).cyl(live ? C.white : C.sill, 0.032, 0.032, 1.2, [fx + s * 0.035, H - 0.335, fz], [Math.PI / 2, 0, 0], undefined, 8);
      }
    }
    this.tubeMat = flatMaterial(scene, 'room.tube', Color3.White(), hex('#eef6ff'));
    this.tubeMat.disableLighting = true;
    const tubeMesh = tubes.merge('room.tubes', this.tubeMat);
    this.glow.addIncludedOnlyMesh(tubeMesh);
    this.failingTube = failing.merge('room.middle', this.tubeMat);
    this.glow.addIncludedOnlyMesh(this.failingTube);
    for (const [fx, fz] of FANS) {
      shell.cyl(C.metal, 0.03, 0.03, 0.3, [fx, H - 0.15, fz], undefined, undefined, 6);
      shell.cyl(C.fan, 0.26, 0.22, 0.1, [fx, H - 0.33, fz], undefined, undefined, 12);
      shell.ball(C.fan, [0.14, 0.08, 0.14], [fx, H - 0.39, fz], undefined, undefined, 8);
      const blades = new Kit(scene, 'fan');
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        blades.box(C.fanBlade, [0.8, 0.012, 0.13], [fx + Math.cos(a) * 0.48, H - 0.35, fz - Math.sin(a) * 0.48], [0, a, 0.04]);
        blades.box(C.metal, [0.14, 0.016, 0.04], [fx + Math.cos(a) * 0.12, H - 0.345, fz - Math.sin(a) * 0.12], [0, a, 0]);
      }
      const mesh = blades.merge('room.fan', vc);
      mesh.setPivotPoint(new Vector3(fx, H - 0.35, fz));
      mesh.rotation.y = fx * 0.7;
      this.fans.push(mesh);
    }

    // ── 课桌椅、每张桌上的卷子和文具、坐着的学生、玩家自己的腿。
    const desks = new Kit(scene, 'desks');
    const rng = new DeterministicRng(20260923);
    this.atmosphere = wear(scene, L);
    this.interiorReady = furnish(scene, L, m => this.addCaster(m));
    const occupied: {x:number; z:number}[] = [];
    L.rows.forEach((_, r) => L.cols.forEach((__, c) => {
      const d = L.desk(c, r);
      const seat = L.seat(c, r);
      const isPlayer = L.isPlayerSeat(c, r);
      const isEmpty = L.isEmptySeat(c, r);
      const books = rng.next(4);
      for (let k = 0; k < books; k++) desks.box(BOOKS[rng.next(BOOKS.length)]!, [0.2, 0.022, 0.27], [d.x - 0.12 + k * 0.05, 0.638 + k * 0.022, d.z - 0.03], [0, (rng.nextFloat() - 0.5) * 0.2, 0]);


      if (!isPlayer) desks.box(C.paper, [0.21, 0.003, 0.297], [d.x + (rng.nextFloat() - 0.5) * 0.06, 0.7665, d.z + 0.02], [0, (rng.nextFloat() - 0.5) * 0.25, 0]);
      if (!isPlayer && !isEmpty && rng.nextFloat() < 0.8) {
        desks.box(CASES[rng.next(CASES.length)]!, [0.19, 0.035, 0.055], [d.x - 0.19, 0.783, d.z - 0.15], [0, (rng.nextFloat() - 0.5) * 0.3, 0]);
      }
      if (!isPlayer && !isEmpty && rng.nextFloat() < 0.35) desks.cyl(BOTTLES[rng.next(BOTTLES.length)]!, 0.06, 0.065, 0.2, [d.x + 0.24, 0.865, d.z - 0.15], undefined, undefined, 10);
      if (isPlayer) {
        desks.box(C.white, [0.045, 0.012, 0.025], [d.x + 0.224, 0.772, d.z - 0.174], [0, 0.4, 0]);
        for (const s of [-1, 1]) {
          desks.limb(C.navy, 0.072, [seat.x + s * 0.09, 0.54, seat.z - 0.02], [seat.x + s * 0.1, 0.53, seat.z - 0.36]);
          desks.limb(C.navy, 0.06, [seat.x + s * 0.1, 0.53, seat.z - 0.36], [seat.x + s * 0.105, 0.1, seat.z - 0.4]);
          desks.ball(C.shoe, [0.12, 0.08, 0.21], [seat.x + s * 0.105, 0.045, seat.z - 0.45]);
        }
      }
      if (!isPlayer && !isEmpty) occupied.push(seat);
    }));
    const deskMesh = desks.merge('room.desks', vc);


    // ── 窗外的树影、教学楼与月色共用一块远景板。
    this.skyTex = new DynamicTexture('tex.sky', { width: 1024, height: 512 }, scene, true);
    drawSky(this.skyTex);
    const skyMat = new StandardMaterial('room.sky', scene);
    skyMat.diffuseColor = Color3.Black();
    skyMat.specularColor = Color3.Black();
    skyMat.emissiveTexture = this.skyTex;
    skyMat.disableLighting = true;
    skyMat.fogEnabled = false;
    const sky = MeshBuilder.CreatePlane('room.skyboard', { width: 54, height: 18 }, scene);
    sky.position.set(16, 3.5, 0);
    sky.rotation.y = Math.PI / 2;
    sky.material = skyMat;
    sky.isPickable = false;

    // ── 地面。
    const floorMat = new StandardMaterial('room.floor', scene);
    const floorTex = terrazzoTexture(scene, L);
    floorMat.diffuseTexture = floorTex;
    floorMat.specularColor = new Color3(.21,.25,.24);
    floorMat.specularPower = 27;
    const floor = MeshBuilder.CreateGround('room.floor', { width: W, height: D }, scene);
    floor.material = floorMat;

    const shellMesh = shell.merge('room.shell', vc);
    for (const m of [floor, shellMesh, deskMesh]) m.receiveShadows = true;
    this.addCaster(shellMesh);
    this.addCaster(deskMesh);
    this.studentsReady = buildClass(scene, occupied).then(students => {
      this.students.push(...students);
      for (const s of students) {
        this.addCaster(s.body);
        this.addCaster(s.head);
      }
    });

    const pd = L.playerDesk;
    this.desk = new Vector3(pd.x, L.deskSurface.y, pd.z);
    const bag = new Kit(scene, 'satchel');
    const { x, z } = L.desk(L.emptyCol, L.emptyRow);
    const y = this.desk.y;
    const canvas = hex('#773033'), trim = hex('#42212a');
    bag.box(canvas,[.31,.31,.15],[x,y+.155,z]);
    bag.ball(canvas,[.312,.13,.153],[x,y+.3,z]);
    bag.box(trim,[.26,.14,.045],[x,y+.1,z+.09]);
    bag.box(C.paper,[.092,.044,.002],[x+.046,y+.235,z+.077]);
    bag.torus(trim,.101,.016,[x,y+.366,z],[Math.PI/2,0,0]);
    const pair = new Kit(scene,'stranger');
    for (const side of [-1,1]) {
      bag.box(trim,[.034,.32,.03],[x+.103*side,y+.16,z-.08]);
      bag.box(C.metal,[.028,.012,.006],[x+.103*side,y+.155,z+.114]);
      const foot = pd.x+.445+side*.066;
      pair.ball(C.clockRim,[.105,.081,.23],[foot,.05,pd.z+.31]);
      pair.ball(C.shoe,[.075,.105,.097],[foot,.098,pd.z+.36]);
      pair.box(C.clockRim,[.087,.023,.024],[foot,.105,pd.z+.317]);
    }
    this.schoolbag = bag.merge('room.satchel',vc);
    this.shoes = pair.merge('room.stranger',vc);
    this.schoolbag.isPickable = this.shoes.isPickable = false;
    this.schoolbag.setEnabled(false);
    this.shoes.setEnabled(false);
    const surface = this.texturedPlane(scene, 'room.deskSurface', L.deskSurface.width, L.deskSurface.depth, wornDesk(scene), Color3.Black());
    surface.position.copyFrom(this.desk);
    surface.rotation.x = Math.PI / 2;
    surface.rotation.y = Math.PI;
    for (const m of [floor, shellMesh, deskMesh, sky, surface, board, backBoard, rules, face, tubeMesh]) {
      m.isPickable = false;
      m.freezeWorldMatrix();
    }
    this.alarm = new TransformNode('deskClock', scene);
    this.alarm.position.set(pd.x - 0.225, this.desk.y, pd.z - 0.084);
    this.alarm.rotation.y = 0.47 + Math.PI / 2;
    this.alarm.scaling.setAll(0.89);
    this.propReady = ImportMeshAsync(import.meta.env.BASE_URL + 'clock-h25.glb', scene).then(({ meshes }) => {
      meshes[0].parent = this.alarm;
      for (const part of meshes) {
        part.isPickable = false;
        this.addCaster(part);
      }
    });
    const pe = L.playerEye;
    this.eye = new Vector3(pe.x, L.eyeHeight, pe.z);
    const empty = L.seat(L.emptyCol, L.emptyRow);
    const [fanX, fanZ] = FANS[1]!;
    this.anomalySpots = [
      // 保持雨窗的观察方向，把脸放到纱帘和窗棂前，避免亮玻璃盖住眼睛。
      Vector3.Lerp(this.eye, new Vector3(x1 + .45, 1.75, 0), .76),
      new Vector3(fanX, H - 0.75, fanZ),
      new Vector3(empty.x, 1.08, empty.z),
      new Vector3(-1.75, 2.02, z0 + 0.1),
    ];
  }

  private texturedPlane(scene: Scene, name: string, w: number, h: number, tex: DynamicTexture, emissive: Color3): Mesh {
    const mesh = MeshBuilder.CreatePlane(name, { width: w, height: h }, scene);
    const mat = new StandardMaterial(name + '.mat', scene);
    mat.diffuseTexture = tex;
    mat.emissiveColor = emissive;
    mat.specularColor = Color3.Black();
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    return mesh;
  }

  private clockHand(scene: Scene, name: string, length: number, width: number, mat: StandardMaterial, at: Vector3): TransformNode {
    const pivot = new TransformNode('room.clock.' + name, scene);
    pivot.position.copyFrom(at);
    const hand = MeshBuilder.CreateBox('room.clock.' + name + '.mesh', { width, height: length, depth: 0.005 }, scene);
    hand.parent = pivot;
    hand.position.y = length / 2 - 0.015;
    hand.material = mat;
    hand.isPickable = false;
    return pivot;
  }

  configure(mode: Quality): void {
    this.fast = mode === 'fast';
    this.glow.isEnabled = mode !== 'fast';
    this.sun.shadowEnabled = mode !== 'fast';
    const map = this.shadows.getShadowMap()!;
    // Classroom and pupils stay seated. Use a contact shadow for the walking proctor.
    map.refreshRate = mode === 'high' ? 4 : 0;
    map.resetRefreshCounter();
  }

  addCaster(mesh: AbstractMesh): void {
    this.shadows.addShadowCaster(mesh, false);
  }

  private settleShoulders(): void {
    for (const { body } of this.glancing) {
      body.rotation.y = 0;
      body.freezeWorldMatrix();
    }
  }

  /** 开考时重画板书与规则墙。规则墙的第六条只有在你死过之后才会出现。 */
  refresh(title: string, header: string, hiddenRule: boolean): void {
    this.alarmTime = 0;
    this.settleShoulders();
    this.glancing.length = 0;
    this.glanceAge = 0;
    this.boardTitle = title;
    this.boardHeader = header;
    this.stare = 0;
    this.setStory(0);
    drawBlackboard(this.boardTex, title, header);
    drawRules(this.rulesTex, this.table, hiddenRule);
  }

  setStory(count: number): void {
    if (count === this.story) return;
    if ((count >= 4) !== (this.story >= 4)) {
      drawBlackboard(this.boardTex, this.boardTitle, count >= 4 ? this.table.get('paper.header.year_fmt').replace('{0}', '2006') + '    0601' : this.boardHeader);
    }
    this.schoolbag.setEnabled(count >= 4);
    this.failingTube.setEnabled(count < 5);
    this.shoes.setEnabled(count === 5 || count === 8);
    this.story = count;
    this.storyAge = 0;
  }

  update(dt: number, f: RoomFrame): void {
    this.storyAge += dt;
    this.alarmTime = Math.max(0, this.alarmTime - dt);
    this.alarm.rotation.z = Math.sin(this.alarmTime * 71) * this.alarmTime * 0.07;
    this.alarm.position.y = this.desk.y + Math.abs(this.alarm.rotation.z) * 0.035;
    for (const fan of this.fans) fan.rotation.y += dt * FAN_RPS * Math.PI * 2;

    const minutes = ((f.wallClockMinutes % 720) + 720) % 720;
    this.minuteHand.rotation.z = -((minutes % 60) / 60) * Math.PI * 2;
    this.hourHand.rotation.z = -(minutes / 720) * Math.PI * 2;

    // The vision frustum cannot include the ceiling when reading a paper or
    // phone. Avoid the offscreen glow pass and both blur passes in that view.
    const camera = this.scene.activeCamera;
    const reading = camera instanceof UniversalCamera && camera.rotation.x > camera.fov * .5 + .16;
    const level = Math.max(0, Math.min(1, f.lights));
    this.glow.inView = !reading;
    this.haze.isVisible=!reading && !this.fast;
    this.haze.material!.alpha=.078*level;
    this.roomTime += dt;
    const rate = f.stare > this.stare ? .99 : 2.15;
    this.stare += (f.stare - this.stare) * (1 - Math.exp(-dt * rate));
    const dread = this.stare;
    const dip = Math.max(0, Math.sin(this.roomTime * .51) - .95) * 2.6;
    const voltage = 1 - dip * (.5+.5*Math.cos(this.roomTime*3.6));
    this.atmosphere(dt,level,dread,this.fast,this.hallDark,f.rainCurtain,f.rainPrint);
    this.corridor(dt, f.teacher, level * voltage, this.hallDark);
    this.hemi.intensity = .05 + (this.story >= 5 ? .395 : .49) * level * voltage;
    this.hemi.diffuse.set(.48+.06*dread, .78-.15*dread, .77-.12*dread);
    this.sun.intensity = (this.fast ? .43 : 1.64) * level;
    this.tubeMat.emissiveColor.set(.46 * level * voltage, (.73-.18*dread)*level*voltage, (.65-.14*dread)*level*voltage);
    this.skyTex.level = .6 + 1.24 * level;
    this.scene.fogColor.set(.044+.03*dread,.15-.04*dread,.149-.034*dread);
    this.scene.fogDensity = .101+.014*dread;

    // 等镜头离开纸面，才从看得见的同学中挑一次。转动镜头不会让全班接力指路。
    const spot = f.anomalySpot;
    if (!spot) {
      if (this.glancing.length && this.glanceAge < GLANCE_END) this.settleShoulders();
      this.glancing.length = 0;
      this.glanceAge = 0;
    } else if (!this.glancing.length && !reading && camera) {
      const forward = camera.getDirection(Vector3.Forward());
      const visible = this.students.filter(s => camera.isInFrustum(s.head) &&
        Vector3.Dot(forward, s.neck.subtract(f.eye).normalize()) > .65);
      // 近处先抬下巴，另一名靠近异象的同学稍后跟着看。
      const first = visible.sort((a, b) => Vector3.DistanceSquared(a.neck, f.eye) - Vector3.DistanceSquared(b.neck, f.eye)).shift();
      const second = visible.sort((a, b) => Vector3.DistanceSquared(a.neck, spot) - Vector3.DistanceSquared(b.neck, spot))[0];
      if (first) this.glancing.push(first);
      if (second) this.glancing.push(second);
      for (const s of this.glancing) {
        s.body.unfreezeWorldMatrix();
        s.body.setPivotPoint(s.head.position);
      }
    }
    if (this.glancing.length && this.glanceAge < GLANCE_END) {
      this.glanceAge += dt;
      if (this.glanceAge >= GLANCE_END) this.settleShoulders();
    }

    // Low-amplitude breathing needs much fewer updates than a deliberate turn.
    this.poseAge += dt;
    const turning = Math.abs(f.stare - dread) > .01 || (this.glanceAge > 0 && this.glanceAge < GLANCE_END);
    if (reading || (!turning && this.poseAge < 1 / (this.fast ? 12 : 24))) return;
    this.poseAge = 0;
    this.students.forEach((s, i) => {
      const front = Math.abs(s.neck.x - this.desk.x) < .3 && s.neck.z < this.desk.z && s.neck.z > this.desk.z - 1.7;
      const stopped = this.story >= 8 || (this.story >= 7 && i % 2 === 0) || (this.story >= 3 && front);
      const alreadyTurned = front && this.story > 3 || this.story > 7 && i % 2 === 0 || this.story > 8;
      const turn = stopped && !spot ? alreadyTurned ? 1 : Math.min(1, this.storyAge * 1.1 - (i % 6) * .09) : 0;
      const t = Math.max(0, turn, Math.min(1, this.stare * 1.5 - (i % 6) * 0.08));
      const eased = t * t * (3 - 2 * t);
      const target = wrapAngle(yawTo(s.neck.x, s.neck.z, f.eye.x, f.eye.z) - s.yaw);
      const breath = stopped ? 0 : Math.sin(this.roomTime*(1.45+i%4*.31)+2*i);
      s.glints.isVisible = eased > .74;
      s.head.rotation.y = target*eased + s.tilt*(1-eased);
      s.head.rotation.x = (.041*breath-.04+.5*s.tilt)*(1-eased) - .44*eased;
      s.head.rotation.z = s.tilt*(.6+eased) + .03*breath;
      if (spot && this.glanceAge < GLANCE_END && this.glancing.includes(s)) {
        const lead = this.glancing[0] === s;
        const age = Math.max(0, this.glanceAge - (lead ? 0 : .18));
        const u = Math.min(1, age / .32, (GLANCE_END - this.glanceAge) / .42);
        const blend = u * u * (3 - 2 * u);
        const yaw = wrapAngle(yawTo(s.neck.x, s.neck.z, spot.x, spot.z) - s.yaw);
        const pitch = -Math.atan2(spot.y - s.neck.y, Math.hypot(spot.x - s.neck.x, spot.z - s.neck.z));
        s.glints.isVisible = age > 0 && age < .54;
        s.body.rotation.y = Math.max(-1, Math.min(1, yaw)) * (lead ? .19 : .1) * blend;
        s.head.rotation.y += (Math.max(-1.48, Math.min(1.48, yaw)) - s.head.rotation.y) * blend;
        s.head.rotation.x += (Math.max(-.94, pitch - .12) - s.head.rotation.x) * blend;
      }
    });
  }
}
