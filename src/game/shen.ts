import { type Color3, DynamicTexture, ImportMeshAsync, VertexBuffer, Mesh, MeshBuilder, StandardMaterial, VertexData, type Scene, type Skeleton, type TransformNode } from '../babylon';
import { hex, Kit, vertexColorMaterial } from './lowpoly';
import { shadeHair } from './shenMaterials';

const hairLanes=8;
const turn = Math.PI * 2;
const sat = (t:number) => Math.min(1,Math.max(0,t));
const rand = (i:number) => (Math.sin(813.17*i + .72)*7561.7)%1*.5+.5;
type Ring = [y:number, rx:number, rz:number, z:number, x?:number];
type Skin = [first:number, second:number, mix:number, third?:number, thirdWeight?:number];

// Build indexed, UV-mapped strips in the teacher's bind space. Adjacent
// strips share a material and a skeleton, including the moving hem.
class Tailor {
  private points:number[]=[];
  private triangles:number[]=[];
  private colors:number[]=[];
  private uv:number[]=[];
  private joints:number[]=[];
  private weights:number[]=[];
  private flow:number[]=[];
  strip(cols:number, rows:number, sample:(u:number,v:number,j:number)=>[number,number,number,Color3,Skin,number?],
    lock?:{lane:number,noise:number}) {
    const start=this.points.length;
    for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++){
      const u=i/cols, v=j/rows;
      const [x,y,z,c,[a,b,k,d=0,w=0],alpha=1]=sample(u,v,j);
      const index=this.points.length/3;
      this.points.push(x,y,z);
      this.colors.push(c.r,c.g,c.b,alpha);
      this.uv.push(lock ? (lock.lane+.045+u*.91)/hairLanes : u,1-v);
      this.joints.push(a,b,d,0);
      this.weights.push((1-k)*(1-w),k*(1-w),w,0);
      if(i<cols && j<rows){
        const next=index+cols+1;
        this.triangles.push(index,index+1,next,next,index+1,next+1);
      }
    }
    if(lock){
      // A centred difference follows the curved card in bind space. Use
      // single-sided distances at the roots and tapered tips.
      const stride=3*(cols+1);
      for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
        const p=start+stride*j+3*i;
        const a=j ? p-stride : p, b=j===rows ? p : p+stride;
        const dx=this.points[b]-this.points[a],dy=this.points[b+1]-this.points[a+1];
        const dz=this.points[b+2]-this.points[a+2],len=Math.hypot(dx,dy,dz);
        if(len>1e-9)this.flow.push(dx/len,dy/len,dz/len,lock.noise);
        else this.flow.push(0,-1,0,lock.noise);
      }
    }
  }
  finish(parent:TransformNode,skeleton:Skeleton|null,mat:StandardMaterial) {
    const data=new VertexData();
    data.positions=this.points;
    data.indices=this.triangles;
    data.uvs=this.uv;
    data.colors=this.colors;
    if(skeleton){
      data.matricesIndices=this.joints;
      data.matricesWeights=this.weights;
    }
    data.normals=[];
    VertexData.ComputeNormals(this.points,this.triangles,data.normals);
    const mesh=new Mesh(mat.name,parent.getScene());
    data.applyToMesh(mesh);
    if(this.flow.length)mesh.setVerticesData('hairFlow',this.flow,false,4);
    mesh.parent=parent;
    mesh.skeleton=skeleton;
    mat.backFaceCulling=false;
    mat.twoSidedLighting=true;
    mesh.material=mat;
    mesh.receiveShadows=true;
    mesh.isPickable=false;
    return mesh;
  }
}

// The cloth shares one woven atlas, with a larger pattern down the skirt.
function damask(scene:Scene) {
  const w=768,h=1536;
  const tex=new DynamicTexture('damask',{width:w,height:h},scene,true);
  const c=tex.getContext() as CanvasRenderingContext2D;
  c.fillStyle='#898d8f';c.fillRect(0,0,w,h);
  c.lineCap='round';
  function petal(count:number, radius:number, light:string){
    c.save();
    for(let i=0;i<count;i++){
      c.rotate(turn/count);
      c.beginPath();
      c.moveTo(0,0);
      c.bezierCurveTo(-radius*.72,radius*.8,-radius*.33,radius*1.18,0,radius);
      c.bezierCurveTo(radius*.35,radius*1.23,radius*.7,radius*.78,0,0);
      c.fillStyle=light;c.fill();
      c.strokeStyle='#40465280';c.lineWidth=1.15;c.stroke();
      c.beginPath();c.moveTo(0,0);c.lineTo(0,radius*.8);
      c.strokeStyle='#f0eee198';c.lineWidth=1.4;c.stroke();
    }
    c.restore();
  }
  for(let row=0;row<12;row++)for(let col=-1;col<6;col++){
    const id=row*91+col;
    c.save();
    c.translate((col+.5+(row%2)*.5)*128, row*128+54);
    c.rotate(.77*rand(id)+.12);
    c.scale(row%2===0?1:-1,1);
    c.beginPath();c.moveTo(-52,-64);c.bezierCurveTo(-10,7,-97,46,34,97);
    c.strokeStyle='#4249459c';c.lineWidth=5;c.stroke();
    c.strokeStyle='#d4d7cebe';c.lineWidth=2;c.stroke();
    for(let j=0;j<5;j++){
      c.save();
      c.translate(j===4?-15:-38, j*26-46);
      c.rotate(j%2===0 ? -1.05 : 1.15);
      c.beginPath();c.moveTo(0,0);c.quadraticCurveTo(-13,19,1,35);c.quadraticCurveTo(12,16,0,0);
      c.fillStyle=j%2?'#515751a0':'#c9cbc4c0';c.fill();
      c.beginPath();c.moveTo(0,0);c.lineTo(1,32);c.stroke();
      c.restore();
    }
    c.translate(10,3);
    c.rotate(rand(id+92)*turn);
    petal(8,36,'#b1b4ad');c.rotate(.33);
    petal(6,24,'#747c7c');petal(5,13,'#d1cbc1');
    c.restore();
  }
  c.fillStyle='#12161838';
  for(let i=0;i<h;i+=2) c.fillRect(0,i,w,1);
  c.fillStyle='#faf7ed22';
  for(let i=0;i<w;i+=3) c.fillRect(i,0,1,h);
  tex.update();
  return tex;
}

