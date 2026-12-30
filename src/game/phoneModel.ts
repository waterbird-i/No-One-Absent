import { Color3, DynamicTexture, Mesh, StandardMaterial, Vector3, VertexBuffer, VertexData, type Scene } from '../babylon';
import { hex, vertexColorMaterial } from './lowpoly';

// Each shell has a recessed face, a rolled metal edge and a separate dark gasket.
// Work in local metres, looking at the -Z face. UVs project onto the keypad plane.
export function roundedShell(width: number, height: number, depth: number, r: number, bevel: number) {
  const positions: number[] = [], indices: number[] = [], normals: number[] = [], uvs: number[] = [];
  const slices = 6;
  const ring = (slices + 1) * 4;
  const bands = [[bevel, depth / 2], [0, depth / 2 - bevel],
    [0, -depth / 2 + bevel], [bevel * .28, -depth / 2 + bevel * .27], [bevel, -depth / 2]];
  for (const [inset, z] of bands) {
    for (let c = 0; c < 4; c++) {
      for (let k = 0; k <= slices; k++) {
        const a = (c + k / slices) * Math.PI / 2;
        const x = (c === 0 || c === 3 ? 1 : -1) * (width/2-r) + Math.cos(a) * (r-inset);
        const y = (c <= 1 ? 1 : -1) * (height/2-r) + Math.sin(a) * (r-inset);
        positions.push(x, y, z);
        uvs.push(x / width + .5, y / height + .5);
      }
    }
  }
  for (let b = 0; b < bands.length - 1; b++) {
    for (let i = 0; i < ring; i++) {
      const a = b * ring + i, next = b * ring + (i + 1) % ring;
      indices.push(a, next, a + ring, next, next + ring, a + ring);
    }
  }
  const last = (bands.length - 1) * ring;
  for (let i = 1; i < ring - 1; i++) {
    indices.push(0, i + 1, i, last, last + i, last + i + 1);
  }
  VertexData.ComputeNormals(positions, indices, normals);
  return { positions, indices, normals, uvs };
}

