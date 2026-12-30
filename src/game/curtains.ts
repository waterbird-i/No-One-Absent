import { DynamicTexture, Mesh, StandardMaterial, Texture, VertexBuffer, type Scene } from '../babylon';
import { DeterministicRng } from '../core';
import { hex } from './lowpoly';

// Window bars, the ground atlas and the curtain shadows share one light direction.
export const MOON_DROP = .40;
export const MOON_SKEW = .44;

const cols = 34;
const rows = 28;
const panels = [-2.6, 0, 2.6].flatMap(z => [z - .82, z + .82]);

function voile(scene: Scene) {
  const w = 256, h = 768;
  const tex = new DynamicTexture('room.voile', {width: w, height: h}, scene, true);
  const g = tex.getContext() as CanvasRenderingContext2D;
  const rng = new DeterministicRng(1701);
  const falloff = g.createLinearGradient(0, 0, 0, h);
  falloff.addColorStop(0, '#4b6d65d5');
  falloff.addColorStop(.19, '#a7dacf89');
  falloff.addColorStop(.45, '#bee9de8a');
  falloff.addColorStop(.88, '#d6e8d47a');
  falloff.addColorStop(1, '#cbf3eb99');
  g.fillStyle = falloff;
  g.fillRect(0, 0, w, h);
  // Closely packed warp threads, fine transverse threads, heavier folded seams.
  for (let i=0; i<w; i++) {
    g.fillStyle = i%3 ? '#baddd916' : '#325c5a29';
    g.fillRect(i, rng.next(350), .75, h);
  }
  g.fillStyle = '#f5ffdc13';
  for (let i=0; i<h; i+=3) g.fillRect(0, i, w, 1);
  g.fillStyle = '#e5f6db54';
  for (const x of [0, w-4]) g.fillRect(x, 0, 4, h);
  for (const y of [8, 13, h-18, h-15]) g.fillRect(0, y, w, 2);
  // Holes open near the hem, with stray threads crossing the tears.
  for (let i=0; i<90; i++) {
    const x = rng.next(w), y = h - rng.nextFloat()**2 * h*.64;
    const radius = .4 + 2.2*rng.nextFloat()**4;
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = '#000';
    g.beginPath();
    g.ellipse(x, y, radius, radius*(1.7+rng.next(7)), .04, 0, Math.PI*2);
    g.fill();
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#b6efea76';
    g.fillRect(x, y-radius*5, .85, radius*10);
  }
  // Pulled warp threads interrupt the hem without repeating a sawtooth edge.
  for (let i=0; i<w; i++) {
    const missing=5+46*rng.nextFloat()**4 + 18*(.5+.5*Math.sin(i*.102))**4;
    g.clearRect(i,h-missing,1,missing);
  }
  tex.hasAlpha = true;
  tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  tex.update();
  return tex;
}

