import { DynamicTexture, Texture, type Scene } from '../babylon';
import { DeterministicRng, type ClassroomLayout, type StringTable } from '../core';

/**
 * 教室里所有「画出来」的东西：水磨石地面、黑板粉笔字、考场规则、黑板报、钟面、窗外。
 * 文字一律从 String Table 取；这里只决定怎么画。
 */
const SANS = '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
const HAND = '"Kaiti SC", "STKaiti", "KaiTi", "Noto Serif SC", serif';

function ctxOf(t: DynamicTexture): CanvasRenderingContext2D {
  return t.getContext() as CanvasRenderingContext2D;
}

export function wornDesk(scene: Scene): DynamicTexture {
  const t = new DynamicTexture('tex.desk', {width: 1200, height: 840}, scene, true);
  const g = ctxOf(t);
  const rng = new DeterministicRng(713);
  const base = g.createRadialGradient(600, 460, 140, 600, 420, 750);
  base.addColorStop(0, '#bd926f');
  base.addColorStop(1, '#715035');
  g.fillStyle = base;
  g.fillRect(0, 0, 1200, 840);
  for (let i = 0; i < 3300; i++) {
    const x = rng.next(1300) - 100;
    const y = rng.next(840);
    g.strokeStyle = i % 3 ? '#34170529' : '#fee1bd38';
    g.lineWidth = 0.6 + rng.nextFloat() * 2;
    g.beginPath();
    g.moveTo(x, y);
    if (i % 13) g.quadraticCurveTo(x + 110, y - 2, x + rng.next(510), y + rng.next(7) - 3);
    else g.lineTo(x + rng.next(124) - 60, y + rng.next(98) - 50);
    g.stroke();
  }
  g.lineWidth = 5;
  g.strokeStyle = '#3c24166a';
  for (let i = 0; i < 3; i++) {
    g.beginPath();
    g.arc(160 + rng.next(7), 250 + rng.next(4), 81 + i * 2, 0.6, 5.8);
    g.stroke();
  }
  for (let i = 0; i < 3; i++) {
    const x = 68 + 64 * i;
    g.strokeStyle = '#49150cbc';
    g.beginPath();
    for (let j = 0; j < 4; j++) {
      g.moveTo(x + j * 12, 578 + rng.next(8));
      g.lineTo(x + j * 12 + rng.next(7), 625 + rng.next(7));
    }
    g.moveTo(x - 4, 624);
    g.lineTo(x + 48, 585);
    g.stroke();
  }
  // The paper, pen, eraser and bell have fixed desk positions. The bevels
  // and soft shadows stay sharp without an extra light or shadow map.
  g.save();
  g.shadowColor = '#190d0cbe';
  g.shadowBlur = 19;
  g.shadowOffsetX = 4;
  g.shadowOffsetY = 14;
  g.fillStyle = '#392a21';
  g.fillRect(304, 41, 592, 840);
  g.save();
  g.translate(200, 142);
  g.rotate(-.40);
  g.fillRect(-40, -18, 80, 36);
  g.restore();
  g.beginPath();
  g.moveTo(271, 379);
  g.lineTo(169, 661);
  g.lineWidth = 13;
  g.strokeStyle='#310f0c8f';
  g.stroke();
  g.restore();
  g.save();
  g.translate(1054, 254);
  g.scale(1,.6);
  const shadow=g.createRadialGradient(0,0,4,0,0,136);
  shadow.addColorStop(0,'#130807d8');
  shadow.addColorStop(.5,'#1707077f');
  shadow.addColorStop(1,'#17070700');
  g.fillStyle=shadow;
  g.fillRect(-136,-136,272,272);
  g.restore();
  const light = g.createLinearGradient(0, 0, 1200, 580);
  light.addColorStop(0, '#18283791');
  light.addColorStop(.4, '#ddab6c00');
  light.addColorStop(.72, '#ffe3ae3a');
  light.addColorStop(.73, '#141c221d');
  light.addColorStop(.75, '#141c2220');
  light.addColorStop(.76, '#ffe3ae42');
  light.addColorStop(1, '#20242872');
  g.fillStyle = light;
  g.fillRect(0,0,1200,840);
  // Rust residue and three fading drag marks on the right-hand edge.
  for(let j=0;j<3;j++){
    const x=913+j*19;
    const ink=g.createLinearGradient(x,458,x+165,745);
    ink.addColorStop(0,'#530e0d00');
    ink.addColorStop(.62,'#65150e78');
    ink.addColorStop(1,'#3f0907c4');
    g.strokeStyle=ink;
    for(let k=0;k<15;k++){
      g.lineWidth=.35+rng.nextFloat()*1.5;
      g.beginPath();
      g.moveTo(x+rng.next(17),460+rng.next(150));
      g.bezierCurveTo(x+42,640,x+36,651,x+172+rng.next(8),710+j*9+rng.next(8));
      g.stroke();
    }
  }
  for(let k=0;k<80;k++){
    const x=980+rng.next(196),y=680+rng.next(83);
    g.fillStyle=k%3?'#50120b5f':'#4d1b15a1';
    g.beginPath();g.arc(x,y,rng.nextFloat()**4*6+1,0,Math.PI*2);g.fill();
  }
  g.fillStyle='#28180d8e';
  for(let k=0;k<200;k++)g.fillRect(rng.next(1200),836-rng.next(4),rng.next(20),rng.next(8));
  t.update();
  return t;
}