export function casing(scene: Scene, top: boolean): Mesh {
  const h = top ? .092 : .095;
  const w = .051;
  const mesh = new Mesh(top ? 'phone.lid' : 'phone.base', scene);
  const data = new VertexData();
  Object.assign(data, roundedShell(w, h, top ? .010 : .012, .007, .00165));
  data.applyToMesh(mesh);
  mesh.position.y = (top ? 1 : -1) * h / 2;
  mesh.isPickable = false;
  const mat = new StandardMaterial(mesh.name + '.nickel', scene);
  const tex = new DynamicTexture(mesh.name + '.finish', { width: 512, height: 1024 }, scene, true);
  const g = tex.getContext() as CanvasRenderingContext2D;
  g.scale(512 / 510, 1024 / (h * 10000));
  const hh = h * 10000;
  const panel = (x: number, y: number, width: number, height: number, r: number, fill: string | CanvasGradient) => {
    g.fillStyle = fill;
    g.beginPath();
    g.roundRect(x, y, width, height, r);
    g.fill();
  };
  const enamel = g.createLinearGradient(0, 0, 460, 210);
  for (const [at, c] of [[0, '#181c20'], [.07, '#939e96'], [.27, '#626962'], [.7, '#434b48'], [.95, '#272d2d'], [1, '#77847e']] as const) {
    enamel.addColorStop(at, c);
  }
  const chrome = g.createLinearGradient(0, hh, 470, 0);
  for (const [at,c] of [[0,'#272e2d'], [.18,'#d5d2bc'], [.48,'#53615e'], [.75,'#9eaba2'], [.93,'#e2dec9'], [1,'#131a18']] as const) {
    chrome.addColorStop(at, c);
  }
  panel(0,0,510,hh,0,'#161c1c');
  panel(6,6,498,hh-12,65,chrome);
  panel(13,13,484,hh-26,58,'#242b28');
  panel(19,19,472,hh-38,52,enamel);
  if (top) {
    panel(21,115,468,609,44,chrome);
    panel(26,120,458,599,39,'#121718');
    panel(159,55,192,39,19,chrome);
    panel(162,56,186,33,17,'#24312f');
    for (let j = 0; j < 2; j++) for (let i = 0; i < 19; i++) {
      const x = 174 + 9 * i + 4 * j, y = 65 + 12 * j;
      panel(x,y,7,8,3,'#a0afa838');
      panel(x,y,7,6,3,'#090f10');
    }
    // Twin rubber stops and a fine embossed receiver emblem.
    for (const x of [58, 411]) {
      panel(x,55,41,26,12,'#c3c1ae');
      panel(x,52,41,26,12,'#252e2e');
      panel(x+7,55,24,4,2,'#536157');
    }
    panel(123,749,264,59,27,'#011e1c44');
    panel(127,751,256,52,25,'#18232273');
    g.font = 'bold 28px Georgia, serif';
    g.textAlign = 'center';
    g.fillStyle = '#bdbba8';
    g.fillText('N °   0 7 1 3', 255, 788);
    for (const x of [57, 433]) {
      panel(x,824,20,20,10,'#141c1c');
      panel(x+3,827,14,14,7,chrome);
      panel(x+5,833,10,3,1,'#1b211f');
    }
    panel(145,865,220,22,9,'#1c2422');
    panel(151,867,208,5,2,'#969b86');
  } else {
    panel(25,36,460,836,46,chrome);
    panel(30,41,450,825,42,'#1a2424');
    panel(34,45,442,817,40,enamel);
    panel(102,39,306,304,150,chrome);
    panel(109,46,292,290,144,'#18211e');
    for (const x of [100,255,410]) for (const y of [390,525,660,795]) {
      panel(x-70,y-61,140,120,42,'#151a1a');
    }
    panel(216,892,78,12,6,'#171e20');
  }
  let seed = 713;
  const random = () => (seed = Math.imul(48271, seed) >>> 0) / 4294967296;
  // Fine brushed grain, concentrated rim wear and a few longer hairline scratches.
  for (let i=0; i<12000; i++) {
    const x = random() * 510, y = random() * hh;
    const edge = x < 26 || x > 484 || y < 22 || y > hh - 22;
    g.fillStyle = edge ? '#f0eadc65' : i % 2 ? '#12161323' : '#eee4cb13';
    g.fillRect(x, y, random() * (edge ? 4 : 16), edge ? 3 : 1);
  }
  g.strokeStyle = '#e7ecce4d';
  for (let i=0; i<65; i++) {
    const x = random() * 510, y = random() * hh;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + random()*33, y - random()*41);
    g.stroke();
  }
  tex.update();
  mat.diffuseTexture = tex;
  mat.emissiveColor = new Color3(.16, .17, .17);
  mat.specularColor = hex('#57635b');
  mat.specularPower = 36;
  mesh.material = mat;
  return mesh;
}

// Successive elliptical sections of a palm, finger or sleeve, in millimetres.
type Section = [number, number, number, number, number, number?];
const SKIN = hex('#c6947a');
const NAIL = hex('#edd0bc');
const BLOOD = hex('#ab7768');
const SIDES = 20;
class Grip {
  readonly positions: number[] = [];
  readonly indices: number[] = [];
  readonly colors: number[] = [];

