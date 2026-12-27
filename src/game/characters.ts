import {
  Bone, Color3, DynamicTexture, ImportMeshAsync, Matrix, Mesh, MeshBuilder, PointLight, Skeleton,
  StandardMaterial, TransformNode, Vector3, VertexBuffer, type InstancedMesh, type PBRMaterial, type Scene,
} from '../babylon';
import { wrapAngle } from '../core';
import { flatMaterial, hex, Kit, vertexColorMaterial } from './lowpoly';
import { dressShen, makeRegister } from './shen';
import { MOON_DROP, MOON_SKEW } from './curtains';
import { sculptHead } from './portrait';

async function loadStudent(scene:Scene) {
  const result=await ImportMeshAsync(import.meta.env.BASE_URL+'student.glb',scene);
  const mesh=result.meshes.find(p=>p.getTotalVertices()>0) as Mesh;
  const original=mesh.material as PBRMaterial;
  const mat=new StandardMaterial('student.cloth',scene);
  mat.diffuseTexture=original.albedoTexture;
  mat.specularColor=hex('#040606');
  mat.diffuseColor=hex('#a3ada6');
  mat.emissiveColor=hex('#161b1d');
  mat.backFaceCulling=false;
  const src=mat.diffuseTexture!;
  const {width,height}=src.getSize();
  const raw=await src.readPixels()?.catch(()=>null);
  if(raw && raw.byteLength===width*height*4){
    const rgba=new Uint8ClampedArray(raw.buffer,raw.byteOffset,raw.byteLength);
    for(let i=0;i<rgba.length;i+=4){
      const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
      const v=(.24*r+.57*g+.19*b)*.54;
      rgba[i]=v+.18*r;
      rgba[i+1]=v+.24*g;
      rgba[i+2]=v+.25*b;
    }
    const tex=new DynamicTexture('uniform.night',{width,height},scene,true);
    const c=tex.getContext() as CanvasRenderingContext2D;
    const pixels=c.createImageData(width,height);
    pixels.data.set(rgba);c.putImageData(pixels,0,0);
    tex.update(false);
    mat.diffuseTexture=tex;
    src.dispose();
  }
  mesh.parent=null;
  mesh.rotationQuaternion=null;
  mesh.material=mat;
  mesh.isPickable=false;
  mesh.receiveShadows=true;
  original.dispose(false,false);
  result.meshes[0].dispose();
  return mesh;
}

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));

export interface TeacherPose {
  x: number; y: number; z: number;
  bodyYaw: number;
  lookYaw: number;
  lookPitch: number;
  speed: number;
  reading: boolean;
  scare: boolean;
  rage: number;
  lean: number;
}
export function idleTeacherPose(): TeacherPose {
  return { x: 0, z: -4, y: .18, bodyYaw: 0, lookYaw: 0, lookPitch: .15, speed: 0, reading: false, scare: false, rage: 0, lean: 0 };
}

// Bind positions in metres, +Z toward the aisle. Garment and head share this rig.
const bind: [string,number,number,number,number][] = [
  ['pelvis', -1, 0, .93, -.015],
  ['torso', 0, 0, 1, -.015],
  ['head', 1, -.013, 1.54, -.028],
  ['legL', 0, -.088, .925, -.02], ['shinL', 3, -.073, .49, .012],
  ['legR', 0, .087, .925, -.02], ['shinR', 5, .15, .49, -.006],
  ['armL', 1, -.156, 1.46, -.032], ['forearmL', 7, -.19, 1.18, -.042],
  ['armR', 1, .156, 1.46, -.032], ['forearmR', 9, .19, 1.18, -.042],
  ['grip', 1, 0, .917, .18], ['locks', 1, -.013, 1.55, -.028],
  ['fringe', 2, -.013, 1.54, -.028],
  ['temple', 2, -.013, 1.54, -.028],
  ['endsL', 12, .109, 1.414, .12],
  ['endsR', 12, -.116, 1.414, -.08],
];

function courtShoe(scene:Scene,parent:TransformNode,side:number) {
  const k=new Kit(scene,'shen.shoe');
  const upper=hex('#241f20'), sole=hex('#111414');
  k.ball(upper,[.093,.065,.236],[0,-.447,.027],[.08,0,0],undefined,16);
  k.ball(upper,[.078,.172,.096],[0,-.386,-.026],undefined,undefined,12);
  k.ball(sole,[.095,.019,.165],[0,-.479,.063],undefined,undefined,16);
  k.cyl(sole,.052,.039,.043,[0,-.467,-.054],undefined,undefined,12);
  const shoe=k.merge('shen.shoe.'+side,vertexColorMaterial(scene,'shoe.leather'));
  shoe.parent=parent;
  shoe.isPickable=false;
  return shoe;
}

