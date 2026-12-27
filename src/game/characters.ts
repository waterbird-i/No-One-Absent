import {
  Bone, Color3, DynamicTexture, ImportMeshAsync, Matrix, Mesh, MeshBuilder, PointLight, Skeleton,
  StandardMaterial, TransformNode, Vector3, VertexBuffer, type InstancedMesh, type PBRMaterial, type Scene,
} from '../babylon';
import { wrapAngle } from '../core';
import { flatMaterial, hex, Kit, vertexColorMaterial } from './lowpoly';

export async function loadActor(scene: Scene, role: 'student' | 'teacher'): Promise<Mesh> {
  const result = await ImportMeshAsync(import.meta.env.BASE_URL + role + '.glb', scene);
  const mesh = result.meshes.find(part => part.getTotalVertices() > 0) as Mesh;
  const original = mesh.material as PBRMaterial;
  const mat = new StandardMaterial(role + '.cloth', scene);
  mat.diffuseTexture = original.albedoTexture;
  mat.specularColor = hex('#141413');
  mat.emissiveColor = hex(role === 'teacher' ? '#524e50' : '#252c2d');
  mat.backFaceCulling = false;
  mesh.parent = null;
  mesh.rotationQuaternion = null;
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.receiveShadows = true;
  // Use one diffuse map per character instead of a PBR shader for every school uniform.
  original.dispose(false, false);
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
  rage: number;
  lean: number;
}
export function idleTeacherPose(): TeacherPose {
  return { x: 0, z: -4, y: .18, bodyYaw: 0, lookYaw: 0, lookPitch: .15, speed: 0, reading: false, rage: 0, lean: 0 };
}

// Bind positions in metres in the Blender export. +Z faces the aisle.
const bind: [string,number,number,number,number][] = [
  ['pelvis', -1, 0, .93, -.015],
  ['torso', 0, 0, 1, -.015],
  ['head', 1, -.013, 1.54, -.028],
  ['legL', 0, -.088, .925, -.02], ['shinL', 3, -.073, .49, .012],
  ['legR', 0, .087, .925, -.02], ['shinR', 5, .15, .49, -.006],
  ['armL', 1, -.156, 1.46, -.032], ['forearmL', 7, -.19, 1.18, -.042],
  ['armR', 1, .156, 1.46, -.032], ['forearmR', 9, .19, 1.18, -.042],
];

