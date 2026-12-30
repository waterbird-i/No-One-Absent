import { Color3, Mesh, StandardMaterial, VertexBuffer, VertexData, type TransformNode } from '../babylon';
import { flatMaterial, hex, Kit } from './lowpoly';
import { complexion } from './complexion';
import { shadeFace } from './shenMaterials';

// Millimetres relative to the head joint.
type Slice = [height:number, halfWidth:number, front:number, back:number];
const sections: Slice[] = [
  [49, 1, 67, 65], [52, 12, 84, 35], [56, 18.5, 90, 14],
  [63, 28, 93.5, -3], [72, 38, 93.5, -28], [81, 46, 93, -49],
  [96, 57, 94, -68], [114, 65, 95, -87], [133, 72, 95, -98],
  [153, 76, 96, -104], [173, 75, 95, -107], [192, 75, 98, -106],
  [212, 78, 98, -99], [232, 77, 93, -85], [249, 70, 80, -74],
  [264, 54, 61, -59], [274, 31, 36, -36], [279, .3, 1, 0],
];
const smooth = (t:number) => {
  const n=Math.min(1,Math.max(0,t));
  return n*n*(3-2*n);
};
function profile(y:number, column:1|2|3) {
  let j=1;
  while(j<sections.length-1 && sections[j][0]<y)j++;
  const a=sections[Math.max(0,j-2)], b=sections[j-1], c=sections[j], d=sections[Math.min(sections.length-1,j+1)];
  const span=c[0]-b[0], t=(y-b[0])/span, u=1-t;
  const m=(c[column]-a[column])/(c[0]-a[0]);
  const n=(d[column]-b[column])/(d[0]-b[0]);
  return b[column]+(c[column]-b[column])*smooth(t)+span*t*u*(m*u-n*t);
}
const bell=(x:number,y:number)=>Math.exp(-x*x-y*y);

// Fit the shorter oval below the eyes. Round the corners of the jaw
// through depth too, so the face keeps its shape at the rush distance.
function faceHeight(y:number) {
  // Blend the vertical scale through the lower lid without compressing
  // a narrow strip of the cheekbone into a highlight.
  const d=Math.max(0,168-y);
  return (y+.351*(d-3.5*(1-Math.exp(-d/3.5))))*.001;
}
function facialPlane(f:number,y:number) {
  return f+.184*f*(1-f*f)*bell(0,(y-125)/63);
}
const eyeInset=2.7;
const irisX=32-eyeInset;

// The shared portrait has a pupil spacing of 512 px and a mouth line at
// 970 px. Reduce the slope below the nose to keep the compact lower face.
function faceU(x:number,y:number) {
  const mouth=bell(x/36,(y-96.5)/18);
  const a=Math.abs(x);
  const eye=eyeInset*smooth(a/15)*smooth((y-133)/28);
  const nose=bell(x/19,(y-130)/17);
  return .5-Math.sign(x)*Math.min(604,8*(a+eye)*(1+.062*mouth+.095*nose))/1254;
}
function faceV(y:number,x:number) {
  const a=Math.abs(x);
  const browLift=(a-irisX)*.117*bell((a-32)/24,(y-192)/9);
  const eyeSlope=(a-irisX)*.042*bell((a-30)/21,(y-172)/10);
  const py=448+(173-y+browLift+eyeSlope)*7.15-.95*Math.max(0,125-y)+
    .44*(96.5-y)*bell(0,(y-96.5)/18);
  return 1-Math.min(1236,Math.max(12,py))/1254;
}