/** Floor atlas in world metres, centered at (0,0). Bake penumbra, the
 * window-light pattern and door spill into the tiles with no blended overdraw. */
export function terrazzoTexture(scene: Scene, layout: ClassroomLayout): DynamicTexture {
  const pixels = 192;
  const W = layout.width * pixels, H = layout.depth * pixels;
  const t = new DynamicTexture('tex.floor', { width: W, height: H }, scene, true);
  const g = ctxOf(t);
  const rng = new DeterministicRng(77);
  const tile = document.createElement('canvas');
  tile.width = tile.height = Math.round(1.2 * pixels);
  const b = tile.getContext('2d')!;
  b.fillStyle = '#a9a596';
  b.fillRect(0, 0, tile.width, tile.height);
  const chips = ['#847f72', '#d0cabc', '#6a645e', '#b7ad9c', '#bab6ac', '#6f8a86'];
  for (let i = 0; i < 3000; i++) {
    b.fillStyle = chips[rng.next(chips.length)]!;
    b.fillRect(rng.next(tile.width), rng.next(tile.height), 0.5 + rng.nextFloat() * 1.1, 0.7);
  }
  for (const p of [0, tile.width / 2]) {
    b.fillStyle = '#4d514ae6';
    b.fillRect(p, 0, 1, tile.height);
    b.fillRect(0, p, tile.width, 1);
    b.fillStyle = '#e5ddd399';
    b.fillRect(p + 1, 0, 1, tile.height);
    b.fillRect(0, p + 1, tile.width, 1);
  }
  g.fillStyle = g.createPattern(tile, 'repeat')!;
  g.fillRect(0, 0, W, H);
  g.save();
  g.setTransform(pixels, 0, 0, -pixels, W / 2, H / 2);
  const halo = (x:number, z:number, width:number, depth:number, color:string) => {
    g.save();
    g.translate(x,z);
    g.scale(width,depth);
    const gradient = g.createRadialGradient(0,0,.06,0,0,1);
    gradient.addColorStop(0,color);
    gradient.addColorStop(1,color.slice(0,7)+'00');
    g.fillStyle=gradient;
    g.fillRect(-1,-1,2,2);
    g.restore();
  };
  // Cold moonlight through the mullions. Use the light's horizontal slope.
  g.save();
  g.transform(1,-.54,0,1,0,2.16);
  for(const z of [-2.6,0,2.6]){
    const light = g.createLinearGradient(1.3,0,3.45,0);
    light.addColorStop(0,'#a6e1ed00');
    light.addColorStop(.26,'#b4f2fa88');
    light.addColorStop(.86,'#d3faffaf');
    light.addColorStop(1,'#b4f2fa00');
    g.fillStyle=light;
    for(let j=0;j<4;j++) for(let k=0;k<4;k++) {
      g.fillRect(1.35+j*.52,z-.88+k*.45,.48,.414);
    }
  }
  g.restore();
  for (const x of [-4,4]) halo(x,0,.99,9,'#01171bda');
  for (const z of [-4.5,4.5]) halo(0,z,8,.95,'#021417e6');
  halo(-3.8,-3.7,2.5,.82,'#e35132f2');
  halo(-3.8,-3.7,1.45,.28,'#ffbb82cf');
  for (const z of layout.rows) for (const x of layout.cols) {
    halo(x,z+.18,.79,.97,'#080c109d');
    halo(x,z+.04,.52,.45,'#080c1068');
    halo(x,z+.45,.44,.46,'#090e1078');
    for (const side of [-1,1]) for(const end of [-1,1]) {
      halo(x+side*.272,z+end*.179,.085,.105,'#0a0c11ca');
      halo(x+side*.18,z+.45+end*.164,.07,.085,'#0a0c11c0');
    }
  }
  // Boot prints emerge from the aisle and end by the empty chair.
  for (let i=0;i<11;i++) {
    const side = i % 2 ? 1 : -1;
    g.save();
    g.translate(.10*side, 3.4-.4*i);
    g.rotate(.11*side+rng.nextFloat()*.1);
    g.fillStyle = 'rgba(63,24,18,'+(.31+.027*i)+')';
    g.beginPath();
    g.ellipse(0,-.05,.047,.064,0,0,Math.PI*2);
    g.ellipse(0,.064,.038,.031,0,0,Math.PI*2);
    g.fill();
    for(let j=0;j<6;j++)g.fillRect(-.041,-.089+.016*j,.082,.007);
    g.restore();
  }
  g.restore();
  t.update();
  t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE;
  t.anisotropicFilteringLevel = 4;
  return t;
}