// Interpolate cross-sections at construction time, keeping the small returns
// at the collar, cuffs and hem round without adding per-frame deformation.
function fitRings(profile:Ring[],steps:number) {
  const result:Ring[]=[];
  for(let i=0;i<profile.length-1;i++){
    const a=profile[Math.max(0,i-1)],b=profile[i],d=profile[i+1],e=profile[Math.min(profile.length-1,i+2)];
    for(let j=0;j<steps;j++){
      const t=j/steps;
      result.push(b.map((value,k)=>{
        const p=a[k]!,q=d[k]!,r=e[k]!;
        return value!+.5*t*(q-p+t*(2*p-5*value!+4*q-r+t*(3*value!-p-3*q+r)));
      }) as Ring);
    }
  }
  result.push(profile.at(-1)!);
  return result;
}

const bodice:Ring[]=[
  [1.588,.058,.057,-.021],[1.59,.063,.065,-.021],[1.585,.064,.066,-.021],
  [1.575,.063,.064,-.021],[1.528,.064,.065,-.022],[1.518,.071,.068,-.022],
  [1.503,.117,.083,-.022],[1.485,.158,.092,-.025],[1.454,.174,.096,-.024],
  [1.404,.164,.112,-.017],[1.354,.155,.12,-.004],[1.31,.148,.113,-.005],
  [1.263,.129,.097,-.011],[1.216,.116,.089,-.014],[1.164,.111,.084,-.015],
  [1.109,.119,.092,-.016],[1.055,.134,.1,-.016],[.992,.15,.114,-.016],
  [.935,.161,.121,-.02],[.86,.163,.122,-.018],[.785,.162,.12,-.016],
  [.69,.162,.122,-.013],[.58,.164,.131,-.012],[.47,.17,.144,-.011],
  [.36,.181,.152,-.009],[.235,.195,.162,-.01],[.126,.21,.176,-.016],
  [.059,.225,.187,-.018],[.035,.229,.191,-.019],[.033,.222,.188,-.019],
];
const bell=(x:number)=>Math.exp(-x*x);

// Map a front-panel feature onto the same sections as the fabric.
function frontDepth(x:number,y:number) {
  let i=2;
  while(i<bodice.length-2 && bodice[i+1][0]>y)i++;
  const a=bodice[i], b=bodice[i+1], t=sat((a[0]-y)/(a[0]-b[0]));
  const rx=a[1]+(b[1]-a[1])*t, rz=a[2]+(b[2]-a[2])*t;
  return a[3]+(b[3]-a[3])*t+rz*Math.sqrt(sat(1-(x/rx)**2));
}
function overlap(y:number){
  const t=sat((1.526-y)/.145);
  return .001+.14*t*t*(2.24-1.24*t);
}