// Paired landmarks on the front of the head. The nose and lips follow
// their own sections, so the silhouette also works in three-quarter view.
function relief(x:number,y:number) {
  const a=Math.abs(x);
  const orbit=(a-irisX)/20.6;
  const lid=y-172.1-.165*(a-irisX);
  const arch=1-Math.min(1,orbit*orbit);
  const brow=4.25*bell(orbit,(y-192-2.5*arch-.14*(a-irisX))/8);
  const socket=-5.25*bell(orbit,lid/13.8);
  const cornea=5.65*bell((a-irisX)/12.4,lid/8.6);
  const lids=arch*(1.42*bell(0,(lid-5.5*arch)/2.65)
    +.91*bell(0,(lid+6.3*arch)/2.7)-.68*bell(0,(lid-9.5*arch)/2));
  const cheek=5.65*bell((a-39)/22,(y-144-.24*(a-39))/30)
    +1.95*bell((a-22)/18,(y-132)/22)-1.28*bell((a-51)/14,(y-104)/24);
  const bridge=8.3*bell(x/(6.55+.026*Math.abs(y-155)),(y-154)/29);
  const tip=9.45*bell(x/7.65,(y-132)/10.6);
  const alae=3.8*bell((a-8.4)/4.5,(y-128.6)/6.5)
    -1.8*bell((a-6.9)/2.5,(y-124.7)/2.1)-.78*bell((a-12.3)/2,(y-127)/5);
  const philtrum=1.02*bell((a-3.5)/2.4,(y-115.6)/6.9);
  const mid=96.5+1.18*bell((a-6.4)/4,0)-.37*bell((a-14.6)/4,0);
  const lips=3.65*bell(x/15.4,(y-mid-4.6)/4.45)+4.64*bell(x/13.5,(y-mid+5.35)/5.2)
    -1.8*bell(x/16,(y-mid)/1.75)-1.3*bell((a-19.5)/4,(y-mid)/3.4);
  const chin=1.9*bell(x/16,(y-69.2)/9.5)-1.05*bell(x/16,(y-81)/5.2);
  return brow+socket+cornea+lids+cheek+bridge+tip+alae+philtrum+lips+chin;
}

function frontDepth(x:number,y:number) {
  const f=Math.sqrt(1-(x/profile(y,1))**2);
  const front=profile(y,2), back=profile(y,3);
  return (front+back)*.5+(front-back)*.5*facialPlane(f,y)+relief(x,y);
}

// 从导入的面部网格缓存眼周及面颊深度（毫米），眼睑和血泪共用同一曲面。
function cheekDepth(head:Mesh) {
  const points=head.getVerticesData(VertexBuffer.PositionKind)!;
  const indices=head.getIndices()!;
  const grid=new Float32Array(121*111);
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
    const ax=points[a]*1000,ay=points[a+1]*1000;
    const bx=points[b]*1000,by=points[b+1]*1000;
    const cx=points[c]*1000,cy=points[c+1]*1000;
    const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
    if(Math.abs(det)<1e-6)continue;
    for(let y=Math.max(90,Math.ceil(Math.min(ay,by,cy)));y<=Math.min(200,Math.max(ay,by,cy));y++){
      for(let x=Math.max(-60,Math.ceil(Math.min(ax,bx,cx)));x<=Math.min(60,Math.max(ax,bx,cx));x++){
        const u=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/det;
        const v=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/det;
        if(u<0 || v<0 || u+v>1)continue;
        const j=(y-90)*121+x+60;
        grid[j]=Math.max(grid[j],1000*(u*points[a+2]+v*points[b+2]+(1-u-v)*points[c+2]));
      }
    }
  }
  return (x:number,y:number)=>{
    const h=faceHeight(y)*1000;
    const j=(Math.floor(h)-90)*121+Math.floor(x)+60;
    const u=x-Math.floor(x),v=h-Math.floor(h);
    return (1-v)*((1-u)*grid[j]+u*grid[j+1])+v*((1-u)*grid[j+121]+u*grid[j+122]);
  };
}