function contact(scene: Scene) {
  const shadow = MeshBuilder.CreateGround('proctor.shadow',{width:.94,height:.7},scene);
  const tex = new DynamicTexture('penumbra',64,scene,false);
  const c = tex.getContext() as CanvasRenderingContext2D;
  const gradient = c.createRadialGradient(32,32,3,32,32,31);
  gradient.addColorStop(0,'#000000ec'); gradient.addColorStop(1,'#00000000');
  c.fillStyle=gradient; c.fillRect(0,0,64,64); tex.hasAlpha=true; tex.update();
  const m = new StandardMaterial('contact',scene);
  m.disableLighting=true; m.opacityTexture=tex; m.alpha=.74;
  shadow.material=m;
  shadow.isPickable=false;
  return shadow;
}

// A soft, moving silhouette over the baked floor lighting. Reusing the
// static shadow map would leave the teacher behind on every cached frame.
function castSilhouette(scene:Scene) {
  const length=1.88*Math.hypot(1,MOON_SKEW)/MOON_DROP;
  const shadow=MeshBuilder.CreateGround('proctor.cast',{width:1,height:length},scene);
  const tex=new DynamicTexture('proctor.penumbra',{width:128,height:512},scene,false);
  const c=tex.getContext() as CanvasRenderingContext2D;
  c.filter='blur(5px)';
  const fade=c.createLinearGradient(0,0,0,512);
  fade.addColorStop(0,'#00000065');fade.addColorStop(1,'#000000ee');
  c.fillStyle=fade;
  c.beginPath();
  c.moveTo(28,512);c.bezierCurveTo(52,330,36,195,38,112);
  c.quadraticCurveTo(39,95,48,92);c.lineTo(48,45);
  c.bezierCurveTo(48,0,80,0,80,45);c.lineTo(80,92);
  c.quadraticCurveTo(89,95,90,112);c.bezierCurveTo(96,230,79,336,100,512);
  c.closePath();c.fill();
  tex.hasAlpha=true;tex.update();
  const mat=new StandardMaterial('proctor.cast',scene);
  mat.disableLighting=true;mat.opacityTexture=tex;mat.alpha=.64;
  shadow.isPickable=false;shadow.material=mat;
  return shadow;
}

export class TeacherModel {
  readonly ready: Promise<void>;
  readonly root: TransformNode;
  private readonly bones: Bone[] = [];
  private readonly skeleton: Skeleton;
  private readonly light: PointLight;
  private readonly rim: PointLight;
  private readonly faceFx: TransformNode;
  private readonly hands: TransformNode;
  private readonly clasps: Mesh;
  private readonly portrait:ReturnType<typeof sculptHead>;
  private readonly shoes:Mesh[];
  private readonly facePoint = new Vector3(0,.173,.098);
  private readonly worldHead = Matrix.Identity();
  private readonly shadow: Mesh;
  private readonly cast: Mesh;
  private readonly pelvis = Vector3.Zero();
  private walk = 0;
  private read = 0;
  private bend = 0;
  private time = 0;
  private phase = 0;
  private hairYaw = 0;
  private hairBend = 0;
  private endYaw = 0;
  private endPitch = 0;
  private parting = 0;
  private scareTime = 0;

  constructor(scene: Scene, ledgerTitle:string) {
    this.root = new TransformNode('proctor',scene);
    this.shadow = contact(scene);
    this.shadow.parent=this.root;
    this.shadow.position.y=.004;
    this.cast=castSilhouette(scene);
    this.cast.parent=this.root;
    this.skeleton = new Skeleton('invigilator','invigilator',scene);
    for (const [name,parent,x,y,z] of bind) {
      const p = bind[parent];
      const offset = p ? Matrix.Translation(x-p[2], y-p[3], z-p[4]) : Matrix.Translation(x,y,z);
      this.bones.push(new Bone(name,this.skeleton,this.bones[parent] ?? null,offset));
    }
    this.hands = new TransformNode('hands',scene);
    this.hands.parent = this.root;
    this.clasps = makeRegister(scene,this.hands,ledgerTitle);
    this.clasps.parent=this.root;
    const textiles=dressShen(this.root,this.skeleton);
    this.faceFx = new TransformNode('proctor.head',scene);
    this.faceFx.parent=this.root;
    this.portrait=sculptHead(this.faceFx);
    this.ready=this.portrait.ready;
    this.shoes=[courtShoe(scene,this.root,-1),courtShoe(scene,this.root,1)];
    // Fabric and hair catch light from the window in world space as she
    // turns. Keep the face bounce separate, with four lights per surface.
    this.rim=new PointLight('shen.window',new Vector3(3.4,2.85,-2.96),scene);
    this.rim.includedOnlyMeshes=textiles;
    this.rim.diffuse.set(.33,.67,.67);
    this.rim.specular.set(.27,.66,.73);
    this.rim.range=8;
    this.setWindowLight(1);
    this.light=new PointLight('shen.bounce',new Vector3(.36,.39,.32),scene);
    this.light.parent=this.faceFx;
    this.light.specular=hex('#657e80');
    this.light.range=1.18;
    this.light.includedOnlyMeshes = this.root.getChildMeshes().filter(m=>!textiles.some(t=>m===t));
    this.light.intensity=0;
    this.update(0,idleTeacherPose(),true);
  }