export function dressShen(root:TransformNode,sk:Skeleton) {
  const scene=root.getScene(),coat=new Tailor();
  const ink=hex('#3e4146'), cord=hex('#605f57');
  const rings=fitRings(bodice,4);
  coat.strip(120,rings.length-1,(u,_v,j)=>{
    const [y,rx,rz,cz]=rings[j],a=(u-.5)*turn;
    const front=Math.cos(a), side=Math.sin(a);
    const drape=sat((1.11-y)*1.23);
    const f=a+.065*Math.sin(4.2*y+a)+.024*Math.sin(8*y-3*a);
    const pleat=.62*Math.cos(13*f)+.27*Math.sin(22*f+y)+.16*Math.sin(31*f-2*y);
    const ease=bell((y-1.194)/.084);
    const diagonal=Math.sin(107*y+7.3*side+1.4*front)+.45*Math.sin(163*y-9.1*side);
    const gather=ease*.0032*diagonal*(.34+.66*Math.abs(side));
    const ripple=.0021*bell((y-1.32)/.085)*Math.sin(67*y-8*Math.abs(side));
    const offset=(.001+.018*drape)*pleat+gather+ripple;
    const x=(rx+offset)*side;
    const z=cz+(rz+offset)*front;
    const drop=.011*drape*pleat+.004*drape*Math.sin(5*a+1.2);
    const split=bell(x/.031)*sat(front)*sat((y-1.553)/.034);
    const skin:Skin=y>.94 ? [0,1,sat((y-.96)/.23)] : [0,x<0?3:5,sat((.91-y)*1.35)*sat(Math.abs(x)*7)*.52];
    const piping=j===4 || j===20 || j===112;
    const shadow=(1-.26*bell((y-1.383)/.13)*side**6)*(1-.35*bell((y-.945)/.17)*sat(front));
    const tint=(piping?cord:ink).scale((1.06+.24*pleat+.12*ease*diagonal-.23*drape)*shadow);
    return [x,y+drop-.021*split,z,tint,skin];
  });
  // Raised edging curves across the shoulder from the opening in the collar.
  for(const side of [0,1]){
    coat.strip(8,64,(u,t)=>{
      const y=1.579-.19*t, x=overlap(y)+side*.005;
      const a=u*turn,r=side ? .0009 : .0019;
      return [x+Math.sin(a)*r,y,frontDepth(x,y)+.002+r*Math.cos(a),cord.scale(side ? .69 : 1.16),[1,1,0]];
    });
  }
  const sleeve=fitRings([
    [1.496,.002,.002,-.023,.138],[1.485,.045,.057,-.024,.145],
    [1.46,.061,.074,-.023,.161],[1.425,.057,.069,-.021,.17],
    [1.365,.051,.059,-.01,.177],[1.289,.044,.052,-.005,.181],
    [1.225,.042,.05,.002,.184],[1.19,.047,.052,.012,.185],
    [1.156,.044,.05,.027,.185],[1.108,.043,.047,.061,.172],
    [1.049,.04,.045,.111,.161],[1.003,.036,.04,.155,.151],
    [.974,.031,.034,.177,.147],[.964,.032,.032,.181,.146],
    [.956,.034,.031,.185,.146],[.952,.034,.031,.187,.146],
    [.951,.029,.026,.187,.146],[.956,.023,.02,.187,.146],
  ],4);
  for(const sign of [-1,1]){
    coat.strip(48,sleeve.length-1,(u,_v,j)=>{
      const [y,rx,rz,z,x]=sleeve[j],a=u*turn;
      const h=Math.cos(a),cross=Math.sin(a), forearm=sat((1.18-y)/.127);
      const crease=bell((y-1.19)/.088);
      const ripple=Math.sin(y*148+3.2*h+1.7*cross)+.44*Math.sin(y*195-3*cross+sign);
    const r=.0015*Math.sin(6*a+4*y)+.003*crease*ripple;
      const elbow=sign<0?8:10;
      const skin:Skin=j<=28?[1,elbow,sat((j-10)/18)]:[elbow,sign<0?17:11,sat((j-28)/27)];
      const edge=j===53 || j===59;
      const color=(edge?cord:ink).scale(1+.17*crease*ripple+.14*cross*sign-.36*sat((j-60)/5));
      return [sign*x!+(rx+r)*cross,y+.014*h*forearm,z+(rz+r)*h,color,skin];
    });
  }
  const gown=coat.finish(root,sk,dressMaterial(scene));
  const neck=new Tailor();
  const ash=hex('#9c9992');
  neck.strip(48,10,(u,v)=>{
    const a=u*turn, rx=.036+.011*v**3;
    const shade=(.18+.13*Math.max(0,-Math.sin(a)))*(.58+.42*Math.sin(v*Math.PI));
    return [rx*Math.sin(a)-.012*(1-v),1.68-.137*v,-.022+.042*Math.cos(a),
      ash.scale(shade),[2,1,sat((v-.11)/.75)]];
  });
  neck.finish(root,sk,vertexColorMaterial(scene,'shen.neck'));
  return [gown,...longHair(root,sk)];
}

function dressMaterial(scene: Scene) {
  const silk=vertexColorMaterial(scene,'shen.dress');
  silk.diffuseTexture=damask(scene);
  // StandardMaterial replaces the highlight colour if it samples a
  // specular texture. Keep the bright warp threads in the albedo only.
  silk.emissiveColor=hex('#1d2226');
  silk.specularColor=hex('#1e2423');
  silk.specularPower=25;
  return silk;
}

// Each lane contains a different family of locks. Individual strands
// share a guide but separate toward their tips. Padding isolates mip levels.
function filamentMap(scene:Scene,solid:boolean) {
  const w=1024,h=1024,lane=w/hairLanes;
  const tex=new DynamicTexture(solid?'shen.satin':'shen.filament',{width:w,height:h},scene,true);
  const c=tex.getContext() as CanvasRenderingContext2D;
  if(solid){c.fillStyle='#85888a';c.fillRect(0,0,w,h);}
  for(let k=0;k<hairLanes;k++){
    c.save();
    c.translate(k*lane,0);
    c.beginPath();c.rect(0,0,lane,h);c.clip();
    const density=solid ? 12 : [8,6,9,5,7,4,3,2][k];
    for(let clump=0;clump<density;clump++){
      const seed=k*819+clump*137;
      const center=solid ? (clump+.5)*lane/density
        : lane*(.18+.64*(clump+rand(seed+6))/density);
      const bend=32*(rand(seed+1)-.5);
      const fan=24*(rand(seed+14)-.5);
      const shine=rand(seed+23);
      for(let j=0;j<(solid ? 17 : 12);j++){
        const id=seed+31*j;
        const radius=.32+rand(id+72)*(solid ? .76 : 1.4);
        const x=center+(rand(id+3)-.5)*(solid ? 16 : 22);
        const splay=fan+(rand(id+6)-.5)*28;
        const mid=bend+7*(rand(id+4)-.5);
        const y0=solid ? -2 : -22+80*rand(id+94);
        const end=solid ? h+2 : h*(.55+.45*rand(id+95));
        const grey=Math.round(69+89*shine+94*rand(id+17));
        c.fillStyle='rgb('+grey+','+grey+','+grey+')';
        c.globalAlpha=solid ? .88 : (.43+.54*rand(id+31))*bell((x-lane*.5)/58);
        c.beginPath();
        c.moveTo(x-radius,y0);
        c.bezierCurveTo(x+mid-radius,.3*end,x+splay-mid-radius,.67*end,x+splay,end);
        c.bezierCurveTo(x+splay-mid+radius,.67*end,x+mid+radius,.3*end,x+radius,y0);
        c.fill();
      }
    }
    c.restore();
  }
  if(!solid){
    const fade=c.createLinearGradient(0,0,0,h);
    fade.addColorStop(0,'#ffffff00');
    fade.addColorStop(.12,'#fff');fade.addColorStop(.62,'#fff');
    fade.addColorStop(1,'#ffffff00');
    c.globalCompositeOperation='destination-in';
    c.fillStyle=fade;c.fillRect(0,0,w,h);
    tex.hasAlpha=true;
  }
  tex.anisotropicFilteringLevel=4;
  tex.update();
  return tex;
}