export function hangCurtains(scene: Scene) {
  const fabric = new StandardMaterial('room.gauze', scene);
  fabric.disableLighting = true;
  fabric.backFaceCulling = false;
  fabric.diffuseTexture = voile(scene);
  fabric.useAlphaFromDiffuseTexture = true;
  fabric.alpha = .91;

  const shade = new StandardMaterial('room.gauzeShade', scene);
  shade.disableLighting = true;
  shade.backFaceCulling = false;
  shade.opacityTexture = fabric.diffuseTexture;
  shade.emissiveColor = hex('#051d1d');
  shade.alpha = .34;

  const stride = cols + 1;
  const count = panels.length * stride * (rows + 1);
  const xyz = new Float32Array(count*3);
  const shadow = new Float32Array(count*3);
  const uv = new Float32Array(count*2);
  const rgb = new Float32Array(count*4);
  const shape = new Float32Array(count);
  const backlight = new Float32Array(count);
  const drops = new Float32Array(panels.length*stride);
  const rng = new DeterministicRng(602);
  const indices: number[] = [];
  for (let j=0; j<panels.length; j++) {
    for (let x=0; x<=cols; x++) {
      const u = x / cols;
      const tear=Math.sin(u*21+j*3)*.028+Math.sin(u*43+j)*.011+rng.nextFloat()**4*.018;
      drops[j*stride+x]=(1.87+.086*Math.cos(j*4.3)+tear+.071*Math.cos(u*6+j))/rows;
      for (let y=0; y<=rows; y++) {
        const v = y / rows;
        const i = (j*(rows+1)+y)*stride+x;
        uv[2*i] = j%2 ? u : 1-u;
        uv[2*i+1] = 1-v;
        shape[i]=u*(31+2.4*Math.sin(3*j))+1.1*Math.sin(7*u+j+v*3)+.8*Math.sin(9*v+4*u+j);
        backlight[i]=(.72+.18*Math.sin(10*u+j))*(.99-.36*Math.cos(4.9*v)) +
          .12*Math.cos(62*u+j)+.2*Number(x===0 || x===cols);
        if (y<rows && x<cols) indices.push(i, i+stride, i+1, i+1, i+stride, i+stride+1);
      }
    }
  }

  // Integrate each vertical strip by arc length. A gust lifts the free hem
  // without stretching the top seam or pushing the whole curtain like a board.
  function pose(t:number, sweep = 0) {
    for (let j=0; j<panels.length; j++) {
      const draw = j >= panels.length-2 ? sweep : 0;
      // The draught travels down the room. Pairs share a gust, but one
      // edge trails the other and a loose panel lifts higher than its mate.
      const phase = t*1.08 + j*.74;
      const gust = .73 + .16*Math.sin(phase) + .135*Math.cos(.71*t - .6*j) + .09*Math.sin(5*j);
      for (let x=0; x<=cols; x++) {
        const u = x / cols;
        const length=drops[j*stride+x];
        let px=3.85, py=2.64;
        for (let y=0; y<=rows; y++) {
          const v = y / rows;
          const i = (j*(rows+1)+y)*stride+x, idx=3*i;
          const flutter = Math.sin(phase*1.9 - 9*v + 3*u);
          const pleat = Math.sin(shape[i]+.82*v*flutter);
          // Keep the rolling folds local. Large changes in the tangent
          // between adjacent threads would make them cross near the hem.
          const angle = (gust*(.19+1.65*v-.59*v**5) + .19*flutter*v + .046*pleat*v)*(1-.76*draw);
          if (y) {
            px -= length*Math.sin(angle);
            py -= length*Math.cos(angle);
          }
          const z = panels[j] + (u-.5)*(.31+.42*v+draw*.69) + v*(.12+.13*flutter+.12*Math.cos(phase-v*3))
            + draw*(j%2 ? -.63 : .52);
          // Let short gusts settle against the sill. In a stronger gust
          // the fabric arcs above the shoulders before drifting inward.
          const clear=Math.min(1,Math.max(0,(3.16-px)/.64));
          const lift=clear*clear*(3-2*clear);
          const dy=py+.03*pleat*Math.sin(angle) + lift*Math.max(0,1.34-py);
          const dx=px+.032*pleat*Math.cos(angle)+Math.max(0,1.29-dy)*.25;
          xyz[idx] = dx;
          xyz[idx+1] = dy;
          xyz[idx+2] = z;
          const lit=backlight[i]*(.87+.19*pleat+.18*flutter*v);
          rgb[4*i]=lit*.84;rgb[4*i+1]=lit;rgb[4*i+2]=lit;
          rgb[4*i+3]=.9+.1*Math.cos(2*shape[i])+draw*.56;
          shadow[idx] = dx-dy/MOON_DROP;
          shadow[idx+1] = .002;
          shadow[idx+2] = z+dy*MOON_SKEW/MOON_DROP;
        }
      }
    }
  }
  pose(0);
  function layer(material: StandardMaterial, positions: Float32Array) {
    const m = new Mesh(material.name, scene);
    m.setVerticesData(VertexBuffer.PositionKind, positions, true);
    m.setVerticesData(VertexBuffer.UVKind, uv);
    if (material===fabric) {
      m.setVerticesData(VertexBuffer.ColorKind, rgb, true);
      m.hasVertexAlpha=true;
    }
    m.setIndices(indices);
    m.isPickable = false;
    m.material = material;
    m.freezeWorldMatrix();
    return m;
  }
  const cloth = layer(fabric, xyz);
  const projected = layer(shade, shadow);
  let last = -1;
  let sweep = 0;
  return (time:number, light:number, fast:boolean, closing = 0) => {
    const level = .17 + .96*light;
    fabric.emissiveColor.set(level*.94,level,level);
    projected.isVisible = !fast && light>.08;
    if (time-last < 1/(fast ? 12 : 24)) return;
    sweep = Math.max(closing, sweep - (time-last)*1.65);
    last = time;
    pose(time,sweep);
    cloth.updateVerticesData(VertexBuffer.PositionKind, xyz);
    cloth.updateVerticesData(VertexBuffer.ColorKind, rgb);
    if (projected.isVisible) projected.updateVerticesData(VertexBuffer.PositionKind, shadow);
  };
}