  get pupils() { return this.portrait.pupils; }

  setVisible(visible: boolean) { this.root.setEnabled(visible); }

  setWindowLight(level:number) { this.rim.intensity=.9*clamp(level); }

  update(dt: number,p: TeacherPose,snap = false) {
    const blend=(a:number,b:number,k:number)=>snap ? b : a+(b-a)*(1-Math.exp(-dt*k));
    this.time+=dt;
    this.phase=(this.phase+dt*p.speed/.9*2*Math.PI)%(2*Math.PI);
    this.walk=blend(this.walk,clamp(p.speed/.8),8);
    this.read=blend(this.read,Number(p.reading),5);
    this.bend=blend(this.bend,p.lean,8);
    const rage=clamp(p.rage);
    const step=Math.sin(this.phase)*this.walk;
    const lean=.036+.19*rage+.91*this.bend;
    this.root.position.set(p.x,p.y,p.z);
    this.root.rotation.y=p.bodyYaw;
    // Offset in root space so that the direction stays fixed as she turns.
    const angle=Math.atan2(-1,MOON_SKEW)-p.bodyYaw;
    const offset=.94*Math.hypot(1,MOON_SKEW)/MOON_DROP;
    this.cast.rotation.y=angle;
    this.cast.position.set(Math.sin(angle)*offset,.003,Math.cos(angle)*offset);
    this.cast.isVisible=p.y===0 && rage<.8;
    const b=this.bones;
    b[0].setPosition(this.pelvis.set(0,.93-.008*Math.abs(step),-.015));
    b[1].setYawPitchRoll(.042*step,lean+.006*Math.sin(this.time*1.47),-.027+.013*step);
    for (let i=0;i<2;i++) {
      const sign=i?1:-1;
      const thigh=3+2*i, arm=7+2*i;
      b[thigh].setYawPitchRoll(0,.21*sign*step,0);
      b[thigh+1].setYawPitchRoll(0,.44*this.walk*Math.max(0,sign*Math.cos(this.phase)),0);
      b[arm].setYawPitchRoll(0,-.042*sign*step-.31*this.read,sign*.04*this.read);
      b[arm+1].setYawPitchRoll(0,-.32*this.read,0);
    }
    const rel=clamp(wrapAngle(p.lookYaw-p.bodyYaw),-1.38,1.38);
    const twitch=p.scare ? .022*Math.sin(27*this.time)+.013*Math.sin(43*this.time) : 0;
    const pitch=clamp(p.lookPitch-lean+.33*this.read+.033*(1-rage),-1.32,1.1)+twitch;
    const tilt=-.322+.17*this.read+.46*rage+twitch;
    b[2].setYawPitchRoll(rel,pitch,tilt);
    // Rotate about the base of the skull rather than the bottom of the neck.
    const pivot=.118, rot=b[2].getLocalMatrix().m;
    const nod=smooth((pitch-.14)/.45);
    const cant=.046-.031*this.read-.036*rage;
    b[2].setPosition(this.pelvis.set(cant-pivot*rot[4],.568+pivot*(1-rot[5])+.008*nod,-.013-pivot*rot[6]+.033*nod));
    b[11].setPosition(this.pelvis.set(.012*step,-.083+.32*this.read,.195+.156*this.read));
    b[11].setYawPitchRoll(.07*step,.51*this.read,.095-.07*this.read);
    this.hairYaw=blend(this.hairYaw,.22*rel,4);
    this.hairBend=blend(this.hairBend,.036*step-.75*lean-.061*nod,5);
    b[12].setYawPitchRoll(this.hairYaw,this.hairBend,.012*Math.sin(this.time*1.23)+.014*step);
    // Follow the already damped locks. The ends settle after the turn,
    // with the nearer side lifting first when she brings up the book.
    this.endYaw=blend(this.endYaw,this.hairYaw,3.6);
    this.endPitch=blend(this.endPitch,this.hairBend,4.2);
    const lag=this.endYaw-this.hairYaw;
    const dip=clamp(this.endPitch-this.hairBend,-.12,.12);
    b[15].setYawPitchRoll(lag,.47*dip+.026*this.read,.33*lag+.017*Math.sin(this.time*1.7)+.014*step);
    b[16].setYawPitchRoll(lag*.82,.63*dip,-.18*lag+.012*Math.cos(this.time*1.46)-.01*step);
    this.parting=blend(this.parting,p.scare ? 1 : 0,p.scare ? 23 : 9);
    b[13].setPosition(this.pelvis.set(.048*this.parting+.013*lag,0,.004*this.parting));
    b[14].setPosition(this.pelvis.set(-.021*this.parting+.009*lag,0,0));
    const eyelid=p.scare ? 0 : Math.max(this.read*.55,1-smooth(Math.abs(this.time%10.4-8.3)/.17));
    this.scareTime=p.scare ? (snap ? 1 : this.scareTime+dt) : 0;
    this.portrait.setScare(p.scare,this.scareTime,this.parting);
    this.portrait.setLids(eyelid);
    this.portrait.pupils.isVisible=eyelid<.36;
    this.portrait.glints.emissiveColor.set(.28,.33,.32);
    this.light.diffuse.set(.82,.91,.94);
    this.light.position.set(p.scare ? -.16 : -.27,p.scare ? .29 : .31,.44);
    this.light.intensity=p.scare ? .76+.035*Math.sin(13*this.time) : .36;
    this.skeleton.computeAbsoluteMatrices(true);
    this.hands.setPreTransformMatrix(b[11].getAbsoluteMatrix());
    this.clasps.setPreTransformMatrix(b[1].getAbsoluteMatrix());
    this.faceFx.setPreTransformMatrix(b[2].getAbsoluteMatrix());
    this.shoes[0].setPreTransformMatrix(b[4].getAbsoluteMatrix());
    this.shoes[1].setPreTransformMatrix(b[6].getAbsoluteMatrix());
  }