function longHair(root:TransformNode,sk:Skeleton) {
  const scene=root.getScene(), base=new Tailor(), veil=new Tailor();
  const smooth=(v:number)=>sat(v)**2*(3-2*sat(v));
  const ink=hex('#171c20'), silk=hex('#263236');
  // Locks are parameterised by their angle at the hairline. A lifted
  // crown, the locks beside the face and the ends get different curves.
  function lock(i:number,a:number,width:number,length:number,kind:'base'|'outer'|'bang'|'temple'|'loose'|'strand'|'root'){
    const rootLock=kind==='root';
    const solid=kind==='base'||rootLock,bang=kind==='bang'||rootLock,loose=kind==='loose',temple=kind==='temple';
    const strand=kind==='strand', left=a>-.18, forward=(left && a<1.61) || temple || strand;
    const layer=solid ? base : veil;
    const bias=rand(i+77)-.5, phase=rand(i+12)*turn;
    const stand=rootLock ? -.005 : solid ? -.001+.0013*rand(i+122) : .001+.006*rand(i+117)+(loose || strand ? .004 : 0);
    const wisps=loose || strand;
    const lane=solid ? i%hairLanes : wisps ? 5+i%3 : (i*3)%5;
    const crest=.002+.0035*Math.cos(4*a+.36)+.002*bias;
    const wave=(.004+.01*rand(i+224))*(solid ? .5 : 1);
    const tone=(solid ? ink : silk).scale((.64+.65*rand(i+8))*(strand?1.23:1));
    const part=a>-.18 && a<.9 ? 13 : a<=-.18 && a>-1.12 ? 14 : 2;
    const crown=17, rows=bang ? 27 : loose ? 47 : 56;
    const follow=.62+.36*rand(i+503);
    layer.strip(solid ? 6 : strand ? 1 : loose ? 2 : 4,rows,(u,v,j)=>{
      // Denser sampling at the jaw and shoulders prevents a kink between
      // the ellipsoidal cap and the hair hanging under gravity.
      const t=bang ? v*length : j/crown;
      const h=sat(t);
      const fraction=sat((j-crown)/(rows-crown));
      const fall=bang ? .204*Math.max(0,t-1) : length*fraction*(.59+.41*fraction);
      const arc=h*Math.PI*.5, r=Math.sin(arc);
      const crownArc=Math.sin(Math.PI*h);
      const lift=(stand+(solid ? .0011 : .0023)*Math.sin(Math.PI*u))*smooth(h/.52)+crest*crownArc;
      const y=1.703+(.13+lift+.004*bias*r)*Math.cos(arc)-fall;
      const sweep=(.005+.002*bias)*crownArc*Math.sin(a*1.6);
      const rootZ=.014*Math.cos(a+width*(u-.5))*(1-smooth(h/.74));
      const taper=1-.993*smooth(bang ? (v-.4)/.6 : (fraction-.36)/.64);
      const fan=a+width*(u-.5)*taper+.079*bias*Math.sin(h*3.8+fall*5)
        +(.069*Math.sin(a*3.3+.45)+.081*bias)*crownArc;
      const dx=Math.sin(fan),dz=Math.cos(fan);
      const lower=smooth((1.69-y)/.2);
      const tips=smooth((1.47-y)/.55);
      const curve=wave*Math.sin(8*fall+phase)*smooth((1.78-y)/.34);
      // The part starts slightly off-centre and arcs down each temple.
      let x=-.013+(.091+lift)*r*dx+.007*(1-r)+curve+sweep;
      let z=-.028+(.119+lift)*r*dz+rootZ;
      // Combed S-curves carry several neighbouring locks together.
      x+=.007*Math.sin(fall*9.8+dx*2.5+.2)*smooth(fall/.21);
      z+=.005*Math.sin(fall*13.4+dx*3.4)*smooth(fall/.18);
      const slide=smooth((1.728-y)/.275);
      if(forward){
        const side=left ? 1 : -1;
        x+=side*(.023*smooth((1.728-y)/.175)+.046*slide);
        x+=side*(.013*bias+.009*Math.sin(fall*6+phase))*lower;
        x+=.012*Math.sin(6*fall+phase)*tips;
        const end=.141+stand+.045*bias+.008*Math.cos(8*fall+phase);
        z+=(end-z)*slide;
      }else{
        x-=.044*lower*smooth(-dx*2);
        x+=.016*bias*tips;
        z+=(-.149-stand+.039*bias+.008*Math.sin(6*fall+phase)-z)*slide;
      }
      if(bang && !rootLock){
        x+=.023*v*v*bias+.004*Math.sin(6*v+phase)*v;
        z+=.003*v;
      }
      if(loose || temple){
        const bow=Math.sin(2.8*v+phase)*r;
        x+=.010*bow+.003*Math.sin(10*v+phase)*r;
        z+=.008*bow;
      }
      if(strand){
        x+=r*(.008*Math.sin(8*v+phase)+.002*Math.sin(17*v+phase));
        z+=r*(.007+.003*Math.cos(10*v+phase));
      }
      const exposure=(.77+.17*Math.sin(Math.PI*u)+.08*Math.sin(phase+u*5))
        *(.48+.52*smooth(h/.38))*(rootLock ? .58 : solid ? .82 : 1);
      const blend=smooth((1.632-y)/.21);
      const open=smooth((1.80-y)/.096)*smooth((y-1.53)/.15)
        *(1-.78*smooth((Math.abs(a)-.04)/.8))*(bang ? .52+.25*bias : 1);
      const tail=smooth((1.415-y)/.44)*follow;
      const skin:Skin=y<1.415 ? [2,12,blend,left?15:16,tail]
        : part!==2 ? [2,part,open,12,blend] : [2,12,blend];
      const opacity=strand ? .55+.34*sat(Math.abs(a)) : bang ? .87 : 1;
      return [x,y,z,tone.scale(exposure),skin,opacity];
    },{lane,noise:rand(i+752)});
  }
  // The dense shell ends above the wisps. The outside layers vary in
  // width, length and trajectory, avoiding parallel, blunt-cut outlines.
  for(let i=0;i<60;i++){
    const a=.122+(turn-.952)*i/59;
    lock(i,Math.atan2(Math.sin(a),Math.cos(a)),.136,.71+.2*rand(i+93),'base');
  }
  // Short roots bridge the gap above the moving parting, never the eyes.
  for(let i=0;i<12;i++){
    lock(470+i,-.81+.084*i,.155,.58+.09*rand(i+55),'root');
  }
  for(let i=0;i<87;i++){
    const a=.064+(turn-.814)*(i+.53*rand(i))/87;
    lock(i+70,Math.atan2(Math.sin(a),Math.cos(a)),.082+.131*rand(293+i),.82+.24*rand(i+5),'outer');
  }
  for(let i=0;i<37;i++){
    const a=-.79+.91*(i+rand(i+150))/37;
    const span=.85+.27*rand(i+314)-.12*bell((a+.375)/.158);
    lock(i+164,a,.031+.096*rand(i+66),span,'bang');
  }
  for(let i=0;i<33;i++){
    const a=i%2 ? .02+.23*rand(i+29) : -.7-.28*rand(i+64);
    lock(i+204,a,.022+.073*rand(i+514),.39+.61*rand(i+81),'temple');
  }
  for(let i=0;i<55;i++){
    const a=i<14 ? .09+.17*(rand(i)-.5) : i%2 ? 1.36+.47*rand(i+54) : -.73-.95*rand(i+44);
    lock(i+254,a,.017+.033*rand(i+218),.38+.66*rand(i+82),'loose');
  }
  for(let i=0;i<66;i++){
    const a=i<14 ? -.035+.24*rand(i+117) : i<29 ? -.58-.23*rand(i+118)
      : i%2 ? 1.31+.25*rand(i+78) : -.84-.39*rand(i+55);
    lock(330+i,a,.014+.016*rand(i+34),.18+.58*rand(i+211),'strand');
  }
  // Stagger the intermediate layer over the shoulders, below the
  // short locks that curl back towards the nape.
  for(let i=0;i<12;i++){
    const a=(i%2 ? 1 : -1)*(.75+.61*rand(i+170));
    lock(490+i,a,.112+.10*rand(i+632),.65+.29*rand(i+594),'temple');
  }
  // Long temple locks break up the dark outline beside the neck.
  for(let i=0;i<16;i++){
    const a=-.96-.42*(i+rand(i))/16;
    lock(440+i,a,.089+.078*rand(66+i),.51+.31*rand(i+4),'temple');
  }
  const [cap,outer]=hairMaterials(scene);
  const underlayer=base.finish(root,sk,cap);
  const fibres=veil.finish(root,sk,outer);
  fibres.hasVertexAlpha=true;
  return [underlayer,fibres];
}

