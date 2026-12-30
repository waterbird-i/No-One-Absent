import { DynamicTexture, Texture, type Scene } from '../babylon';
import { DeterministicRng, type ClassroomLayout, type StringTable } from '../core';
import { MOON_DROP, MOON_SKEW } from './curtains';

/**
 * 教室里所有「画出来」的东西：水磨石地面、黑板粉笔字、考场规则、黑板报、钟面、窗外。
 * 文字一律从 String Table 取；这里只决定怎么画。
 */
const SANS = '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
const HAND = '"Kaiti SC", "STKaiti", "KaiTi", "Noto Serif SC", serif';

function ctxOf(t: DynamicTexture): CanvasRenderingContext2D {
  return t.getContext() as CanvasRenderingContext2D;
}

// Bake mottling at multiple scales, from broad damp patches to small pits.
export function patina(g: CanvasRenderingContext2D, w: number, h: number, rng: DeterministicRng, opacity: number) {
  const noise = document.createElement('canvas');
  noise.width = noise.height = 256;
  const c = noise.getContext('2d')!;
  const pixels = c.createImageData(256,256);
  for (let i=0; i<pixels.data.length; i+=4) {
    const value = rng.next(256);
    pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = value;
    pixels.data[i+3] = 255;
  }
  c.putImageData(pixels,0,0);
  g.save();
  g.globalCompositeOperation='overlay';
  for (const size of [23,61,114,230]) {
    g.globalAlpha=opacity*.43;
    g.drawImage(noise,5,9,size*w/Math.max(w,h),size*h/Math.max(w,h),0,0,w,h);
  }
  g.restore();
}

function grain(g:CanvasRenderingContext2D, rng:DeterministicRng, width:number, height:number, count:number) {
  for (let i=0;i<count;i++) {
    const x=rng.next(width+240)-240, y=rng.next(height);
    g.lineWidth=.4 + rng.nextFloat()**4*2.5;
    g.strokeStyle=i%3?'#180e0630':'#fff2c42d';
    g.beginPath();
    g.moveTo(x,y);
    const run=25+rng.next(560);
    g.bezierCurveTo(x+run*.4,y+5*Math.sin(.06*y),x+run*.6,y-6*Math.sin(.032*y),x+run,y+5*Math.sin(.03*y));
    g.stroke();
  }
}

export function furnitureGrain(scene:Scene) {
  const t=new DynamicTexture('tex.grain',512,scene,true);
  const g=ctxOf(t);
  const r=new DeterministicRng(601);
  g.fillStyle='#c8c7ba';
  g.fillRect(0,0,512,512);
  patina(g,512,512,r,.58);
  grain(g,r,512,512,1650);
  g.fillStyle='#37241572';
  for(let k=0;k<1200;k++)g.fillRect(r.next(512),r.next(512),1+r.next(4),.8+r.nextFloat());
  // Old varnish has fine breaks perpendicular to the wood grain.
  for(let i=0;i<290;i++){
    const x=r.next(512),y=r.next(512);
    g.strokeStyle=i%3 ? '#160b0560' : '#ffeccc93';
    g.lineWidth=.55+r.nextFloat()*.95;
    g.beginPath();g.moveTo(x,y);g.lineTo(x+r.next(61)-30,y+r.next(26)-13);g.stroke();
  }
  t.update();
  return t;
}