  faceWorld(out: Vector3 = new Vector3()) {
    this.bones[2].getAbsoluteMatrix().multiplyToRef(this.root.computeWorldMatrix(true),this.worldHead);
    return Vector3.TransformCoordinatesToRef(this.facePoint,this.worldHead,out);
  }

  placeFaceAt(target: Vector3) {
    this.root.position.addInPlace(target.subtract(this.faceWorld()));
    this.root.computeWorldMatrix(true);
  }
}

export interface StudentMesh {
  body: Mesh | InstancedMesh;
  head: Mesh | InstancedMesh;
  neck: Vector3;
  yaw: number;
  tilt: number;
  glints: Mesh | InstancedMesh;
}

// Three silhouettes with a common animated pivot. Only a single copy of
// each haircut and one pair of catchlights are sent to the GPU.
function details(scene: Scene) {
  const kit = new Kit(scene,'hair');
  const silk = hex('#11151a');
  const fabric = vertexColorMaterial(scene,'hair.dark');
  fabric.specularColor = hex('#050608');
  fabric.emissiveColor.set(.025,.027,.032);
  kit.ball(silk,[.218,.192,.242],[.002,.142,.054],[.22,0,0]);
  kit.ball(silk,[.191,.207,.139],[.001,.083,-.023],[.12,0,0]);
  for (const side of [-1,1]) {
    kit.ball(silk,[.045,.18,.132],[side*.087,.084,.056],[.17,0,.085*side]);
  }
  const bob = kit.merge('hair.bob',fabric);
  kit.ball(silk,[.213,.195,.228],[0,.14,.043]);
  kit.ball(silk,[.073,.087,.086],[0,.19,-.062]);
  kit.torus(hex('#912427'),.058,.012,[0,.175,-.087],[Math.PI/2,0,0]);
  for (let i=0;i<4;i++) {
    kit.ball(silk,[.048-.004*i,.103,.058],[.007*Math.sin(i*4),.16-i*.056,-.107-i*.013],[.25,0,.09*Math.sin(i)]);
  }
  const tail = kit.merge('hair.tail',fabric);
  // Close the collar seam when the chin rotates past the shoulder.
  kit.ball(hex('#432721'),[.112,.082,.108],[0,.021,.028],[.17,0,0]);
  const jaw = kit.merge('jaw',fabric);
  const makeMask = (cotton:Color3, seam:Color3) => {
    const fold = .29;
    kit.box(cotton,[.089,.074,.015],[0,.014,.124],[fold,0,0]);
    for(const side of [-1,1]) {
      kit.box(cotton,[.044,.073,.013],[side*.057,.02,.108],[fold,.78*side,0]);
      kit.limb(seam,.002,[side*.07,.033,.1],[side*.084,.075,.027]);
    }
    for (let i=-1;i<2;i++) kit.box(seam,[.085,.002,.003],[0,.013+.014*i,.132+.004*i],[fold,0,0]);
    return kit.merge('mask',fabric);
  };
  const mask = makeMask(hex('#a0bebb'),hex('#719594'));
  const dark = makeMask(hex('#20272c'),hex('#363d44'));
  for(const side of [-1,1]){
    kit.ball(Color3.White(),[.007,.007,.005],[side*.033,.055,side<0?.149:.136],undefined,undefined,5);
  }
  const shine=kit.merge('watch',flatMaterial(scene,'catchlight',Color3.Black(),hex('#ffc5a4')));
  const used = new Set<Mesh>();
  return (parent:TransformNode,i:number) => {
    const attach=(part:Mesh) => {
      const child = used.has(part) ? part.createInstance(part.name+'.'+i) : part;
      child.parent=parent;
      child.isPickable=false;
      used.add(part);
      return child;
    };
    const cut = [0,2,1,1,0,2,0,1,2,0,0,1,2,0,2,0,0,1][i];
    attach(jaw);
    if(i%4===2 || i===4) attach(mask);
    else if(i%4===1 || i===7) attach(dark);
    if (cut) attach(cut===1?bob:tail);
    return attach(shine);
  };
}

