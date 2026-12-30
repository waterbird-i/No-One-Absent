import {
  Color3, DynamicTexture, PointLight, ImportMeshAsync, Matrix, Mesh, MeshBuilder, StandardMaterial, Vector3, VertexBuffer, type Scene
} from '../babylon';
import { DeterministicRng, type ClassroomLayout } from '../core';
import { hex } from './lowpoly';
import { hangCurtains } from './curtains';
import { furnitureGrain, patina } from './roomTextures';

export async function furnish(scene: Scene, layout: ClassroomLayout, cast: (part: Mesh) => void) {
  const {meshes} = await ImportMeshAsync(import.meta.env.BASE_URL + 'furniture.glb', scene);
  const m = meshes.find(p => p.name === 'SchoolSet') as Mesh;
  const paint = new StandardMaterial('room.enamel',scene);
  paint.specularColor = hex('#78948c');
  paint.diffuseTexture = furnitureGrain(scene);
  paint.specularPower = 22;
  paint.backFaceCulling = false;
  paint.emissiveColor = hex('#0b0f0d');
  m.material = paint;
  m.isPickable = false;
  m.receiveShadows = true;
  m.parent = null;
  m.rotationQuaternion = null;
  // Retain the shared furniture geometry. A second set of vertex tints
  // brings out the exposed timber at the bevels and darkens the desk cavity.
  const positions=m.getVerticesData(VertexBuffer.PositionKind)!;
  const colors=m.getVerticesData(VertexBuffer.ColorKind)!;
  const step=colors.length/m.getTotalVertices();
  for(let i=0;i<m.getTotalVertices();i++){
    const x=positions[3*i],y=positions[3*i+1],z=positions[3*i+2];
    const wood=colors[step*i]>colors[step*i+2]*1.25;
    const edge=wood && ((y>.739 && y<.77 && (Math.abs(x)>.297 || Math.abs(z)>.207)) || (y>.871 && z>.56));
    const shadow=Math.min(1,.53+1.08*y)*(y>.61 && y<.721 ? .64 : 1);
    colors[step*i]=colors[step*i]*shadow+(edge ? .21 : 0);
    colors[step*i+1]=colors[step*i+1]*shadow+(edge ? .21 : 0);
    colors[step*i+2]=colors[step*i+2]*shadow+(edge ? .18 : 0);
  }
  m.setVerticesData(VertexBuffer.ColorKind,colors,false,step);
  // Blender +Y is towards the board, Babylon +Z towards the back wall.
  const poses = [];
  const varnish:number[]=[];
  for (let r=0;r<layout.rows.length;r++) for (let c=0;c<layout.cols.length;c++) {
    const d = layout.desk(c,r);
    const a = layout.isEmptySeat(c,r) ? .14 : layout.isPlayerSeat(c,r) ? 0 : .014*Math.sin(6*c+2*r);
    const pose = Matrix.RotationY(a);
    pose.setTranslationFromFloats(d.x,0,d.z);
    poses.push(pose);
    const tone=.8+.35*(d.x/3)+.08*Math.sin(c*7.1+r*2.36);
    varnish.push(tone*1.03,tone*(1+.027*d.x),tone*(1+.09*d.x),1);
  }
  m.thinInstanceAdd(poses);
  m.thinInstanceSetBuffer('instanceColor',new Float32Array(varnish),4,true);
  m.freezeWorldMatrix();
  cast(m);
}

