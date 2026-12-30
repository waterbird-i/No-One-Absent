import { DynamicTexture, MeshBuilder, StandardMaterial, Color3, VertexBuffer, type Vector3, type Mesh, type Scene } from '../babylon';
import { GazeState, LedgerEntryKind, type ExamSession } from '../core';
import { hex, Kit, vertexColorMaterial } from './lowpoly';
import { bubbleX, hitOnCard, lineY, PAPER_H, PAPER_TEX_H as H, PAPER_TEX_W as W, PAPER_W, RADIUS } from './paperLayout';

/** 涂卡区只画行号、选项和玩家自己的笔迹，年份印在框外。 */
export class PaperView {
  readonly mesh: Mesh;
  private readonly texture: DynamicTexture;
  private readonly stock: HTMLCanvasElement;
  private readonly submitBar: Mesh;
  private readonly pencil: Mesh;
  private returning = false;
  private accentLeft = 0;
  private readonly cornerLight = new Float32Array(16).fill(1);
  private shade = 0;
  private row = 0;
  get current() { return this.row; }
  set current(value: number) {
    this.row = value;
    this.returning = false;
    this.accentLeft = 0;
    this.pencil.position.y = PAPER_H * (.5 - lineY(value) / H);
    this.pencil.rotation.z = 1.84 - .072 * value;
  }

  constructor(scene: Scene, deskTop: Vector3) {
    this.mesh = MeshBuilder.CreatePlane('paper', { width: PAPER_W, height: PAPER_H }, scene);
    this.mesh.position.set(deskTop.x, deskTop.y + 0.002, deskTop.z + 0.02);
    this.mesh.rotation.x = Math.PI / 2;
    this.mesh.rotation.y = Math.PI;
    this.texture = new DynamicTexture('paper.tex', { width: W, height: H }, scene, true);
    this.stock = makeStock();
    const m = new StandardMaterial('paper.mat', scene);
    m.diffuseTexture = this.texture;
    m.emissiveColor = new Color3(.44, .46, .43);
    m.specularColor = Color3.Black();
    this.mesh.material = m;
    this.mesh.receiveShadows = true;
    this.mesh.setVerticesData(VertexBuffer.ColorKind, this.cornerLight, true, 4);

    const pen = new Kit(scene, 'pencil');
    pen.cyl(hex('#222229'), .002, .0003, .004, [0,.002,0]);
    pen.cyl(hex('#d4ab7d'), .009, .002, .016, [0,.012,0], undefined, undefined, 6);
    pen.cyl(hex('#2b2b33'), .009, .009, .118, [0,.079,0], undefined, undefined, 6);
    pen.cyl(hex('#b69b64'), .0093, .0093, .006, [0,.141,0]);
    pen.cyl(hex('#872f25'), .009, .009, .008, [0,.148,0]);
    this.pencil = pen.merge('paper.pencil', vertexColorMaterial(scene, 'pencil.wood'));
    this.pencil.parent = this.mesh;
    this.pencil.isPickable = false;
    this.pencil.position.set(-PAPER_W/2 + .014, 0, -.005);
    this.current = 0;

    this.submitBar = MeshBuilder.CreatePlane('paper.submit', { width: PAPER_W * 0.8, height: 0.002 }, scene);
    this.submitBar.parent = this.mesh;
    this.submitBar.position.set(0, PAPER_H / 2 - .013, -.001);
    const bar = new StandardMaterial('paper.submit.mat', scene);
    bar.diffuseColor = new Color3(.56, .13, .09);
    bar.emissiveColor = new Color3(.3, .05, .04);
    bar.specularColor = Color3.Black();
    this.submitBar.material = bar;
    this.submitBar.isPickable = false;
    this.submitBar.setEnabled(false);
  }

  setSubmitProgress(progress: number): void {
    this.submitBar.setEnabled(progress > 0);
    this.submitBar.scaling.x = Math.max(.001, Math.min(1, progress));
  }

  onPhoneToggle(open: boolean, session: ExamSession): void {
    this.returning = !open;
    if (this.accentLeft > 0) {
      this.accentLeft = 0;
      this.draw(session);
    }
  }