// The two trails advance at different rates from the tear ducts. Follow
// the cheek surface in head space, including during the camera rush.
function tearTracks(parent:TransformNode, depth:typeof frontDepth) {
  const scene=parent.getScene(), mesh=new Mesh('shen.tears',scene);
  const data=new VertexData();
  const rows=88,cols=8;
  const positions:number[]=[], colors:number[]=[], indices:number[]=[];
  function flow(time:number,init=false) {
    let p=0;
    for(const s of [-1,1]){
      const progress=smooth(time/(s<0 ? .6 : .78));
      const height=5+(s<0?58:42)*progress;
      for(let i=0;i<=rows;i++){
        const t=i/rows, distance=height*t*(1.46-.46*t);
        const y=167.5-distance;
        const x0=s*(17.7-eyeInset+3.5*(1-Math.exp(-distance*.2))+.108*distance+
          .79*Math.sin(.165*distance)+.22*Math.sin(.36*distance+s))+.061*distance;
        const drop=height-distance;
        const bead=bell((drop-1.52)/1.4,0);
        const width=(1.12+1.14*Math.exp(-distance*.26)-.64*t+.98*bead+
          .13*Math.sin(distance*.3)+.055*Math.sin(.67*distance+s))*Math.sqrt(1-Math.max(0,1-drop/1.52)**2);
        for(let j=0;j<=cols;j++,p++){
          const u=j/cols*2-1, x=x0+width*u;
          positions[3*p]=x/1000;
          positions[3*p+1]=faceHeight(y);
          positions[3*p+2]=(depth(x,y)+.34+(.51+.56*bead)*(1-u*u))/1000;
          if(!init)continue;
          const line=j===5 ? .066+.15*bead : 0;
          colors.push(.21+.15*(1-u*u)+line,.024+line*.37,.033+line*.35,(.74+.15*bead)*(1-u**4));
          if(j<cols && i<rows){
            const q=p+cols+1;
            indices.push(p,p+1,q,q,p+1,q+1);
          }
        }
      }
    }
  }
  flow(1,true);
  const normals:number[]=[];
  VertexData.ComputeNormals(positions,indices,normals);
  data.positions=positions;data.indices=indices;data.colors=colors;data.normals=normals;
  data.applyToMesh(mesh,true);
  const mat=new StandardMaterial('shen.tearGlaze',scene);
  mat.backFaceCulling=false;mat.twoSidedLighting=true;
  mat.specularPower=81;mat.specularColor=hex('#361c1c');
  mat.emissiveColor=hex('#320f0d');
  mesh.material=mat;mesh.parent=parent;mesh.isPickable=false;mesh.isVisible=false;
  mesh.hasVertexAlpha=true;
  mat.transparencyMode=StandardMaterial.MATERIAL_ALPHABLEND;
  let last=1;
  return (visible:boolean,time:number)=>{
    mesh.isVisible=visible;
    if(!visible || last===Math.min(time,.78))return;
    last=Math.min(time,.78);
    flow(time);
    VertexData.ComputeNormals(positions,indices,normals);
    mesh.updateVerticesData(VertexBuffer.PositionKind,positions);
    mesh.updateVerticesData(VertexBuffer.NormalKind,normals);
  };
}

// Shared lid margin for the skin patch and the curved lash band. u runs
// from the tear duct to the outer corner on both eyes.
function lidMargin(u:number,amount:number) {
  const arch=Math.max(0,1-u*u)**.72;
  return 169.9+3.32*u+arch*(8.52-14.35*amount);
}

// The upper rim rolls outwards into a tapered wing. Its profile changes
// with the lid, so there is a visible edge from three-quarter view too.
function lashLine(parent:TransformNode, depth:typeof frontDepth) {
  const scene=parent.getScene(), mesh=new Mesh('shen.lashLine',scene);
  const data=new VertexData(), cols=48;
  const positions:number[]=[], colors:number[]=[], indices:number[]=[];
  function pose(amount:number,init=false) {
    let p=0;
    for(const side of [-1,1])for(let j=0;j<=3;j++){
      const t=j/3;
      for(let i=0;i<=cols;i++,p++){
        const u=2*i/cols-1;
        const weight=smooth((u+1)/.7)*(1-smooth((u-.68)/.32));
        const root=irisX+.6+u*16.5;
        const x=side*(root+t*weight*(1.1+2.1*u));
        const y=lidMargin(u,amount)+weight*(t-.24)*(1.09+.54*u-.4*amount);
        const z=depth(side*root,lidMargin(u,amount))+.34+
          weight*(1.08+2.5*t-.5*t*t);
        positions[3*p]=x/1000;
        positions[3*p+1]=faceHeight(y);
        positions[3*p+2]=z/1000;
        if(!init)continue;
        colors.push(.12,.081,.078,weight*(j===3 ? .08 : .87));
        if(i<cols && j<3){
          const q=p+cols+1;
          indices.push(p,p+1,q,q,p+1,q+1);
        }
      }
    }
  }
  pose(0,true);
  data.positions=positions;data.colors=colors;data.indices=indices;
  data.applyToMesh(mesh,true);
  const mat=flatMaterial(scene,'shen.lash',Color3.Black(),hex('#5c4946'));
  mat.backFaceCulling=false;mat.disableLighting=true;
  mat.transparencyMode=StandardMaterial.MATERIAL_ALPHABLEND;
  mesh.material=mat;mesh.hasVertexAlpha=true;mesh.parent=parent;mesh.isPickable=false;
  return (amount:number)=>{
    pose(amount);
    mesh.updateVerticesData(VertexBuffer.PositionKind,positions);
  };
}