export function wornDesk(scene: Scene): DynamicTexture {
  const t = new DynamicTexture('tex.desk', {width: 1200, height: 840}, scene, true);
  const g = ctxOf(t);
  const rng = new DeterministicRng(713);
  const base = g.createRadialGradient(600, 460, 140, 600, 420, 750);
  base.addColorStop(0, '#926047');
  base.addColorStop(.7, '#815037');
  base.addColorStop(1, '#412717');
  g.fillStyle = base;
  g.fillRect(0, 0, 1200, 840);
  patina(g,1200,840,rng,.63);
  grain(g,rng,1200,840,4000);
  for(let i=0;i<5;i++){
    const x=rng.next(1200), y=rng.next(840);
    for(let j=0;j<25;j++){
      g.beginPath();
      g.strokeStyle=j%3 ? '#100b091f' : '#d4995733';
      g.lineWidth=.5+rng.nextFloat()*2;
      g.ellipse(x,y,25+j*6,.42*(7+j*3),.04,0,Math.PI*2);
      g.stroke();
    }
  }
  // The pale wood under the dark finish is only visible in thin chips
  // along the lips of the slab, strongest at the two corners nearest you.
  for(let i=0;i<270;i++){
    const side=i%4, near=side===0;
    const depth=rng.nextFloat()**4*(near ? 30 : 17);
    const x=side===1 ? depth : side===3 ? 1200-depth : rng.next(1200);
    const y=side===2 ? depth : near ? 840-depth : rng.next(840);
    const w=1+rng.nextFloat()*10, h=.8+rng.nextFloat()*4;
    g.fillStyle='#170c07bd';
    g.fillRect(x-1,y-1,w+1,h+1);
    g.fillStyle=i%3 ? '#d1b689b0' : '#eedbb3cb';
    g.fillRect(x,y,w,h);
  }
  // Chipped varnish clusters at corners where sleeves and schoolbags rub.
  for (let i=0; i<250; i++) {
    const x=rng.next(1200), y=rng.next(840);
    const border=Math.min(x,1200-x,y,840-y);
    if (border>45 && i%9) continue;
    for (let j=0; j<30; j++){
      const u=x+rng.next(65)-32, v=y+rng.next(27)-13;
      g.fillStyle=j%4?'#e3b97b59':'#30171062';
      g.fillRect(u,v,1+rng.next(12),1+rng.next(6));
    }
  }
  for(let k=0;k<170;k++) {
    const x=rng.next(1200), y=rng.next(840);
    g.lineWidth=.4+rng.nextFloat()*1.4;
    g.strokeStyle=k%2?'#d8bc8e9b':'#2c190fa6';
    g.beginPath();
    g.moveTo(x,y);
    g.lineTo(x+rng.next(160)-80,y+rng.next(96)-48);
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
  light.addColorStop(0, '#b8e6db62');
  light.addColorStop(.22, '#9edece61');
  light.addColorStop(.25, '#061a2440');
  light.addColorStop(.33, '#11262826');
  light.addColorStop(.36, '#b0d8d14c');
  light.addColorStop(.55, '#a2d5ce10');
  light.addColorStop(1, '#151e2698');
  g.fillStyle = light;
  g.fillRect(0,0,1200,840);
  // Broken reflection of the panes over polished patches and rubbed edges.
  g.save();
  g.globalCompositeOperation='screen';
  for (let i=0; i<490; i++) {
    const x=rng.next(1200), y=rng.next(840);
    const v=(x*1200+y*580)/(1200**2+580**2);
    if ((v>.22 && v<.36) || v>.45) continue;
    const length=10+rng.nextFloat()**3*107;
    g.fillStyle=i%5 ? '#abf4eb16' : '#d0f6e937';
    g.fillRect(x-length/2,y,length,1+rng.nextFloat()*2);
  }
  g.restore();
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
  b.fillStyle = '#68706c';
  b.fillRect(0, 0, tile.width, tile.height);
  const chips = ['#343d38', '#b2b8a9', '#2a3532', '#877b6f', '#8b9f97', '#5c7773'];
  for (let i = 0; i < 3000; i++) {
    b.fillStyle = chips[rng.next(chips.length)]!;
    b.fillRect(rng.next(tile.width), rng.next(tile.height), 0.5 + rng.nextFloat() * 1.1, 0.7);
  }
  for (const p of [0, tile.width / 2]) {
    b.fillStyle = '#101f1ce6';
    b.fillRect(p, 0, 1, tile.height);
    b.fillRect(0, p, tile.width, 1);
    b.fillStyle = '#e5ddd34a';
    b.fillRect(p + 1, 0, 1, tile.height);
    b.fillRect(0, p + 1, tile.width, 1);
  }
  g.fillStyle = g.createPattern(tile, 'repeat')!;
  g.fillRect(0, 0, W, H);
  patina(g,W,H,rng,.43);
  g.save();
  g.setTransform(pixels, 0, 0, -pixels, W / 2, H / 2);
  const bounce=g.createLinearGradient(-4,0,4,0);
  bounce.addColorStop(0,'#020b12ca');
  bounce.addColorStop(.45,'#1115145c');
  bounce.addColorStop(.79,'#bfece725');
  bounce.addColorStop(1,'#81bbb95e');
  g.fillStyle=bounce;
  g.fillRect(-4,-4.5,8,9);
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
  // Project each opening from the actual wall height to the terrazzo.
  // A soft outer skirt preserves the slashes of moonlight in fast mode.
  g.save();
  const frameX=4.06;
  const bars=[.94,1.32,1.68,2.02,2.28,2.46];
  g.transform(1,-MOON_SKEW,0,1,0,frameX*MOON_SKEW);
  for(const z of [-2.6,0,2.6]){
    const light = g.createLinearGradient(-2.2,0,2,0);
    light.addColorStop(0,'#7cc7c29b');
    light.addColorStop(.5,'#c6fff4ec');
    light.addColorStop(1,'#bcfff1d9');
    halo(-.2,z,3.25,1.83,'#87d7cc45');
    for(let j=1;j<bars.length;j++) for(let k=0;k<4;k++) {
      const left=frameX-(bars[j]-.016)/MOON_DROP;
      const width=(bars[j]-bars[j-1]-.032)/MOON_DROP;
      const top=z-.875+k*.45;
      g.fillStyle='#b4f6e838';
      g.fillRect(left-.024,top-.014,width+.048,.43);
      g.fillStyle=light;
      g.fillRect(left,top,width,.402);
    }
  }
  g.restore();
  // Subtle wear and light reflected back up the aisle from the wet sill.
  for(const z of [-2.6,0,2.6]) halo(2.87,z+.21,1.63,1.04,'#a4cfc95f');
  for(let i=0;i<760;i++){
    const x=4*rng.nextFloat()-.55, z=rng.nextFloat()*8.8-4.4;
    g.fillStyle=i%3 ? '#cbf9e51a' : '#062d3344';
    g.fillRect(x,z,.038+.41*rng.nextFloat()**3,.003+.008*rng.nextFloat());
  }
  for (const x of [-4,4]) halo(x,0,.99,9,'#01171bda');
  for (const z of [-4.5,4.5]) halo(0,z,8,.95,'#021417e6');
  halo(-3.8,-3.7,2.5,.82,'#74b6a458');
  halo(-3.8,-3.7,1.45,.28,'#b9deca62');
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
  patina(g,W,H,rng,.22);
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
  g.fillStyle = '#19352f';
  g.fillRect(0, 0, W, H);
  patina(g,W,H,rng,.36);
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
  chalk(g, title, W / 2, H * 0.36, '125px ' + HAND, '#f3f3ea', rng);
  chalk(g, header, W / 2, H * 0.7, '82px ' + HAND, '#f6e27f', rng);
  g.strokeStyle = 'rgba(223, 231, 209, 0.26)';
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
  // Old, repeatedly wiped chalk. Keep its colour behind the teacher subdued.
  g.fillStyle='#12221fea';
  g.fillRect(0,0,W,H);
  for(let i=0;i<140;i++){
    g.strokeStyle=i%5 ? '#82ad940e' : '#c1cfbc12';
    g.lineWidth=4+rng.next(26);
    g.beginPath();
    g.arc(rng.next(W),rng.next(H),45+rng.next(230),-.85,.92);
    g.stroke();
  }
  patina(g,W,H,rng,.62);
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

/** 窗外夜景与树枝剪影。 */
export function drawSky(t: DynamicTexture): void {
  const g = ctxOf(t);
  const { width: W, height: H } = t.getSize();
  // The central 36 m of the 54 m backing carry sky at its original aspect;
  // mirror the two edges to cover oblique views through the end windows.
  t.wrapU=Texture.MIRROR_ADDRESSMODE;
  t.uScale=1.5;
  t.uOffset=-.25;
  const rng = new DeterministicRng(3);
  const sky = g.createLinearGradient(0, 0, 0, H * 0.7);
  sky.addColorStop(0, '#081c24');
  sky.addColorStop(.48, '#205454');
  sky.addColorStop(1, '#4e786f');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  patina(g,W,H,rng,.46);
  // The moon sits in the open transom when viewed from the fourth row.
  const mx=W*.713, my=H*.36;
  const halo=g.createRadialGradient(mx,my,1,mx,my,120);
  halo.addColorStop(0,'#9cbcbcad');
  halo.addColorStop(.19,'#71b6ab6a');
  halo.addColorStop(1,'#397f8500');
  g.fillStyle=halo;
  g.fillRect(0,0,W,H);
  g.fillStyle='#d6f4de';
  g.beginPath();g.arc(mx,my,10,0,Math.PI*2);g.fill();
  // 对面宿舍楼的窗口有几盏灯还亮着。
  const bx = W * 0.22;
  const bw = W * 0.56;
  const by = H * 0.46;
  g.fillStyle = '#214243';
  g.fillRect(bx, by, bw, H - by);
  g.fillStyle = '#163536';
  g.fillRect(bx-4, by, bw+8, 7);
  for (let floor = 0; floor < 6; floor++) {
    for (let i = 0; i < 14; i++) {
      g.fillStyle = rng.nextFloat() < 0.09 ? '#b5a675' : '#0b2325';
      const x=bx+20+i*(bw-40)/14, y=by+18+floor*46;
      g.fillRect(x,y,23,24);
      g.fillStyle='#214243';
      g.fillRect(x+11,y,1,24);
      g.fillRect(x,y+7,23,1);
    }
  }
  function branch(x:number,y:number,a:number,len:number,d:number) {
    const dx=Math.cos(a)*len,dy=Math.sin(a)*len;
    g.beginPath();g.moveTo(x,y);
    g.quadraticCurveTo(x+.44*dx+3, y+.42*dy+4,x+dx,y+dy);
    g.lineWidth=.65+.22*d*d;
    g.stroke();
    if (d>0) {
      for(const side of [-1,1]) branch(x+dx,y+dy,a+side*(.26+.5*rng.nextFloat()),len*(.6+.31*rng.nextFloat()),d-1);
    } else {
      for(let i=0;i<7;i++){
        const sx=x+dx+rng.next(26)-13, sy=y+dy+rng.next(32)-16;
        g.beginPath();g.moveTo(x+dx,y+dy);g.lineTo(sx,sy);g.stroke();
        g.beginPath();
        g.ellipse(sx,sy, 1+rng.nextFloat(), 3+6*rng.nextFloat(),a+rng.nextFloat()*1.7,0,Math.PI*2);
        g.fill();
      }
    }
  }
  g.fillStyle = g.strokeStyle = '#193e3c';
  for(let i=0;i<10;i++) branch(i*105,430,-1.45,45+rng.next(16),5);
  // 四楼窗台下只能看见操场围网的上沿，和远景一同绘制。
  const rail = H * .64;
  g.strokeStyle = '#091f20a6';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = -80; x < W + 80; x += 9) {
    g.moveTo(x, rail);
    g.lineTo(x - 70, rail + 80);
    g.moveTo(x, rail);
    g.lineTo(x + 70, rail + 80);
  }
  g.stroke();
  g.fillStyle = '#0a2426';
  g.fillRect(0, rail, W, 2.5);
  for (let x = 13; x < W; x += 86) g.fillRect(x, rail - 4, 3, 87);
  g.fillStyle = g.strokeStyle = '#0a2525';
  for (const x of [67,284,543,909]) branch(x,430,-1.7,76,5);
  g.fillStyle = '#0a1617';
  g.fillRect(0, H * 0.8, W, H * 0.2);
  t.update();
}