  updatePencil(dt: number, session: ExamSession): void {
    if (this.returning && !session.phoneOut && session.gaze.state === GazeState.Paper && !session.inputLocked && !session.warning) {
      this.returning = false;
      this.accentLeft = .6;
      this.draw(session);
    }
    const t = .6 - this.accentLeft;
    const tap = t < .3 ? Math.sin(t / .3 * Math.PI) : 0;
    this.pencil.position.x = -PAPER_W/2 + .014 + .002*tap;
    this.pencil.position.z = -.005 + .004*tap;
    this.pencil.rotation.x = -.026*tap;
    if (this.accentLeft > 0) {
      this.accentLeft = Math.max(0, this.accentLeft - dt);
      if (!this.accentLeft) this.draw(session);
    }
  }

  /** A moving penumbra under the desk lamp stays readable even with shadow maps disabled. */
  shadeFromTeacher(x: number, z: number, windowShade = 0, dt = 0, turn = 0): void {
    const dx = x - this.mesh.position.x;
    const dz = z - this.mesh.position.z;
    this.shade += (windowShade - this.shade) * (1 - Math.exp(-dt * 9));
    let changed = false;
    for (let i = 0; i < 4; i++) {
      // The sheet faces -Z. Its lower-left UV corner is on the +X, +Z side.
      const side = i === 0 || i === 3 ? 1 : -1;
      const near = i < 2 ? 1 : -1;
      const distance = Math.hypot(dx - side * (.27 + .16 * turn), dz - near * .28);
      const density = Math.min(1, Math.max(0, (1.65 - distance) / 1.25));
      // 远处走廊只切掉纸张右缘的反光，不扩大近身阴影的半径。
      const occluded = side < 0 ? .33 * this.shade * (near > 0 ? .56 : 1) : 0;
      const light = 1 - .44 * density * density - occluded;
      if (Math.abs(this.cornerLight[i * 4] - light) < .005) continue;
      changed = true;
      this.cornerLight.fill(light, i * 4, i * 4 + 3);
    }
    if (changed) this.mesh.updateVerticesData(VertexBuffer.ColorKind, this.cornerLight);
  }

  hitTestAtCenter() {
    const canvas = this.mesh.getScene().getEngine().getRenderingCanvas();
    return canvas ? this.hitTest(canvas.clientWidth / 2, canvas.clientHeight / 2) : null;
  }

  hitTest(x: number, y: number) {
    const hit = this.mesh.getScene().pick(x, y, m => m === this.mesh);
    const uv = hit?.getTextureCoordinates();
    return uv ? hitOnCard(uv.x * W, (1 - uv.y) * H) : null;
  }

  private hover: ReturnType<typeof hitOnCard> = null;
  setHover(hit: ReturnType<typeof hitOnCard>, session: ExamSession): void {
    if (hit?.row === this.hover?.row && hit?.choice === this.hover?.choice) return;
    this.hover = hit;
    this.draw(session);
  }

  flip(delta: number, session: ExamSession): void {
    const n = session.questions.length;
    this.current = (this.current + delta + n) % n;
    this.draw(session);
  }

  private pending: ExamSession | null = null;

  draw(session: ExamSession): void {
    if (!this.pending) {
      this.mesh.getScene().onBeforeRenderObservable.addOnce(() => {
        const latest = this.pending!;
        this.pending = null;
        this.paint(latest);
      });
    }
    this.pending = session;
  }