function hairMaterials(scene: Scene) {
  const cap=vertexColorMaterial(scene,'shen.hair');
  cap.diffuseTexture=filamentMap(scene,true);
  cap.specularPower=34;
  cap.specularColor=hex('#131c20');
  cap.emissiveColor=hex('#192429');
  shadeHair(cap);
  const outer=vertexColorMaterial(scene,'shen.filaments');
  outer.diffuseTexture=filamentMap(scene,false);
  outer.useAlphaFromDiffuseTexture=true;
  outer.transparencyMode=StandardMaterial.MATERIAL_ALPHABLEND;
  outer.specularColor=hex('#263237');
  outer.specularPower=39;
  outer.emissiveColor=hex('#151b20');
  shadeHair(outer);
  return [cap,outer] as const;
}

function leather(scene:Scene,grip:TransformNode,title:string) {
  const tex=new DynamicTexture('oxblood',{width:384,height:512},scene,true);
  const c=tex.getContext() as CanvasRenderingContext2D;
  const dye=c.createRadialGradient(183,190,30,200,240,302);
  dye.addColorStop(0,'#ae4335');dye.addColorStop(.77,'#8b3024');dye.addColorStop(1,'#501d1a');
  c.fillStyle=dye;c.fillRect(0,0,384,512);
  c.strokeStyle='#db997477';c.lineWidth=2;
  c.strokeRect(24,16,343,480);
  c.strokeRect(30,22,331,468);
  const gutter=c.createLinearGradient(0,0,80,0);
  gutter.addColorStop(0,'#210b0bc2');gutter.addColorStop(.4,'#2c090a75');
  gutter.addColorStop(.57,'#faad8154');gutter.addColorStop(.69,'#2a0d0b90');
  gutter.addColorStop(1,'#2c090a00');
  c.fillStyle=gutter;c.fillRect(0,0,80,512);
  c.strokeStyle='#321712cc';c.lineWidth=2.5;c.strokeRect(257,33,66,207);
  c.strokeStyle='#dfb888b5';c.lineWidth=1.6;c.strokeRect(258,34,66,207);
  c.fillStyle='#efcf9a';c.textAlign='center';c.font='bold 37px SimSun,serif';
  c.shadowColor='#2e0c0b';c.shadowOffsetY=2;c.shadowBlur=2;
  for(const [i,ch] of Array.from(title).entries()) c.fillText(ch,291,82+44*i);
  c.shadowColor='transparent';c.shadowBlur=0;
  for(let j=0;j<70;j++){
    const x=rand(7*j+31)*384,y=rand(j+112)*512;
    c.beginPath();c.moveTo(x,y);
    c.quadraticCurveTo(x+6,y-7,x+15*rand(j+1),y-20*rand(j+29));
    c.strokeStyle=j%2?'#eac99160':'#511f1770';c.lineWidth=.48+rand(j);c.stroke();
  }
  for(let i=0;i<18000;i++){
    c.fillStyle=i%2?'#391a1935':'#ffe6ad20';
    c.fillRect(rand(i)*384,rand(i+110)*512,1+2*rand(i+8),1.5);
  }
  for(let i=0;i<250;i++){
    c.fillStyle='#d1ae774f';
    c.fillRect(i%2?rand(i)*9:376+rand(i)*5,rand(i+7)*512,2,2+rand(i+11)*12);
    c.fillRect(rand(i+18)*384,i%2?rand(i)*6:506+rand(i)*5,2+rand(i+11)*11,1+rand(i+9)*2);
  }
  // Occlusion from the hands along the lower edges.
  for(const x of [0,384]){
    const shade=c.createRadialGradient(x,388,5,x,388,130);
    shade.addColorStop(0,'#190808cb');shade.addColorStop(1,'#18040700');
    c.fillStyle=shade;c.fillRect(0,0,384,512);
  }
  tex.update();
  const mat=new StandardMaterial('register.leather',scene);
  mat.emissiveColor=hex('#6e3532');
  mat.specularColor=hex('#281e18');
  mat.specularPower=22;
  mat.diffuseTexture=tex;
  const print=MeshBuilder.CreatePlane('shen.inscription',{width:.208,height:.278},scene);
  print.parent=grip;
  print.rotation.y=Math.PI;
  print.position.z=.0176;
  print.isPickable=false;
  print.material=mat;
}