function rig(mesh: Mesh, skeleton: Skeleton) {
  const position = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const ids = new Float32Array(mesh.getTotalVertices() * 4);
  const weights = new Float32Array(ids.length);
  for (let i = 0; i < mesh.getTotalVertices(); i++) {
    const x = position[3*i], y = position[3*i+1], a = Math.abs(x);
    const offset = 4*i;
    const pair = (first: number, next: number, blend: number) => {
      const k = smooth(blend);
      ids[offset] = first; ids[offset+1] = next;
      weights[offset] = 1-k; weights[offset+1] = k;
    };
    if (y > 1.5) pair(1,2,(y-1.516)/.082);
    else if (y > .74 && a > .148 + .058 * clamp((1.26-y)/.39) && a > .135 + Math.max(0,y-1.4)*.36) {
      const arm = x < 0 ? 7 : 9;
      if (y > 1.3) pair(arm,1,(y-1.375)/.135);
      else pair(arm+1,arm,(y-1.119)/.126);
    } else if (y > .95) pair(0,1,(y-.95)/.18);
    else {
      const thigh = x < .076 * (1-y) ? 3 : 5;
      if (y > .64) pair(thigh,0,(y-.78)/.163);
      else pair(thigh+1,thigh,(y-.40)/.17);
    }
  }
  mesh.setVerticesData(VertexBuffer.MatricesIndicesKind,ids,false,4);
  mesh.setVerticesData(VertexBuffer.MatricesWeightsKind,weights,false,4);
  mesh.skeleton = skeleton;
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

export class TeacherModel {
  readonly ready: Promise<void>;
  readonly root: TransformNode;
  private readonly bones: Bone[] = [];
  private readonly skeleton: Skeleton;
  private readonly light: PointLight;
  private readonly faceFx: TransformNode;
  private readonly eyes: Mesh;
  private readonly iris: Mesh;
  private readonly facePoint = new Vector3(0,.175,.105);
  private readonly worldHead = Matrix.Identity();
  private readonly shadow: Mesh;
  private readonly pelvis = Vector3.Zero();
  private walk = 0;
  private read = 0;
  private bend = 0;
  private time = 0;
  private phase = 0;

  constructor(scene: Scene) {
    this.root = new TransformNode('proctor',scene);
    this.shadow = contact(scene);
    this.shadow.parent=this.root;
    this.shadow.position.y=.004;
    this.skeleton = new Skeleton('invigilator','invigilator',scene);
    for (const [name,parent,x,y,z] of bind) {
      const p = bind[parent];
      const offset = p ? Matrix.Translation(x-p[2], y-p[3], z-p[4]) : Matrix.Translation(x,y,z);
      this.bones.push(new Bone(name,this.skeleton,this.bones[parent] ?? null,offset));
    }
    this.ready = loadActor(scene,'teacher').then(mesh => {
      mesh.parent = this.root;
      rig(mesh,this.skeleton);
      const ledger = new Kit(scene,'ledger');
      ledger.box(hex('#700f0e'),[.038,.248,.17],[0,-.36,.02]);
      ledger.box(hex('#e6d1a7'),[.026,.228,.158],[0,-.36,.031]);
      ledger.box(hex('#bd8b49'),[.041,.012,.17],[0,-.403,.022]);
      const record = ledger.merge('register',vertexColorMaterial(scene));
      record.attachToBone(this.bones[8],mesh);
      record.position.set(-.067,.005,.045);
      record.isPickable=false;
      // Keep the short-range face light out of unrelated material shaders.
      this.light.includedOnlyMeshes = this.root.getChildMeshes();
    });
    this.faceFx = new TransformNode('proctor.mask',scene);
    this.faceFx.parent=this.root;
    const k = new Kit(scene,'sockets');
    for (const side of [-1,1]) {
      k.ball(Color3.Black(),[.052,.029,.026],[side*.036,.176,.095],undefined,undefined,12);
      k.cyl(hex('#540303'),.0038,.0004,.071,[side*.037,.134,.099],[.14,0,side*.05],undefined,6);
    }
    // A wire smile follows the cheek curvature, with uneven stitches.
    const lips=hex('#290309');
    const edge=(u:number):[number,number,number] =>
      [.009+.045*u,.108+.015*u*u,.119-.027*u*u];
    for(let i=-8;i<8;i++) {
      const u=i/8;
      k.limb(lips,.001+.006*(1-u*u),edge(u),edge(u+.125));
      if(i%2===0){
        const [x,y,z]=edge(u);
        const skew=.003*Math.sin(i*13);
        k.limb(hex('#120d10'),.0011,[x-skew,y-.009,z+.002],[x+skew,y+.009,z+.005]);
      }
    }
    this.eyes = k.merge('teacher.hollow',vertexColorMaterial(scene));
    this.eyes.parent=this.faceFx;
    for (const side of [-1,1]) k.ball(Color3.White(),[.005,.006,.004],[side*.036,.176,.109],undefined,undefined,8);
    this.iris=k.merge('teacher.pupils',flatMaterial(scene,'teacher.red',Color3.Black(),hex('#ff4225')));
    this.iris.parent=this.faceFx;
    this.light=new PointLight('rage',new Vector3(0,.084,.36),scene);
    this.light.parent=this.faceFx;
    this.light.specular=Color3.Black();
    this.light.range=1.45;
    this.light.diffuse=hex('#ff4229');
    this.light.intensity=0;
    this.update(0,idleTeacherPose(),true);
  }

  get pupils() { return this.iris; }

  setVisible(visible: boolean) { this.root.setEnabled(visible); }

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
    const b=this.bones;
    b[0].setPosition(this.pelvis.set(0,.93-.018*Math.abs(step),-.015));
    b[1].setYawPitchRoll(.066*step,lean+.013*Math.sin(this.time*2),.022*step);
    for (let i=0;i<2;i++) {
      const sign=i?1:-1;
      const thigh=3+2*i, arm=7+2*i;
      const reading=i===0?this.read:0;
      b[thigh].setYawPitchRoll(0,.32*sign*step,0);
      b[thigh+1].setYawPitchRoll(0,.44*this.walk*Math.max(0,sign*Math.cos(this.phase)),0);
      b[arm].setYawPitchRoll(0,-.22*sign*step-.4*reading-.79*rage,sign*.09*rage);
      b[arm+1].setYawPitchRoll(0,-.09-1.19*reading-.18*rage,0);
    }
    const rel=clamp(wrapAngle(p.lookYaw-p.bodyYaw),-1.38,1.38);
    const twitch=rage*(.04*Math.sin(27*this.time)+.02*Math.sin(43*this.time));
    b[2].setYawPitchRoll(rel,clamp(p.lookPitch-lean+.42*this.read,-1.32,1.1)+twitch,.43*rage+twitch);
    this.eyes.setEnabled(rage>.4);
    this.iris.setEnabled(rage>.4);
    this.light.intensity=rage*(1.7+.16*Math.sin(13*this.time));
    this.skeleton.computeAbsoluteMatrices(true);
    if (rage > 0) this.faceFx.setPreTransformMatrix(b[2].getAbsoluteMatrix());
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
  fabric.specularColor = hex('#101821');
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
  const body = await loadActor(scene, 'student');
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
  body.setIndices(bodyFaces);
  const dress = details(scene);
  return seats.map((seat,i)=>{
    const root = new TransformNode('pupil.' + i,scene);
    const side = (i % 4 === 1 ? .057 : -.021);
    root.position.set(seat.x+side,0,seat.z+.018);
    const yaw = Math.PI + (i % 4 === 1 ? -.135 : .093*Math.cos(i*4.15));
    root.rotation.y = yaw;
    root.scaling.set(.92+.083*Math.sin(i*7),1+.009*Math.cos(i*4.2),1);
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