  private paint(session: ExamSession): void {
    const g = this.texture.getContext() as CanvasRenderingContext2D;
    g.drawImage(this.stock, 0, 0);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const previous = session.run.ledger.at(-1);
    g.save();
    g.translate(W - 132, H - 33);
    g.rotate(-.027);
    g.font = 'bold 47px Georgia, serif';
    g.fillStyle = g.strokeStyle = '#8a3327';
    g.lineWidth = 3;
    g.strokeRect(-74,-27,148,53);
    g.fillText(String(session.context.year), 0, -2);
    if (previous?.kind === LedgerEntryKind.Death) {
      g.fillStyle = '#59594e';
      g.fillText(String(previous.year), -163, -6);
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(-228, 5);
      g.lineTo(-101,-15);
      g.stroke();
    }
    g.restore();
    if (session.config.useLetters && session.enoughFilled && session.filled < session.questions.length) {
      const y = lineY(session.minimumRows - 1);
      g.save();
      g.fillStyle = g.strokeStyle = '#873528';
      g.lineWidth = 3;
      g.strokeRect(909, y - 46, 48, 92);
      g.font = 'bold 36px SimSun, serif';
      const mark = session.table.get('ui.paper.hand_in');
      g.fillText(mark[0], 933, y - 20);
      g.fillText(mark[1], 933, y + 20);
      g.textAlign = 'left';
      g.font = 'bold 42px SimSun, serif';
      g.fillText(session.table.get('ui.paper.eligible'), 48, H - 32, 580);
      g.restore();
    }
    session.questions.forEach(({ selected }, row) => {
      const y = lineY(row);
      const active = this.current === row;
      const hovered = this.hover?.row === row;
      if (hovered) {
        g.fillStyle = '#dea2304d';
        g.fillRect(56, y - 64, W - 112, 128);
      }
      const accent = active && this.accentLeft > 0;
      if (active) {
        g.fillStyle = accent ? '#93432b44' : '#80433122';
        g.fillRect(56, y - 64, W - 112, 128);
        g.fillStyle = '#803127';
        g.beginPath();
        g.moveTo(58, y - 17);
        g.lineTo(81, y);
        g.lineTo(58, y + 17);
        g.fill();
        g.fillRect(60, y + 32, 130, accent ? 7 : 4);
        if (accent) g.fillRect(60, y + 60, W - 120, 4);
      }
      g.fillStyle = accent ? '#4a0b09' : active ? '#74241e' : '#444537';
      g.font = active ? 'bold 58px Georgia, serif' : 'bold 50px Georgia, serif';
      g.fillText(String(row + 1).padStart(2, '0'), 144, y);
      for (let col = 0; col < 4; col++) {
        const x = bubbleX(col);
        const filled = selected === col;
        if (hovered && this.hover?.choice === col) {
          g.beginPath();
          g.ellipse(x, y, RADIUS * 1.17 + 9, RADIUS + 9, 0, 0, Math.PI * 2);
          g.strokeStyle = '#a44717';
          g.lineWidth = 7;
          g.stroke();
        }
        g.beginPath();
        g.ellipse(x, y, RADIUS * 1.17, RADIUS, 0, 0, Math.PI * 2);
        g.strokeStyle = '#42453b';
        g.lineWidth = 3;
        g.stroke();
        if (filled) {
          g.fillStyle = '#2d3332';
          g.fill();
          g.save();
          g.clip();
          g.strokeStyle = '#a9b1a022';
          for (let i = -59; i < 70; i += 5) {
            g.beginPath();
            g.moveTo(x - 55, y + i + 18);
            g.lineTo(x + 55, y + i - 14);
            g.stroke();
          }
          g.restore();
        }
        g.font = 'bold 52px Georgia, serif';
        g.fillStyle = filled ? '#e7e1cc' : '#30332d';
        g.fillText('ABCD'[col], x, y + 3);
      }
    });
    this.texture.update();
  }
}

/** Fixed grain, folds and age marks stay still while the player writes. */
function makeStock(): HTMLCanvasElement {
  const stock = document.createElement('canvas');
  stock.width = W;
  stock.height = H;
  const g = stock.getContext('2d')!;
  const shade = g.createLinearGradient(0, 0, W, H);
  shade.addColorStop(0, '#b9c2b2');
  shade.addColorStop(.37, '#e6e3c9');
  shade.addColorStop(.7, '#dbd6b8');
  shade.addColorStop(1, '#bdba9e');
  g.fillStyle = shade;
  g.fillRect(0, 0, W, H);
  let seed = 713;
  const random = () => (seed = Math.imul(seed, 16807) >>> 0) / 4294967296;
  g.fillStyle = '#4f45331c';
  for (let i = 0; i < 13000; i++) g.fillRect(random() * W, random() * H, 1 + random() * 3, 1 + random());
  for (const y of [510, 938]) {
    const fold = g.createLinearGradient(0, y - 12, 0, y + 16);
    fold.addColorStop(0, '#403b3100');
    fold.addColorStop(.44, '#403b3129');
    fold.addColorStop(.5, '#fffce952');
    fold.addColorStop(1, '#fffce900');
    g.fillStyle = fold;
    g.fillRect(0, y - 12, W, 28);
  }
  g.strokeStyle = '#4d473ba0';
  g.lineWidth = 3;
  g.strokeRect(42, 66, W - 84, H - 132);
  g.strokeStyle = '#4d473b62';
  g.lineWidth = 1.5;
  g.strokeRect(51, 75, W - 102, H - 150);
  for (let i = 1; i < 9; i++) {
    g.beginPath();
    g.moveTo(60, lineY(i - .5));
    g.lineTo(W - 60, lineY(i - .5));
    g.stroke();
  }
  return stock;
}