// The wrist and thumb saddle sit outside the spine. The fingers rest
// against the front cover, and the thumbs bend around to the page block.
export function registerHand(scene:Scene, grip:TransformNode, s: -1 | 1) {
  const palms=new Tailor();
  const skin=hex('#aca79b'), nail=hex('#91857e');
  const profile=fitRings([
    [.043,.016,.014,.004,.147],[.035,.019,.015,.01,.144],
    [.016,.02,.016,.02,.133],[.002,.022,.016,.028,.12],
    [-.02,.028,.014,.033,.107],[-.041,.031,.012,.035,.101],
    [-.057,.031,.01,.034,.099],[-.066,.029,.009,.033,.098],
    [-.072,.02,.002,.032,.097],
  ],3);
  const thumb=fitRings([
    [.009,.011,.012,.024,.135],[-.001,.013,.013,.01,.138],
    [-.012,.012,.011,-.009,.134],[-.022,.011,.01,-.022,.123],
    [-.033,.011,.009,-.029,.106],[-.044,.009,.008,-.027,.093],
    [-.05,.0005,.0005,-.026,.09],
  ],3);
  {
    const offset=s>0 ? -.004 : .003;
    palms.strip(36,profile.length-1,(u,v,j)=>{
      const [y,rx,rz,z,x]=profile[j],a=u*turn,front=Math.max(0,Math.cos(a));
      const tendons=front*bell((v-.69)/.29)*Math.cos(12*a+1.8*v*s);
      const shade=.77+.17*front-.37*bell(v/.28)+.047*tendons-.18*bell((v-.93)/.12);
      return [s*x!+rx*Math.sin(a),y+offset*v,z+rz*Math.cos(a)+.0015*tendons,
        skin.scale(shade),[0,0,0]];
    });
    for(let j=0;j<4;j++){
      const x=s*(.076+j*.015), y=-.055-.004*Math.sin(j)+offset;
      const d=[.071,.081,.075,.061][j];
      const spread=.02-.003*j+.004*s;
      palms.strip(20,22,(u,t)=>{
        const a=u*turn,normal=Math.cos(a);
        const joints=bell((t-.43)/.065)+.72*bell((t-.73)/.045);
        const r=(.00835-.0023*t+.0006*joints)*Math.sqrt(1-t**12);
        const tip=t>.76 && t<.975 && normal>.58+12*(t-.87)**2;
        const curve=.034-.009*t+.0019*Math.sin(5*t);
        const tint=tip?nail:skin;
        const occlusion=.79+.16*normal-.14*t-.1*joints-.08*bell(t/.16);
        return [x-s*spread*(t+.07*Math.sin(t*4))+r*Math.sin(a),y-d*t,
          curve+r*normal+(tip ? .00055 : 0),tint.scale(occlusion),[0,0,0]];
      });
    }
    palms.strip(16,thumb.length-1,(u,_v,j)=>{
      const [y,rx,rz,z,x]=thumb[j],a=u*turn;
      return [s*x!+rx*Math.sin(a),y,z+rz*Math.cos(a),skin.scale(.67+.06*Math.sin(a)),[0,0,0]];
    });
  }
  const mat=vertexColorMaterial(scene,'shen.hands');
  mat.emissiveColor=hex('#393c3e');
  mat.specularColor=hex('#151617');
  mat.specularPower=40;
  const hand=palms.finish(grip,null,mat);
  if (s < 0) {
    hand.name='shen.windowHand';
    registerRing(scene,grip);
  }
}