/** 粉笔字：叠几层带抖动的半透明笔画，再用黑板色点掉一些颗粒。 */
function chalk(g: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, color: string, rng: DeterministicRng): void {
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  for (let i = 0; i < 4; i++) {
    g.globalAlpha = 0.34;
    g.fillText(text, x + (rng.nextFloat() - 0.5) * 5, y + (rng.nextFloat() - 0.5) * 5);
  }
  g.globalAlpha = 1;
  const w = g.measureText(text).width;
  g.fillStyle = 'rgba(38, 73, 59, 0.55)';
  for (let i = 0; i < w * 1.4; i++) g.fillRect(x - w / 2 + rng.nextFloat() * w, y - 70 + rng.nextFloat() * 140, 2, 2);
}

export function drawBlackboard(t: DynamicTexture, title: string, header: string): void {
  const g = ctxOf(t);
  const { width: W, height: H } = t.getSize();
  const rng = new DeterministicRng(5);
  g.fillStyle = '#26493b';
  g.fillRect(0, 0, W, H);
  // 上节课没擦干净的粉笔灰。
  for (let i = 0; i < 30; i++) {
    g.fillStyle = 'rgba(230, 240, 230, ' + (0.02 + rng.nextFloat() * 0.045).toFixed(3) + ')';
    g.beginPath();
    g.ellipse(rng.nextFloat() * W, rng.nextFloat() * H, 60 + rng.nextFloat() * 240, 18 + rng.nextFloat() * 60, rng.nextFloat() * 0.6 - 0.3, 0, Math.PI * 2);
    g.fill();
  }
  for(let i=0;i<55;i++) {
    const x=35+rng.next(295), y=45+rng.next(505);
    g.strokeStyle='rgba(188,197,179,.24)';
    g.lineWidth=3;
    g.beginPath();g.moveTo(x,y);g.lineTo(x+12,y+57);g.stroke();
  }
  for(let i=0;i<5;i++){
    g.strokeStyle='rgba(220,230,202,.25)';
    g.beginPath();g.arc(W*.885,H*.47,112+i*8,0,Math.PI*1.96);g.stroke();
  }
  chalk(g, title, W / 2, H * 0.36, 'bold 150px ' + SANS, '#f3f3ea', rng);
  chalk(g, header, W / 2, H * 0.7, '92px ' + SANS, '#f6e27f', rng);
  g.strokeStyle = 'rgba(243, 243, 234, 0.5)';
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(W * 0.3, H * 0.52);
  g.lineTo(W * 0.7, H * 0.53);
  g.stroke();
  t.update();
}