// The upper lids travel along the corneas, from the crease down to the
// tear line. Only this small patch changes as the teacher reads or blinks.
function eyeLids(parent:TransformNode,skin:StandardMaterial,depth:typeof frontDepth) {
  const cols=48, rows=10;
  const lashes=lashLine(parent,depth);
  const data=new VertexData();
  const positions:number[]=[], colors:number[]=[], indices:number[]=[], uv:number[]=[];
  const mesh=new Mesh('shen.lids',parent.getScene());
  function pose(amount:number,init=false) {
    let p=0;
    for(const side of [-1,1])for(let j=0;j<=rows;j++){
      const t=j/rows;
      for(let i=0;i<=cols;i++,p++){
        const s=2*i/cols-1, x=side*(irisX+.6)+s*16.5;
        const arch=Math.max(0,1-s*s)**.72;
        const corner=169.8+side*s*3.34;
        const edge=lidMargin(side*s,amount);
        const y=(1-t)*(corner+13*arch)+t*edge;
        const lift=(.33+.72*t)*arch;
        positions[3*p]=x/1000;
        positions[3*p+1]=faceHeight(y);
        positions[3*p+2]=(depth(x,y)+lift)/1000;
        if(!init)continue;
        const shade=(j===rows ? .12 : j===rows-1 ? .35 : .69-.16*t);
        colors.push(.96*shade,.98*shade,shade,1);
        uv.push(faceU(x,y),faceV(183.1-2.3*t,x));
        if(i<cols && j<rows){
          const q=p+cols+1;
          indices.push(p,p+1,q,q,p+1,q+1);
        }
      }
    }
  }
  pose(1,true);
  const normals:number[]=[];
  VertexData.ComputeNormals(positions,indices,normals);
  data.positions=positions;data.normals=normals;data.colors=colors;data.uvs=uv;data.indices=indices;
  data.applyToMesh(mesh,true);
  mesh.parent=parent;mesh.material=skin;mesh.isPickable=false;mesh.receiveShadows=true;
  let last=-1;
  return (amount:number)=>{
    mesh.isVisible=amount>.025;
    if(Math.abs(last-amount)<.012 && !(amount===0 && last!==0))return;
    last=amount;
    lashes(amount);
    if(!mesh.isVisible)return;
    pose(amount);
    VertexData.ComputeNormals(positions,indices,normals);
    mesh.updateVerticesData(VertexBuffer.PositionKind,positions);
    mesh.updateVerticesData(VertexBuffer.NormalKind,normals);
  };
}