// One baked stain atlas for all the plaster panels. No per-frame texture uploads.
function plaster(scene:Scene) {
  const tex = new DynamicTexture('plaster',{width:1536,height:768},scene,true);
  const g = tex.getContext() as CanvasRenderingContext2D;
  const r = new DeterministicRng(713);
  const gradient = g.createLinearGradient(0,0,0,512);
  for (const [y,color] of [[0,'#242d2b'],[.18,'#818c80'],[.73,'#999e8d'],[1,'#615f4f']] as const) gradient.addColorStop(y,color);
  g.fillStyle=gradient;
  g.fillRect(0,0,1536,512);
  const green = g.createLinearGradient(0,512,0,768);
  green.addColorStop(0,'#182c28');
  green.addColorStop(.07,'#3a6154');
  green.addColorStop(.7,'#2e5046');
  green.addColorStop(1,'#101818');
  g.fillStyle=green;
  g.fillRect(0,512,1536,256);
  patina(g,1536,768,r,.6);
  for (let i=0;i<420;i++) {
    const x=r.next(1536), y=r.next(768), rad=8+r.next(150);
    const wash=g.createRadialGradient(x,y,0,x,y,rad);
    wash.addColorStop(0,i%3?'#13252136':'#f3f9df18');
    wash.addColorStop(1,'#20211000');
    g.fillStyle=wash;
    g.fillRect(x-rad,y-rad,rad*2,rad*2);
  }
  for(let i=0;i<1800;i++){
    const y=r.next(2) ? r.next(23) : 493+r.next(19);
    g.fillStyle=i%3?'#0a17132c':'#5f5c444b';
    g.fillRect(r.next(1536),y,r.next(10)+1,Math.pow(r.nextFloat(),5)*155*(y<100?1:-1));
  }
  for(let i=0;i<47;i++){
    let x=r.next(1536),y=r.next(690);
    g.strokeStyle='#10140e95';
    g.lineWidth=.6+r.nextFloat();
    g.beginPath();g.moveTo(x,y);
    for(let k=0;k<10;k++){ x+=r.next(13)-6;y+=r.next(12);g.lineTo(x,y); }
    g.stroke();
  }
  // Flaking latex paint, with a pale, lifted edge below each dark chip.
  for (let i=0;i<280;i++) {
    const cx=r.next(1536), cy=512+Math.pow(r.nextFloat(),2)*250;
    const s=1+r.nextFloat()**3*12;
    for(let j=0;j<18;j++){
      const x=cx+(r.nextFloat()-.5)*3*s, y=cy+(r.nextFloat()-.5)*s;
      g.fillStyle=j%4?'#08110f7d':'#d6c69985';
      g.fillRect(x,y,1+r.nextFloat()*s,1+r.nextFloat()*s*.6);
    }
  }
  for(let i=0;i<34000;i++){
    g.fillStyle=i%2?'#19171647':'#d8e1bb40';
    g.fillRect(r.next(1536),r.next(768),r.next(3)+1,1);
  }
  tex.update();
  const m = new StandardMaterial('plaster',scene);
  m.diffuseTexture=tex;
  m.specularColor=Color3.Black();
  return m;
}

/** 雨窗的一块水汽。掌纹和下滑的水迹只画一次，淡出只改材质。 */
function wetHand(scene: Scene, layout: ClassroomLayout) {
  const tex = new DynamicTexture('rain.print', 256, scene, true);
  const g = tex.getContext() as CanvasRenderingContext2D;
  const rng = new DeterministicRng(601);
  g.lineCap = 'round';
  g.filter = 'blur(2px)';
  for (const [x, y, dx, dy, width] of [
    [96,128,-30,-63,14], [116,117,-14,-83,16], [138,116,5,-94,17],
    [159,124,21,-75,15], [167,157,48,-39,20], [114,149,38,8,60], [126,173,21,0,36],
  ]) {
    g.lineWidth = width;
    g.strokeStyle = '#ffffffba';
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x+dx*.6, y+dy*.4, x+dx, y+dy);
    g.stroke();
    g.fillStyle = '#ffffff73';
    g.fillRect(x+dx, y+dy, 2, 36+rng.next(60));
  }
  g.filter = 'none';
  g.globalCompositeOperation = 'destination-out';
  for (let i=0; i<650; i++) {
    g.fillStyle = i%3 ? '#0007' : '#000c';
    g.fillRect(55+rng.next(166), 16+rng.next(182), rng.next(5)+1, rng.next(3)+1);
  }
  tex.hasAlpha = true;
  tex.update();
  const mat = new StandardMaterial('rain.print', scene);
  mat.disableLighting = true;
  mat.opacityTexture = tex;
  mat.emissiveColor = hex('#bde8db');
  const print = MeshBuilder.CreatePlane('rain.print', { width:.263, height:.32 }, scene);
  print.rotation.y = Math.PI/2;
  print.rotation.z = -.12;
  print.position.set(layout.width/2+.026, 1.49, layout.outerWindow.z);
  print.isPickable = print.isVisible = false;
  print.material = mat;
  print.freezeWorldMatrix();
  return (level:number) => {
    print.isVisible = level > 0;
    mat.alpha = level*.86;
  };
}