/** 逐字折行（中文没有空格可断）。返回下一行的 y。 */
function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number): number {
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

/**
 * 考场规则（被撕掉一角）。hidden = 第六条：死过一次之后，最下面多了一行手写的红字。
 */
export function drawRules(t: DynamicTexture, table: StringTable, hidden: boolean): void {
  const g = ctxOf(t);
  const { width: W, height: H } = t.getSize();
  g.clearRect(0, 0, W, H);
  g.fillStyle = '#f2eee2';
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(W - 84, 0);
  g.lineTo(W - 52, 34);
  g.lineTo(W - 70, 58);
  g.lineTo(W - 30, 80);
  g.lineTo(W, 108);
  g.lineTo(W, H);
  g.lineTo(0, H);
  g.closePath();
  g.fill();
  g.fillStyle = '#b8282a';
  g.fillRect(0, 0, W - 96, 14);
  g.fillStyle = 'rgba(240, 214, 120, 0.55)';
  g.fillRect(18, 22, 70, 26);
  g.fillRect(18, H - 48, 70, 26);
  g.fillRect(W - 88, H - 48, 70, 26);

  g.fillStyle = '#b8282a';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = 'bold 56px ' + SANS;
  g.fillText(table.get('rule.wall.title'), W / 2, 104);
  g.fillStyle = '#1e1c1a';
  g.textAlign = 'left';
  g.font = '27px ' + SANS;
  let y = 170;
  for (let i = 1; i <= 5; i++) y = wrap(g, table.get('rule.wall.0' + i), 44, y, W - 88, 38) + 14;
  g.fillStyle = '#6d675e';
  g.textAlign = 'right';
  g.font = '24px ' + SANS;
  g.fillText(table.get('rule.wall.footer'), W - 40, H - 70);
  if (hidden) {
    g.save();
    g.translate(48, y + 26);
    g.rotate(-0.035);
    g.fillStyle = '#9e1515';
    g.textAlign = 'left';
    g.font = '30px ' + HAND;
    wrap(g, table.get('rule.wall.hidden_06'), 0, 0, W - 110, 40);
    g.restore();
  }
  t.update();
}

/** 后墙的黑板报：没有字，只有色块、花边和画 —— 从座位上本来也看不清。 */
export function drawBoardNewspaper(t: DynamicTexture): void {
  const g = ctxOf(t);
  const { width: W, height: H } = t.getSize();
  const rng = new DeterministicRng(11);
  g.fillStyle = '#2a4d40';
  g.fillRect(0, 0, W, H);
  const colors = ['#f6d65b', '#f28b82', '#7fd1ae', '#8ab4f8', '#fbbc75', '#d7aefb', '#ffffff'];
  // 花边
  for (let x = 0; x < W; x += 34) {
    g.fillStyle = colors[(x / 34) % colors.length | 0]!;
    g.beginPath();
    g.arc(x + 17, 14, 11, 0, Math.PI * 2);
    g.arc(x + 17, H - 14, 11, 0, Math.PI * 2);
    g.fill();
  }
  // 标题块、几栏「文字」、太阳、花。
  g.fillStyle = '#f28b82';
  g.fillRect(W * 0.34, 44, W * 0.32, 70);
  for (let col = 0; col < 3; col++) {
    const x = 60 + col * (W - 120) / 3;
    g.strokeStyle = colors[col + 1]!;
    g.lineWidth = 5;
    g.strokeRect(x, 140, (W - 120) / 3 - 40, H - 200);
    g.fillStyle = 'rgba(255,255,255,0.72)';
    for (let r = 0; r < 7; r++) {
      const len = 0.5 + rng.nextFloat() * 0.45;
      g.fillRect(x + 20, 172 + r * 30, ((W - 120) / 3 - 80) * len, 7);
    }
  }
  g.fillStyle = '#f6d65b';
  g.beginPath();
  g.arc(W - 90, 80, 42, 0, Math.PI * 2);
  g.fill();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.fillRect(W - 90 + Math.cos(a) * 56 - 5, 80 + Math.sin(a) * 56 - 5, 10, 10);
  }
  for (let i = 0; i < 5; i++) {
    const x = 90 + i * 46;
    const y = 90 + (i % 2) * 18;
    g.fillStyle = colors[i % colors.length]!;
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2;
      g.beginPath();
      g.arc(x + Math.cos(a) * 12, y + Math.sin(a) * 12, 9, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#f6d65b';
    g.beginPath();
    g.arc(x, y, 7, 0, Math.PI * 2);
    g.fill();
  }
  t.update();
}

export function drawClockFace(t: DynamicTexture): void {
  const g = ctxOf(t);
  const { width: S } = t.getSize();
  const c = S / 2;
  g.clearRect(0, 0, S, S);
  g.fillStyle = '#f7f5ee';
  g.beginPath();
  g.arc(c, c, c - 2, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#26262a';
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const big = i % 5 === 0;
    g.save();
    g.translate(c + Math.sin(a) * (c - 16), c - Math.cos(a) * (c - 16));
    g.rotate(a);
    g.fillRect(big ? -3 : -1, big ? -10 : -5, big ? 6 : 2, big ? 20 : 10);
    g.restore();
  }
  g.font = 'bold ' + Math.round(S * 0.12) + 'px ' + SANS;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let h = 1; h <= 12; h++) {
    const a = (h / 12) * Math.PI * 2;
    g.fillText(String(h), c + Math.sin(a) * (c - 50), c - Math.cos(a) * (c - 50));
  }
  t.update();
}