function registerRing(scene:Scene, grip:TransformNode, gameModel=false) {
  const ring = MeshBuilder.CreateTorus('shen.ring', { diameter:.017, thickness:.003, tessellation:16 }, scene);
  ring.parent=grip;
  if(gameModel)ring.position.set(-.063,-.075,.04);
  else ring.position.set(-.101,-.069,.034);
  ring.rotation.z=.18;
  const metal=vertexColorMaterial(scene,'shen.ring');
  metal.diffuseColor=hex('#b89157');
  ring.material=metal;
  ring.isPickable=false;
}

export function makeRegister(scene:Scene, grip:TransformNode, title:string) {
  const k=new Kit(scene,'binding');
  const hide=hex('#802e27'), spine=hex('#501f1a'), paper=hex('#baae91'), brass=hex('#b29969');
  k.box(paper,[.197,.269,.024],[0,0,0]);
  for(let i=0;i<8;i++){
    const layer=i%2 ? hex('#76664d') : hex('#dccfb6');
    const depth=-.011+i*.003;
    k.box(layer,[.197,.00045,.00065],[0,.13456,depth]);
    k.box(layer,[.0005,.269,.00054],[-.0986,0,depth]);
  }
  for(const s of [-1,1]){
    k.box(hide,[.208,.278,.005],[0,0,s*.014]);
    k.box(spine,[.19,.0015,.001],[0,s*.13,.017]);
    k.box(spine,[.0015,.258,.001],[s*.095,0,.017]);
  }
  k.cyl(spine,.035,.035,.278,[.099,0,0],undefined,undefined,24);
  for(const s of [-1,1]) k.cyl(hide,.036,.036,.011,[.099,s*.132,0],undefined,undefined,24);
  for(let j=0;j<4;j++){
    const y=.109-j*.072;
    for(const s of [-1,1]){
      k.box(brass,[.03,.003,.002],[.095,y,s*.0185]);
      k.torus(brass,.008,.0019,[.081,y,s*.019],[Math.PI/2,0,0]);
    }
    k.torus(brass,.037,.003,[.099,y,0],undefined,undefined,20);
  }
  for(let j=0;j<22;j++) {
    k.box(hex('#cb6950'),[.001+.008*rand(j),.001,.001],[(rand(j+41)-.5)*.19,(j%2?1:-1)*.137,.017]);
  }
  const mat=vertexColorMaterial(scene,'ledger.leather');
  mat.emissiveColor=hex('#513d37');
  mat.specularColor=hex('#39221b');
  const cover=k.merge('shen.register',mat);
  cover.parent=grip;
  cover.isPickable=false;
  leather(scene,grip,title);
}

export function legacyClasps(scene: Scene) {
  const k=new Kit(scene,'binding');
  // Double braided loops and a raised knot follow the garment closure.
  // These fasteners are in upper-spine space, unlike the skinned body.
  const thread=hex('#3e413d'),rim=hex('#66685c');
  for(const y of [1.552,1.514,1.466,1.425]){
    const x=overlap(y), center=y-1, z=frontDepth(x,y)+.019;
    const slope=(frontDepth(x-.01,y)-frontDepth(x+.01,y))/.02;
    const yaw=Math.atan(slope);
    for(const s of [-1,1]){
      const dx=s*.014*Math.cos(yaw);
      const ring=k.torus(thread,.016,.0029,[x+dx,center,z-s*.014*Math.sin(yaw)],
        [Math.PI/2,yaw,0],undefined,16);
      ring.scaling.set(1.24,1,.48);
      k.limb(rim,.0012,[x+dx*.4,center,z-s*.006*Math.sin(yaw)],
        [x+dx*1.53,center,z-s*.021*Math.sin(yaw)]);
    }
    k.ball(thread,[.011,.01,.008],[x,center,z+.003],undefined,undefined,10);
    k.torus(rim,.009,.0015,[x,center,z+.004],[0,0,.7]);
  }
  const clasps=k.merge('shen.knots',vertexColorMaterial(scene,'shen.clasps'));
  clasps.isPickable=false;
  return clasps;
}

