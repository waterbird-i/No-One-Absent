import { Color3, DynamicTexture, MeshBuilder, StandardMaterial, type Mesh } from '../babylon';
import type { RollCall } from '../core/rollCall';

function decal(paper: Mesh, name: string, width: number, height: number,
  draw: (g: CanvasRenderingContext2D) => void): Mesh {
  const scene = paper.getScene();
  const texture = new DynamicTexture(name, {width: 256, height: 512}, scene, false);
  texture.hasAlpha = true;
  draw(texture.getContext() as CanvasRenderingContext2D);
  texture.update();
  const mat = new StandardMaterial(name, scene);
  mat.disableLighting = true;
  mat.emissiveTexture = mat.opacityTexture = texture;
  mat.specularColor = Color3.Black();
  const mesh = MeshBuilder.CreatePlane(name, {width, height}, scene);
  mesh.material = mat;
  mesh.parent = paper;
  mesh.position.z = -.0006;
  mesh.isPickable = false;
  mesh.isVisible = false;
  return mesh;
}

function fingers(g: CanvasRenderingContext2D, shadow: boolean): void {
  g.shadowColor = '#151016aa';
  g.shadowBlur = shadow ? 19 : 8;
  g.shadowOffsetY = 7;
  for (const [i, x] of [76,27,14,61].entries()) {
    const y = 91 + i * 78;
    const skin = g.createLinearGradient(0, y - 28, 0, y + 28);
    skin.addColorStop(0, '#9c8b83');
    skin.addColorStop(.36, '#d3cbbb');
    skin.addColorStop(.77, '#7e7774');
    skin.addColorStop(1, '#423336');
    g.fillStyle = shadow ? '#0c121a' : skin;
    g.beginPath();
    g.moveTo(256,y-43);
    g.bezierCurveTo(160,y-36,x-14,y-39,x,y+6);
    g.bezierCurveTo(x+10,y+45,165,y+13,256,y+51);
    g.fill();
    if (shadow) continue;
    g.fillStyle = '#4b3035';
    g.beginPath();
    g.ellipse(x+24,y-2,20,13,-.1,0,Math.PI*2);
    g.fill();
    g.strokeStyle = '#43373999';
    for (const offset of [70,76,134]) {
      g.beginPath();
      g.arc(x+offset,y,20,-1,1);
      g.stroke();
    }
  }
  // Fade the wrist into darkness off the edge of the sheet.
  const fade = g.createLinearGradient(0,0,256,0);
  fade.addColorStop(.57,'#000');
  fade.addColorStop(1,'#0000');
  g.globalCompositeOperation = 'destination-in';
  g.shadowBlur = g.shadowOffsetY = 0;
  g.fillStyle = fade;
  g.fillRect(0,0,256,512);
}

/** All marks are children of the card. They never participate in picking. */
export class PaperHaunting {
  private readonly hair: Mesh;
  private readonly hand: Mesh;
  private readonly shadow: Mesh;
  private readonly note: Mesh;
  private seen = 0;
  private age = 0;

  constructor(paper: Mesh, note: string) {
    this.hand = decal(paper,'paper.fingers',.061,.122,g => fingers(g,false));
    this.shadow = decal(paper,'paper.shadow',.115,.23,g => fingers(g,true));
    this.hair = decal(paper,'paper.hair',.082,.207,g => {
      g.strokeStyle = '#17161cd0';
      for (let i=0; i<14; i++) {
        g.lineWidth = .8 + (i%3);
        g.beginPath();
        g.moveTo(62+i*6,0);
        g.bezierCurveTo(185+i*3,145,20+i*4,184,125+73*Math.cos(i),300+14*i);
        g.stroke();
      }
    });
    this.note = decal(paper,'paper.scrawl',.037,.074,g => {
      g.translate(115,104);
      g.rotate(-.16);
      g.font = 'italic 104px cursive';
      g.fillStyle = '#302b2acc';
      for (const c of note) {
        g.fillText(c,-48,35);
        g.translate(-12,133);
      }
    });
    this.note.position.set(-.129,.023,-.0005);
  }

  hide(): void {
    this.hair.isVisible = this.hand.isVisible = this.shadow.isVisible = this.note.isVisible = false;
  }

  update(dt: number, count: number, reading: boolean, call: RollCall, seed: number): void {
    this.hide();
    if (this.seen !== count) {
      this.seen = count;
      this.age = 0;
    }
    if (!reading) return;
    const calling = call.active;
    if (!calling) this.age += dt;
    const t = calling ? call.elapsed : this.age;
    const retreat = call.warning?.canFinishBreath ? Math.min(1,call.breath * 5) : 0;
    const amount = Math.max(0, Math.min(1,t/.51,((calling ? 2.8 : 1.65)-t)/.6)) * (1-retreat);
    this.note.isVisible = !calling && count === 4 && t < 3;
    this.note.material!.alpha = Math.max(0,Math.min(.9,1.65*t,3-t));
    if (!amount) return;
    if (calling && call.resolved === 1) {
      this.hand.isVisible = true;
      this.hand.material!.alpha = amount;
      this.hand.position.set(.18-.041*amount,.048,-.0008);
    } else if (calling ? call.resolved === 0 : count === 5 + (seed >>> 0) % 3) {
      this.hair.isVisible = true;
      this.hair.material!.alpha = amount;
      this.hair.position.set(-.114+.005*Math.sin(t*4),.307-.187*amount,-.0008);
    } else if (!calling && (count === 3 || count === 8)) {
      this.shadow.isVisible = true;
      this.shadow.material!.alpha = .33 * amount;
      this.shadow.position.set(.201-.084*amount,.079-.073*t,-.0007);
    }
  }
}