  sweep(path: Section[], color: Color3, nail = false): void {
    let previousU = new Vector3();
    for (let j = 0; j < path.length; j++) {
      const [x,y,z,w,h,tone = 1] = path[j];
      const before = path[Math.max(0,j - 1)], after = path[Math.min(j + 1, path.length - 1)];
      const dir = new Vector3(after[0]-before[0], after[1]-before[1], after[2]-before[2]).normalize();
      let u = new Vector3(-dir.y, dir.x, 0).normalize();
      if (j && Vector3.Dot(previousU, u) < 0) u.scaleInPlace(-1);
      if (j && Math.abs(dir.z) > .96) u = previousU;
      const v = Vector3.Cross(u, dir).normalize();
      previousU = u;
      const start = this.positions.length / 3;
      const left = path.length - j;
      for (let i = 0; i < SIDES; i++) {
        const a = i * Math.PI * 2 / SIDES;
        const co = Math.cos(a), si = Math.sin(a);
        const facing = -v.z * si;
        const tip = nail && left <= 5 && left > 1;
        const isNail = tip && facing > 0 && Math.abs(co) < (left === 5 || left === 2 ? .5 : .77);
        const albedo = isNail ? NAIL : tip && facing > .3 ? BLOOD : color;
        const t = tone * (.8 + .2 * Math.max(0, facing));
        const s = si * (h + (isNail ? .23 : 0));
        this.positions.push((x + u.x*w*co + v.x*s)*.001, (y + u.y*w*co + v.y*s)*.001, (z + v.z*s)*.001);
        this.colors.push(albedo.r*t, albedo.g*t, albedo.b*t, 1);
        if (j) {
          const k = start + i, next = start + (i+1) % SIDES;
          this.indices.push(k - SIDES, next - SIDES, k, next - SIDES, next, k);
        }
      }
    }
  }

  mesh(scene: Scene, name: string, moving = false) {
    const mesh = new Mesh(name, scene);
    const data = new VertexData();
    data.positions = this.positions;
    data.indices = this.indices;
    data.colors = this.colors;
    data.normals = [];
    VertexData.ComputeNormals(this.positions, this.indices, data.normals);
    data.applyToMesh(mesh, moving);
    mesh.isPickable = false;
    const mat = vertexColorMaterial(scene,name+'.skin');
    mat.specularColor = hex('#131415');
    mat.emissiveColor = hex('#39312a');
    mesh.material = mat;
    return mesh;
  }
}

/** 视野下沿的校服袖口。沿用握手机时的椭圆截面，只有翻边吃到屏光。 */
export function litCuff(scene: Scene): Mesh {
  const grip = new Grip();
  grip.sweep([[27,-39,-11,31,30,.45],[14,-20,-6,29,28,.68],[9,-13,-4,28,26,.95],
    [8,-11,-3,27,25,.72],[6,-8,-2,27,25,1.12],[4,-5,-1,26,24,1.35],[4,-5,-1,21,19,.6]], hex('#20363d'));
  grip.sweep([[6,-8,-2,23,22,.42],[2,-3,-1,24,23,.66],[0,0,0,24,23,1],
    [-.7,1,.3,23,22,1.1],[-.8,1.2,.4,19,18,.55]], hex('#a4e2d5'));
  grip.sweep([[0,0,0,19,18,.25],[-2,3,1,19,18,.43],[-2,3,1,.01,.01,.18]], hex('#5b8381'));
  const rim = grip.mesh(scene, 'phone.cuff');
  const cloth = rim.material as StandardMaterial;
  cloth.disableLighting = true;
  cloth.emissiveColor.set(.9,.95,.98);
  return rim;
}