// GLB 在游戏骨架的静止空间中导出。关节序号由导出器分配，不能直接用作巡考骨骼下标。
export async function loadShen(root:TransformNode, skeleton:Skeleton, grip:TransformNode, wrist:TransformNode) {
  const scene=root.getScene();
  const model=await ImportMeshAsync(import.meta.env.BASE_URL+'shen-game.glb',scene).catch(error=>{
    console.warn('Shen GLB unavailable',error);
    return null;
  });
  if(!model)return null;
  const part=(name:string)=>{
    const mesh=model.meshes.find(m=>m.name==='shen.'+name && m.getTotalVertices()) as Mesh | undefined;
    if(!mesh)throw new Error('Missing Shen mesh: '+name);
    return mesh;
  };
  const [dress,trim,neck,hair,veil,head,left,right]=
    ['dress','trim','neck','hair','filaments','portrait','windowHand','hands'].map(part);
  const remap:number[]=[];
  for(const joint of dress.skeleton!.bones){
    if(joint.getIndex()<0)continue;
    const target=skeleton.bones.findIndex(b=>b.name===joint.name);
    if(target<0)throw new Error('Unknown Shen joint: '+joint.name);
    remap[joint.getIndex()]=target;
  }
  const [cap,outer]=hairMaterials(scene);
  const silk=dressMaterial(scene);
  silk.diffuseColor=hex('#33383c');
  const fabric=silk.diffuseTexture as DynamicTexture;
  fabric.uScale=.21;
  fabric.vScale=.15;
  silk.specularColor=hex('#101716');
  const cord=vertexColorMaterial(scene,'shen.cord');
  cord.diffuseColor=hex('#383c3d');
  const skin=vertexColorMaterial(scene,'shen.hands');
  skin.diffuseColor=hex('#8e827c');
  skin.emissiveColor=hex('#202323');
  const collar=vertexColorMaterial(scene,'shen.neck');
  collar.diffuseColor=hex('#4d4641');
  const imported=dress.material;
  for(const mesh of [dress,trim,neck,hair,veil,head,left,right]){
    mesh.parent=root;
    mesh.isPickable=false;
    mesh.receiveShadows=true;
    mesh.rotationQuaternion=null;
    mesh.skeleton=null;
    const uv=mesh.getVerticesData(VertexBuffer.UVKind)!;
    for(let i=1;i<uv.length;i+=2)uv[i]=1-uv[i];
    mesh.setVerticesData(VertexBuffer.UVKind,uv);
    if(mesh===left || mesh===right || mesh===head){
      // 手和脸由已有的腕骨、头骨节点驱动，包围盒也随节点移动，供视线检测使用。
      const joint=mesh===head?'head':mesh===left?'windowHand':'grip';
      const origin=skeleton.bones.find(b=>b.name===joint)!.getAbsoluteInverseBindMatrix();
      mesh.bakeTransformIntoVertices(origin);
      if(mesh===head){
        // 面部已回到头骨局部空间，微笑形态键也要应用相同的静止位移。
        const smile=head.morphTargetManager!.getTargetByName('Smile')!;
        const points=smile.getPositions()!;
        for(let i=0;i<points.length;i+=3){
          points[i]+=origin.m[12];points[i+1]+=origin.m[13];points[i+2]+=origin.m[14];
        }
      }else{
        mesh.parent=mesh===left?wrist:grip;
        mesh.material=skin;
      }
      continue;
    }
    const joints=mesh.getVerticesData(VertexBuffer.MatricesIndicesKind)!;
    for(let i=0;i<joints.length;i++)joints[i]=remap[joints[i]];
    mesh.setVerticesData(VertexBuffer.MatricesIndicesKind,joints,false,4);
    mesh.skeleton=skeleton;
    const mat=mesh===dress?silk:mesh===trim?cord:mesh===neck?collar:mesh===hair?cap:outer;
    mesh.material=mat;
    mat.backFaceCulling=false;
    mat.twoSidedLighting=mesh===hair || mesh===veil;
    if(mesh===hair || mesh===veil){
      // 发片的顶点色保存从发根指向发梢的切线，贴图分栏决定每束高光偏移。
      const flow=mesh.getVerticesData(VertexBuffer.ColorKind)!;
      for(let i=0;i<flow.length;i+=4){
        const x=flow[i]*2-1,y=flow[i+1]*2-1,z=flow[i+2]*2-1;
        const length=Math.hypot(x,y,z);
        flow[i]=x/length;flow[i+1]=y/length;flow[i+2]=z/length;
        flow[i+3]=Math.floor(uv[i/2]*8)/7;
      }
      mesh.setVerticesData('hairFlow',flow,false,4);
      mesh.useVertexColors=false;
      mat.diffuseColor=mesh===hair?hex('#15191d'):hex('#202b2f');
    }
  }
  model.meshes[0].dispose();
  for(const rig of model.skeletons)rig.dispose();
  if(imported && !scene.meshes.some(mesh=>mesh.material===imported))imported.dispose();
  registerRing(scene,wrist,true);
  return {head,textiles:[dress,trim,hair,veil]};
}