/** 窗外：夏天的天、对面那栋教学楼、一排樟树。画在一张远处的板子上，自发光。 */
export function drawSky(t: DynamicTexture): void {
  const g = ctxOf(t);
  const { width: W, height: H } = t.getSize();
  const rng = new DeterministicRng(3);
  const sky = g.createLinearGradient(0, 0, 0, H * 0.7);
  sky.addColorStop(0, '#092132');
  sky.addColorStop(1, '#72b7b4');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(165,204,216,0.13)';
  for (let i = 0; i < 7; i++) {
    const x = rng.nextFloat() * W;
    const y = 40 + rng.nextFloat() * H * 0.3;
    for (let k = 0; k < 4; k++) {
      g.beginPath();
      g.ellipse(x + k * 34, y + (k % 2) * 8, 46, 20, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  // A clouded moon beyond the opposite building.
  const halo=g.createRadialGradient(W*.38,H*.295,1,W*.38,H*.295,96);
  halo.addColorStop(0,'#dafbef');
  halo.addColorStop(.2,'#8bd9caab');
  halo.addColorStop(1,'#397f8500');
  g.fillStyle=halo;
  g.fillRect(0,0,W,H);
  g.fillStyle='#d6f4de';
  g.beginPath();g.arc(W*.38,H*.295,16,0,Math.PI*2);g.fill();
  // 对面的教学楼。
  const bx = W * 0.22;
  const bw = W * 0.56;
  const by = H * 0.36;
  g.fillStyle = '#182d35';
  g.fillRect(bx, by, bw, H - by);
  g.fillStyle = '#264042';
  g.fillRect(bx, by, bw, 14);
  for (let floor = 0; floor < 6; floor++) {
    for (let i = 0; i < 14; i++) {
      g.fillStyle = rng.nextFloat() < 0.15 ? '#e7b775' : '#0b151d';
      g.fillRect(bx + 20 + i * (bw - 40) / 14, by + 34 + floor * 46, (bw - 40) / 14 - 14, 26);
    }
  }
  g.fillStyle='#d43521';
  g.fillRect(bx+20+8*(bw-40)/14, by+34+46, (bw-40)/14-14, 26);
  // 樟树。
  for (let i = 0; i < 26; i++) {
    const x = (i / 25) * W;
    const r = 60 + rng.nextFloat() * 50;
    g.fillStyle = i % 3 === 0 ? '#0a2522' : i % 3 === 1 ? '#0d2223' : '#102a29';
    g.beginPath();
    g.arc(x, H * 0.72 + rng.nextFloat() * 30, r, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#0a1617';
  g.fillRect(0, H * 0.8, W, H * 0.2);
  t.update();
}