export function hands(scene: Scene): Mesh {
  const grip = new Grip();
  for (const s of [-1,1]) {
    grip.sweep([[73*s,-205,55,32,33],[52*s,-147,37,27,26],[49*s,-139,35,28,28],
      [46*s,-135,33,26,25],[42*s,-125,26,25,23],[42*s,-122,24,24,21],[42*s,-122,24,19,17]], hex('#1c2830'));
    grip.sweep([[44*s,-134,32,22,23],[42*s,-123,24,23,22],[40*s,-118,21,22,21],
      [40*s,-117,21,21,20],[40*s,-117,21,17,15]], hex('#a7aca3'));
    // A single continuous heel of the hand extends through the cuff behind the keys.
    grip.sweep([[44*s,-135,29,16,14],[40*s,-116,21,18,15],[37*s,-101,12,19,15],
      [35*s,-87,11,20,16],[34*s,-70,13,19,16],[33*s,-57,12,16,14],
      [32*s,-46,12,14,12],[31*s,-36,11,10,9],[31*s,-31,10,3,3],[31*s,-30,10,.01,.01]], SKIN);
    for (let f=0; f<3; f++) {
      const y = -32-f*16;
      const tip = 25.4 + f * .64;
      const r = 7.2-f*.4;
      grip.sweep([
        [32*s, y-15, 14, r+3,r+2,.8], [38*s, y-7,11,r+1,r+1],
        [39*s,y-3,5,r,r], [38*s,y-1,.6,r-.2,r,.94], [36*s,y,-3.8,r,r],
        [34*s,y-.7,-6.3,r-.2,r-.5,.8], [32*s,y-1.3,-7,r-.1,r-.8,1.05],
        [30*s,y-2.5,-7.5,r-.4,r-1], [27.5*s,y-4,-7.8,r-.9,r-1.5],
        [tip*s,y-5.5,-8,r-2,r-2], [(tip-1.6)*s,y-6.2,-7.8,3,3], [(tip-2.4)*s,y-7,-7.5,.01,.01]
      ], SKIN, true);
    }
  }
  grip.sweep([[-39,-104,9,13,12,.8],[-40,-94,1,13,12],[-39,-87,-5,11,10],
    [-37,-80,-9,9,8,.88],[-35,-76,-11,8.8,8.2],[-33,-73,-12,8,7.6],
    [-31,-69,-12.4,7,6.5],[-30,-67,-12,6,5.5],[-29,-65,-11,4,3.7],[-28,-64,-10.5,.1,.1]], SKIN, true);
  return grip.mesh(scene, 'phone.grip');
}

function thumbShape(tip: Vector3) {
  const grip = new Grip();
  const x = tip.x * 1000, y = tip.y * 1000, z = tip.z * 1000;
  const rootX = 38 + (x - 20)*.28;
  const rootY = Math.min(y - 23, -89 + (y + 65)*.48);
  const length = Math.hypot(x - rootX, y - rootY);
  const dx = (x-rootX)/length, dy = (y-rootY)/length;
  const along = (offset: number, width: number, height: number, lift: number, shade = 1): Section =>
    [x + offset * dx, y + offset * dy, z - lift, width, height, shade];
  grip.sweep([
    [38,-105,12,13,13,.82],[37,(rootY-105)/2,3,15,14,.94],
    [rootX,rootY,-5,13,11],[rootX-1,rootY+3,z*.72,12,11],
    [.5*(x+rootX)+2,.5*(y+rootY)-2,z,10.9,9.9],
    along(-12,9.8,9,1,.98),along(-10,9.3,8.75,1,.82),along(-8,9.5,9,1),
    along(-6,9.4,8.9,.9),along(-3.5,9.25,8.7,.55),along(1,8.8,8,0),
    along(4,7.8,6.9,-.35),along(6.5,5.6,5,-1),along(8.5,3,3,-1.5),along(9.3,.06,.06,-1.65)
  ], SKIN, true);
  return grip;
}

/** Deform a continuous thumb instead of moving a disconnected cap over a cylinder. */
export function movableThumb(scene: Scene, initial: Vector3) {
  const thumb = thumbShape(initial).mesh(scene, 'phone.thumb', true);
  const last = initial.clone();
  const normals: number[] = [];
  return {
    mesh: thumb,
    aim(tip: Vector3) {
      if (Vector3.DistanceSquared(last, tip) < 1e-10) return;
      last.copyFrom(tip);
      const shape = thumbShape(tip);
      VertexData.ComputeNormals(shape.positions, shape.indices, normals);
      thumb.updateVerticesData(VertexBuffer.PositionKind, shape.positions);
      thumb.updateVerticesData(VertexBuffer.NormalKind, normals);
    },
  };
}