/** Split the seated figure at the collar once. The rest of the class shares
 * the two source geometries, including the material and its atlas. */
export async function buildClass(scene: Scene, seats: {x:number; z:number}[]): Promise<StudentMesh[]> {
  const body = await loadStudent(scene);
  const points = body.getVerticesData(VertexBuffer.PositionKind)!;
  const indices = body.getIndices()!;
  const neck = new Vector3(.046, 1.058, .108);
  const headFaces: number[] = [], bodyFaces: number[] = [];
  for (let i=0; i<indices.length; i+=3) {
    const a=indices[i], b=indices[i+1], c=indices[i+2];
    const y=(points[3*a+1]+points[3*b+1]+points[3*c+1])/3;
    const z=(points[3*a+2]+points[3*b+2]+points[3*c+2])/3;
    const target = y + .18*(z-neck.z) > neck.y ? headFaces : bodyFaces;
    target.push(a,b,c);
  }
  const head = body.clone('student.head',null,true);
  head.makeGeometryUnique();
  const local = Float32Array.from(points);
  for (let i=0; i<local.length; i+=3) {
    local[i]-=neck.x; local[i+1]-=neck.y; local[i+2]-=neck.z;
  }
  head.setVerticesData(VertexBuffer.PositionKind,local);
  head.setIndices(headFaces);
  // Match the desktop, independent of each pupil's head size. Keep the
  // elbows behind the edge, easing the wrists up onto the paper.
  const seated=Float32Array.from(points);
  for(let i=0;i<seated.length;i+=3){
    const y=seated[i+1], z=seated[i+2];
    if(y<.67 || y>.92 || z<.115)continue;
    const reach=smooth((z-.115)/.116)*smooth((.92-y)/.1);
    seated[i+1]+=reach*(.025+.79*Math.max(0,.747-y));
  }
  body.setVerticesData(VertexBuffer.PositionKind,seated);
  body.setIndices(bodyFaces);
  const dress = details(scene);
  return seats.map((seat,i)=>{
    const root = new TransformNode('pupil.' + i,scene);
    const side = (i % 4 === 1 ? .057 : -.021);
    root.position.set(seat.x+side,0,seat.z+.018);
    const yaw = Math.PI + (i % 4 === 1 ? -.135 : .093*Math.cos(i*4.15));
    root.rotation.y = yaw;
    root.scaling.set(.92+.083*Math.sin(i*7),1,1);
    const torso = i ? body.createInstance('uniform.'+i) : body;
    torso.parent = root;
    root.freezeWorldMatrix();
    torso.freezeWorldMatrix();
    const face = i ? head.createInstance('face.'+i) : head;
    face.parent = root;
    face.position.copyFrom(neck);
    face.scaling.setAll(1+.048*Math.cos(i));
    face.isPickable=torso.isPickable=false;
    return {body:torso,head:face,glints:dress(face,i),neck:Vector3.TransformCoordinates(neck,root.computeWorldMatrix(true)),yaw,tilt:.14*Math.sin(i*2.7)};
  });
}
