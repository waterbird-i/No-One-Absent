import {
  Color3, DynamicTexture, PointLight, ImportMeshAsync, Matrix, Mesh, MeshBuilder, StandardMaterial, Vector3, type Scene
} from '../babylon';
import { DeterministicRng, type ClassroomLayout } from '../core';
import { hex } from './lowpoly';

export async function furnish(scene: Scene, layout: ClassroomLayout, cast: (part: Mesh) => void) {
  const {meshes} = await ImportMeshAsync(import.meta.env.BASE_URL + 'furniture.glb', scene);
  const m = meshes.find(p => p.name === 'SchoolSet') as Mesh;
  const paint = new StandardMaterial('room.enamel',scene);
  paint.specularColor = hex('#363330');
  paint.backFaceCulling = false;
  paint.emissiveColor = hex('#120f0c');
  m.material = paint;
  m.isPickable = false;
  m.receiveShadows = true;
  m.parent = null;
  m.rotationQuaternion = null;
  // Blender +Y is towards the board, Babylon +Z towards the back wall.
  const poses = [];
  for (let r=0;r<layout.rows.length;r++) for (let c=0;c<layout.cols.length;c++) {
    const d = layout.desk(c,r);
    const a = layout.isEmptySeat(c,r) ? .14 : layout.isPlayerSeat(c,r) ? 0 : .014*Math.sin(6*c+2*r);
    const pose = Matrix.RotationY(a);
    pose.setTranslationFromFloats(d.x,0,d.z);
    poses.push(pose);
  }
  m.thinInstanceAdd(poses);
  m.freezeWorldMatrix();
  cast(m);
}

// One baked stain atlas for all the plaster panels. No per-frame texture uploads.
function plaster(scene:Scene) {
  const tex = new DynamicTexture('plaster',{width:1536,height:512},scene,true);
  const g = tex.getContext() as CanvasRenderingContext2D;
  const r = new DeterministicRng(713);
  const gradient = g.createLinearGradient(0,0,0,512);
  for (const [y,color] of [[0,'#424238'],[.18,'#847e64'],[.73,'#9c9880'],[1,'#756553']] as const) gradient.addColorStop(y,color);
  g.fillStyle=gradient;
  g.fillRect(0,0,1536,512);
  for (let i=0;i<420;i++) {
    const x=r.next(1536), y=r.next(512), rad=8+r.next(150);
    const wash=g.createRadialGradient(x,y,0,x,y,rad);
    wash.addColorStop(0,i%3?'#211a0d21':'#e8f9f51b');
    wash.addColorStop(1,'#20211000');
    g.fillStyle=wash;
    g.fillRect(x-rad,y-rad,rad*2,rad*2);
  }
  for(let i=0;i<1800;i++){
    const y=r.next(2) ? r.next(23) : 493+r.next(19);
    g.fillStyle=i%3?'#13090120':'#71603c66';
    g.fillRect(r.next(1536),y,r.next(10)+1,Math.pow(r.nextFloat(),5)*155*(y<100?1:-1));
  }
  for(let i=0;i<28;i++){
    let x=r.next(1536),y=r.next(410);
    g.strokeStyle='#1a100595';
    g.lineWidth=.6+r.nextFloat();
    g.beginPath();g.moveTo(x,y);
    for(let k=0;k<10;k++){ x+=r.next(13)-6;y+=r.next(12);g.lineTo(x,y); }
    g.stroke();
  }
  for(let i=0;i<26000;i++){
    g.fillStyle=i%2?'#19171647':'#d8e1bb40';
    g.fillRect(r.next(1536),r.next(512),r.next(3)+1,1);
  }
  tex.update();
  const m = new StandardMaterial('plaster',scene);
  m.diffuseTexture=tex;
  m.specularColor=Color3.Black();
  return m;
}