export function wear(scene:Scene, layout:ClassroomLayout) {
  const mat=plaster(scene);
  const wall=(x:number,y:number,z:number,w:number,h:number,angle:number,from=2,to=510)=>{
    const p=MeshBuilder.CreatePlane('wall.wear',{width:w,height:h},scene);
    p.position.set(x,y,z);
    p.rotation.y=angle;
    const uv=p.getVerticesData(VertexBuffer.UVKind)!;
    const tint:number[]=[];
    for (let i=0;i<uv.length;i+=2) {
      // Vary the texture crop on the narrow wall strips between windows.
      if (w<1) uv[i]=(z+4.5+w*(uv[i]-.5))/9;
      const lateral=x+(uv[i]-.5)*w*Math.cos(angle);
      const bounce=Math.max(0,(lateral+4)/8);
      const lift=.56+.88*bounce;
      tint.push(lift*(1-.06*bounce),lift*(1+.03*bounce),lift*(1+.15*bounce),1);
      uv[i+1]=1-(to-uv[i+1]*(to-from))/768;
    }
    p.setVerticesData(VertexBuffer.UVKind,uv);
    p.setVerticesData(VertexBuffer.ColorKind,tint,false,4);
    p.material=mat;
    p.receiveShadows=true;
    p.isPickable=false;
    p.freezeWorldMatrix();
    return p;
  };
  const panels=[wall(0,2.06,-4.496,8,2.28,Math.PI),wall(0,2.06,4.496,8,2.28,0),
    wall(3.996,2.85,0,9,.7,Math.PI/2,2,157),
    wall(0,.45,-4.476,8,.9,Math.PI,514,766),wall(0,.45,4.476,8,.9,0,514,766),
    wall(3.976,.45,0,9,.9,Math.PI/2,514,766)];
  for (const { z, width, bottom, top } of layout.hallPanels) {
    const x = layout.hallWallX;
    if (bottom === 0) panels.push(wall(x + .024, .45, z, width, .9, -Math.PI / 2, 514, 766));
    const base = Math.max(.92, bottom);
    if (top > base) panels.push(wall(x + .004, (top + base) / 2, z, width, top - base, -Math.PI / 2, base > 1 ? 2 : 3, base > 1 ? 174 : 510));
  }
  for(const z of [-4,-1.3,1.3,4]) panels.push(wall(3.996,1.7,z,.8,1.6,Math.PI/2,158,510));
  const ceiling=wall(0,3.195,0,8,9,0,43,463);
  ceiling.unfreezeWorldMatrix();
  ceiling.rotation.x=-Math.PI/2;
  panels.push(ceiling);
  const walls = Mesh.MergeMeshes(panels,true,true)!;
  walls.receiveShadows=true;
  walls.freezeWorldMatrix();
  walls.isPickable=false;


  const breeze = hangCurtains(scene);
  const print = wetHand(scene, layout);
  const glow = new DynamicTexture('exit.halo',{width:256,height:256},scene,true);
  const h=glow.getContext() as CanvasRenderingContext2D;
  const fall=h.createRadialGradient(128,128,0,128,128,128);
  fall.addColorStop(0,'#b9ece1c4');
  fall.addColorStop(.25,'#62b5aa8f');
  fall.addColorStop(1,'#31656500');
  h.fillStyle=fall;h.fillRect(0,0,256,256);glow.hasAlpha=true;glow.update();
  const spill = new StandardMaterial('corridor',scene);
  spill.emissiveTexture=glow;spill.opacityTexture=glow;spill.alpha=.32;spill.disableLighting=true;
  spill.backFaceCulling=false;
  const warning=MeshBuilder.CreatePlane('failingLight',{width:1.95,height:1.78},scene);
  warning.rotation.y=-Math.PI/2;
  warning.position.set(-3.87,1.55,-3.75);
  warning.material=spill;warning.isPickable=false;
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
  const lectern = new PointLight('lectern',new Vector3(1.3,2.67,-2.53),scene);
  lectern.diffuse=hex('#ace7e1');
  lectern.specular=hex('#596966');
  lectern.range=3.7;
  for (const mesh of [warning,drizzle]) mesh.freezeWorldMatrix();
  let t=0;
  let hallPower=1;
  return (dt:number,level:number,dread:number,fast:boolean,hallDark=false,closing=0,handprint=0)=>{
    t+=dt;
    breeze(t,level,fast,closing);
    print(handprint);
    rain.vOffset=(t*.69)%1;
    rain.uOffset=(t*.083)%1;
    lectern.intensity=.54+level*(.46+.027*Math.sin(t*2.1)-.33*dread);
    cloud.position.set(.08*Math.sin(t*.55),.055*Math.cos(t*.81),.11*Math.sin(t*.3));
    cloud.isVisible=!fast;
    drizzle.isVisible=!fast;
    m.alpha=.42*level;
    hallPower += ((hallDark ? 0 : 1)-hallPower)*(1-Math.exp(-8*dt));
    const transom=hallPower*(.12+level*(.48+.045*Math.sin(t*1.01)+.03*Math.sin(t*4)-.25*dread));
    spill.alpha=transom*.46;
  };
}