function legacyHead(parent:TransformNode) {
  const scene=parent.getScene();
  const data=new VertexData();
  const positions:number[]=[], uv:number[]=[], indices:number[]=[], colors:number[]=[];
  const rows=196, cols=176;
  const fallback=scene.getEngine().isWebGPU;
  // More samples around the lips and eyelids and fewer behind the head.
  for(let j=0;j<=rows;j++){
    const y=279-230*j/rows;
    const rx=profile(y,1), front=profile(y,2), back=profile(y,3);
    for(let i=0;i<=cols;i++){
      const u=2*i/cols-1, a=Math.PI*(u*.42+.58*u**3);
      const f=Math.cos(a), x=rx*Math.sin(a);
      const face=smooth(f*1.65);
      const z=(front+back)*.5+(front-back)*.5*facialPlane(f,y)+face*relief(x,y);
      positions.push(x/1000,faceHeight(y),z/1000);
      const px=f>0 ? x : Math.sign(x)*rx;
      uv.push(faceU(px,y),faceV(y,px));
      const hairline=1-.94*smooth((y-166)/58);
      const fringe=fallback ? .47+.53*smooth((40-x+.11*(y-171))/64) : 1;
      const jaw=.33+.67*smooth((y-49)/18);
      const temples=.11+.89*smooth((f-.09)/.58);
      const underEye=1-.065*bell((Math.abs(x)-irisX)/23,(y-166)/10);
      const arch=bell((Math.abs(x)-31)/25,(y-190)/8);
      const fold=bell((Math.abs(x)-irisX)/16,(y-180-.16*(Math.abs(x)-irisX))/2.7);
      const shade=temples*hairline*fringe*jaw*underEye*(1-.1*arch-.23*fold);
      const rose=bell(x/19,(y-96.5)/11);
      colors.push((.946-.014*rose)*shade,(.98+.085*rose)*shade,(1+.082*rose)*shade,1);
      if(i<cols && j<rows){
        const p=j*(cols+1)+i,q=p+cols+1;
        indices.push(p,p+1,q,q,p+1,q+1);
      }
    }
  }
  data.positions=positions;data.indices=indices;data.uvs=uv;data.colors=colors;
  data.normals=[];
  VertexData.ComputeNormals(positions,indices,data.normals);
  const head=new Mesh('shen.portrait',scene);
  data.applyToMesh(head);
  return head;
}

export function sculptHead(parent:TransformNode,head=legacyHead(parent)) {
  const scene=parent.getScene();
  const manager=head.morphTargetManager;
  const smile=manager?.getTargetByName('Smile')?.getPositions();
  const rest=smile ? head.getVerticesData(VertexBuffer.PositionKind,false,true)! : null;
  const posed=rest?.slice();
  // 只在表情过渡时更新同一个顶点缓冲，避免在开合册时来回切换着色器和 VAO。
  if(smile && manager){
    head.morphTargetManager=null;
    manager.dispose();
    head.markVerticesDataAsUpdatable(VertexBuffer.PositionKind,true);
  }
  let previous=-1;
  const depth=smile ? cheekDepth(head) : frontDepth;
  head.parent=parent;
  head.isPickable=false;
  head.receiveShadows=true;
  const skin=new StandardMaterial('shen.skin',scene);
  skin.specularPower=33;
  skin.specularColor=hex('#060808');
  skin.emissiveColor=hex('#272c30');
  skin.diffuseColor=hex('#585f64');
  const lighting=shadeFace(skin);
  head.material=skin;
  const {calm,bloodshot,ready}=complexion(scene);
  skin.diffuseTexture=calm;
  const trails=tearTracks(parent,depth);
  function setStage(cover:number) {
    if(!smile || !rest || !posed || previous===cover)return;
    previous=cover;
    for(let i=1;i<posed.length;i+=3)posed[i]=smile[i]+(rest[i]-smile[i])*cover;
    head.updateVerticesData(VertexBuffer.PositionKind,posed);
    skin.diffuseColor.set(.395-.092*cover,.428+.046*cover,.435+.09*cover);
    skin.emissiveColor.set(.17-.03*cover,.193+.015*cover,.207+.02*cover);
  }
  function setScare(active:boolean,elapsed:number,parting:number) {
    if(lighting)lighting.part=parting;
    const map=active ? bloodshot : calm;
    if(skin.diffuseTexture!==map)skin.diffuseTexture=map;
    trails(active,elapsed);
  }

  return {ready,setLids:eyeLids(parent,skin,depth),setScare,setStage,depth};
}

export function createGlints(parent:TransformNode) {
  const scene=parent.getScene();
  // Limbus and pinpoint reflections sit on the curved eye surface, and
  // remain attached to the head during the approach.
  const k=new Kit(scene,'shen.cornea');
  for(const side of [-1,1]){
    const x=side*irisX, z=frontDepth(x,175)/1000;
    k.ball(Color3.White(),[.00135,.0008,.0007],[x/1000,.175,z+.0006],undefined,undefined,6);
  }
  const glints=flatMaterial(scene,'shen.glints',Color3.Black(),hex('#9cc5be'));
  glints.disableLighting=true;
  glints.emissiveColor.set(.28,.33,.32);
  const pupils=k.merge('teacher.pupils',glints);
  pupils.parent=parent;pupils.isPickable=false;
  return pupils;
}