export function wear(scene:Scene) {
  const mat=plaster(scene);
  const wall=(x:number,y:number,z:number,w:number,h:number,angle:number)=>{
    const p=MeshBuilder.CreatePlane('wall.wear',{width:w,height:h},scene);
    p.position.set(x,y,z);
    p.rotation.y=angle;
    p.material=mat;
    p.receiveShadows=true;
    p.isPickable=false;
    p.freezeWorldMatrix();
    return p;
  };
  const panels=[wall(0,2.06,-4.496,8,2.28,Math.PI),wall(0,2.06,4.496,8,2.28,0),
    wall(-3.996,2.06,0,9,2.28,-Math.PI/2),wall(3.996,2.85,0,9,.7,Math.PI/2)];
  for(const z of [-4,-1.3,1.3,4]) panels.push(wall(3.996,1.71,z,.8,1.58,Math.PI/2));
  const walls = Mesh.MergeMeshes(panels,true,true)!;
  walls.receiveShadows=true;
  walls.freezeWorldMatrix();
  walls.isPickable=false;


  // A soft, off-axis light from the corridor falls across the podium.
  const red = new DynamicTexture('exit.halo',{width:256,height:256},scene,true);
  const h=red.getContext() as CanvasRenderingContext2D;
  const fall=h.createRadialGradient(128,128,0,128,128,128);
  fall.addColorStop(0,'#ff4222ed');
  fall.addColorStop(.25,'#d927159f');
  fall.addColorStop(1,'#9b100000');
  h.fillStyle=fall;h.fillRect(0,0,256,256);red.hasAlpha=true;red.update();
  const spill = new StandardMaterial('corridor',scene);
  spill.emissiveTexture=red;spill.opacityTexture=red;spill.alpha=.55;spill.disableLighting=true;
  spill.backFaceCulling=false;
  const warning=MeshBuilder.CreatePlane('failingLight',{width:1.95,height:1.78},scene);
  warning.rotation.y=-Math.PI/2;
  warning.position.set(-3.87,1.55,-3.75);
  warning.material=spill;warning.isPickable=false;
  const glass=MeshBuilder.CreatePlane('redGlass',{width:.31,height:.43},scene);
  glass.rotation.y=-Math.PI/2;
  glass.position.set(-3.891,1.55,-3.75);
  const lamp=new StandardMaterial('backlit',scene);
  lamp.disableLighting=true;
  lamp.backFaceCulling=false;
  // Scrolling the source strip moves one silhouette through frosted glass.
  // The light dims when the class turns, leaving just a face against the bars.
  const strip = new DynamicTexture('transom', {width: 768, height: 384}, scene, true);
  const glassArt = strip.getContext() as CanvasRenderingContext2D;
  const shade = glassArt.createLinearGradient(0,0,0,384);
  shade.addColorStop(0,'#6e3530');
  shade.addColorStop(.36,'#fff6cc');
  shade.addColorStop(1,'#c66750');
  glassArt.fillStyle=shade;
  glassArt.fillRect(0,0,768,384);
  glassArt.fillStyle='#120d17';
  glassArt.shadowBlur=12;
  glassArt.shadowColor='#110916';
  glassArt.beginPath();
  glassArt.ellipse(372,173,71,104,-.25,0,Math.PI*2);
  glassArt.ellipse(398,372,167,102,-.09,0,Math.PI*2);
  glassArt.fill();
  glassArt.fillRect(355,234,65,100);
  glassArt.shadowBlur=0;
  for (let i=0; i<24; i++) {
    const x=318+i*5;
    glassArt.fillRect(x,161,5,104+Math.cos(i*4)*16);
  }
  glassArt.fillStyle='#ffffff';
  for(const side of [-1,1]){
    glassArt.beginPath();
    glassArt.ellipse(366+side*29,164-side*8,4,3,-.27,0,Math.PI*2);
    glassArt.fill();
  }
  const frost=new DeterministicRng(170);
  for(let i=0;i<900;i++){
    glassArt.fillStyle=i%2?'#16040420':'#fff0c709';
    glassArt.fillRect(frost.next(768),frost.next(384),frost.next(4)+1,frost.next(72));
  }
  strip.uScale=1/3;
  strip.update();
  lamp.diffuseTexture=strip;

  glass.material=lamp;
  glass.isPickable=false;
  const mist=new DynamicTexture('dust',{width:64,height:64},scene,false);
  const dust=mist.getContext() as CanvasRenderingContext2D;
  const halo=dust.createRadialGradient(32,32,1,32,32,32);
  halo.addColorStop(0,'#efffffcd');halo.addColorStop(1,'#efffff00');
  dust.fillStyle=halo;dust.fillRect(0,0,64,64);
  mist.hasAlpha=true;mist.update();
  const m=new StandardMaterial('dust',scene);
  m.emissiveTexture=mist;m.opacityTexture=mist;m.disableLighting=true;m.alpha=.48;m.backFaceCulling=false;
  const rng=new DeterministicRng(21);
  const motes=[];
  for(let i=0;i<240;i++){
    const p=MeshBuilder.CreatePlane('mote',{size:.004+.012*rng.nextFloat()},scene);
    p.position.set(rng.nextFloat()*6-2, .55+rng.nextFloat()*2.4, rng.nextFloat()*7-3.5);
    p.rotation.y=rng.nextFloat()*Math.PI;
    motes.push(p);
  }
  const cloud=Mesh.MergeMeshes(motes,true,true)!;
  cloud.material=m;
  cloud.isPickable=false;
  // Scroll one tiled layer behind the mullions. No canvas redraw or rain particles per frame.
  const rain=new DynamicTexture('streaks',512,scene,true);
  const strokes=rain.getContext() as CanvasRenderingContext2D;
  const random = new DeterministicRng(318);
  for (let j=0;j<1060;j++) {
    const x=random.next(512), y=random.next(512);
    const len=1+random.nextFloat()**5*63;
    strokes.lineWidth=.6+random.nextFloat();
    strokes.strokeStyle='rgba(179,233,255,'+(.13+random.nextFloat()*.48)+')';
    strokes.beginPath();
    strokes.moveTo(x,y);
    strokes.lineTo(x+len*.12,y+len);
    strokes.stroke();
  }
  rain.hasAlpha=true;rain.wrapV=1;rain.wrapU=1;rain.update();
  const storm = new StandardMaterial('rain',scene);
  storm.opacityTexture=rain;
  storm.emissiveColor=hex('#a2dce7');
  storm.disableLighting=true;
  storm.alpha=.56;
  storm.backFaceCulling=false;
  const windows=[-2.6,0,2.6].map(w=>{
    const p=MeshBuilder.CreatePlane('rain',{width:1.8,height:1.6},scene);
    p.position.set(4.083,1.70,w);
    p.rotation.y=Math.PI/2;
    return p;
  });
  const drizzle=Mesh.MergeMeshes(windows,true,true)!;
  drizzle.material=storm;
  drizzle.isPickable=false;

  // Spill light over the lectern and across the proctor's face.
  const lectern = new PointLight('lectern',new Vector3(1.04,2.6,-2.53),scene);
  lectern.diffuse=hex('#c4e9df');
  lectern.specular=hex('#566666');
  lectern.range=3.48;
  for (const mesh of [glass,warning,drizzle]) mesh.freezeWorldMatrix();
  let t=0;
  return (dt:number,level:number,dread:number,fast:boolean)=>{
    t+=dt;
    rain.vOffset=(t*.69)%1;
    rain.uOffset=(t*.083)%1;
    lectern.intensity=level*(1.16+.06*Math.sin(t*2.1)-.34*dread);
    cloud.position.set(.08*Math.sin(t*.55),.055*Math.cos(t*.81),.11*Math.sin(t*.3));
    cloud.isVisible=!fast;
    drizzle.isVisible=!fast;
    m.alpha=.42*level;
    const creep = Math.max(0,Math.cos(.39*t+2.02));
    strip.uOffset=(.323*Math.max(dread,creep*creep*creep*creep));
    const redLight=.74+.11*Math.sin(t*1.01)+.05*Math.sin(t*4)+.4*dread;
    lamp.emissiveColor.set(redLight,.205-.104*dread,.114-.07*dread);
    spill.alpha=redLight*.76;
  };
}
