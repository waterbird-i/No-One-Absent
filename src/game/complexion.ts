import { DynamicTexture, type Scene } from '../babylon';

// Both states use identical landmarks. Paint the branching capillaries once
// in the sclera of the scare map, excluded from the iris and lashes.
function vessels(g:CanvasRenderingContext2D,side:number) {
  g.save();
  g.translate(627,0);
  g.scale(side,1);
  const eye=new Path2D();
  eye.moveTo(132,493);
  eye.bezierCurveTo(175,424,250,387,377,452);
  eye.bezierCurveTo(308,522,194,489,132,493);
  eye.closePath();
  g.clip(eye);
  g.beginPath();g.rect(131,421,247,79);
  g.moveTo(310,445);g.arc(257,445,53,0,2*Math.PI);g.clip('evenodd');
  const flush=g.createLinearGradient(138,0,370,0);
  flush.addColorStop(0,'#8c0a08c9');flush.addColorStop(.34,'#b0231824');
  flush.addColorStop(.67,'#b0231826');flush.addColorStop(1,'#78100ac6');
  g.fillStyle=flush;g.fillRect(132,420,246,86);
  g.lineCap='round';
  const seed=side*7;
  for(const edge of [-1,1]){
    for(let i=0;i<10;i++){
      const x=edge<0 ? 141 : 374;
      const y=(edge<0 ? 489 : 455)+(i-5)*6.6;
      const bend=6*Math.sin(seed+3.6*i+edge);
      let px=x,py=y;
      const length=37+34*(.5+.5*Math.sin(i*11+edge));
      for(let j=1;j<=6;j++){
        const t=j/6;
        const nx=x-edge*length*t;
        const ny=y+(459-y)*t*.38+bend*Math.sin(t*4)+2*Math.sin(5*i+j*9);
        g.lineWidth=(1.9+(i%3)*.69)*(1-.81*t);
        g.strokeStyle=i%3?'#8c1110be':'#ab1f1bd0';
        g.beginPath();g.moveTo(px,py);g.quadraticCurveTo((px+nx)*.5,py+bend*.32,nx,ny);g.stroke();
        if(j===3 || j===5){
          g.lineWidth=1.3;
          g.beginPath();g.moveTo(px,py);
          g.lineTo(px-edge*6,py-bend);
          g.lineTo(px-edge*15,py-1.6*bend);g.stroke();
        }
        px=nx;py=ny;
      }
    }
  }
  g.restore();
  g.save();g.translate(627,0);g.scale(side,1);
  const duct=g.createRadialGradient(143,489,2,143,489,22);
  duct.addColorStop(0,'#790c08eb');duct.addColorStop(1,'#7a100700');
  g.fillStyle=duct;g.fillRect(118,463,51,51);
  g.restore();
}

export function complexion(scene:Scene) {
  // Decode one painted base for both states. Keep the softness in
  // texture space so it cannot blur the surrounding scene or the UI.
  const image=new Image();
  const calm=new DynamicTexture('shen.calm',1254,scene,true);
  const bloodshot=new DynamicTexture('shen.bloodshot',1254,scene,true);
  image.src=import.meta.env.BASE_URL+'shen-ivory.png';
  const ready=image.decode().then(()=>{
    for(const map of [calm,bloodshot]){
      const g=map.getContext() as CanvasRenderingContext2D;
      const {width,height}=map.getSize();
      g.save();
      g.scale(width/1254,height/1254);
      g.filter=map===calm ? 'blur(1.7px)' : 'blur(1.1px)';
      g.drawImage(image,0,0,1254,1254);
      g.filter='none';
      if(map===bloodshot){
        vessels(g,-1);
        vessels(g,1);
      }
      g.restore();
      map.update();
    }
  });
  return {calm,bloodshot,ready};
}
