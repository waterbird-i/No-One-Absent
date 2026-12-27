import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase.js';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer.js';
import type { StandardMaterial } from '../babylon';
import { MOON_DROP, MOON_SKEW } from './curtains';

// Keep Babylon's lighting, shadows, skinning, alpha and fog. These passes
// modify only the response of the teacher's materials, before fog is applied.
class FibreLight extends MaterialPluginBase {
  constructor(material:StandardMaterial) {
    super(material,'ShenFibre',210,{},true,true);
  }

  override getAttributes(attributes:string[]) { attributes.push('hairFlow'); }

  override getCustomCode(stage:string):Record<string,string> {
    if(stage==='vertex') return {
      CUSTOM_VERTEX_DEFINITIONS:`
        attribute vec4 hairFlow;
        varying vec4 vShenFlow;`,
      // finalWorld includes the weighted bone transforms.
      CUSTOM_VERTEX_UPDATE_WORLDPOS:`
        vShenFlow=vec4(mat3(finalWorld)*hairFlow.xyz,hairFlow.w);`,
    };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS:`
        varying vec4 vShenFlow;
        // Shift the tangent along the normal for each of the two lobes.
        float shenLobe(vec3 T, vec3 H, vec3 N, float offset, float sharpness) {
          float d=dot(normalize(T+N*offset),H);
          return exp2(-sharpness*d*d);
        }`,
      CUSTOM_FRAGMENT_BEFORE_FOG:`
        {
        vec3 T=normalize(vShenFlow.xyz);
        vec3 L=normalize(vec3(1.0,${MOON_DROP},-${MOON_SKEW}));
        vec3 H=normalize(L+viewDirectionW);
        // Texture luminance varies across the fine fibres within a lock.
        float fibre=clamp(baseColor.g*8.0,0.0,1.0);
        float variation=(vShenFlow.w-0.5)*0.13+(fibre-0.53)*0.17;
        float reflection=shenLobe(T,H,normalW,variation+0.094,86.0);
        float scatter=shenLobe(T,H,normalW,variation-0.135,25.0);
        float grazing=1.0-max(0.0,dot(normalW,viewDirectionW));
        float incident=clamp(0.18+0.82*dot(normalW,L),0.0,1.0);
        float light=clamp(diffuseBase.g*1.22,0.0,1.0);
        vec3 glint=vec3(0.082,0.128,0.142)*reflection
                  +vec3(0.058,0.066,0.075)*scatter*(0.6+0.55*fibre);
        // A much softer overhead reflection keeps the crown legible
        // when the window is behind the teacher.
        vec3 fillH=normalize(viewDirectionW+vec3(-0.26,0.96,0.06));
        float fill=shenLobe(T,fillH,normalW,variation-0.07,38.0);
        float edge=grazing*grazing*incident*(1.0-abs(dot(T,L)));
        color.rgb=color.rgb*vec3(0.84,0.83,0.86)
             +vec3(0.053,0.068,0.073)*fill*fibre*sqrt(light)
             +light*(0.18+0.96*fibre)*(glint*(0.38+0.62*incident)
             +edge*vec3(0.063,0.108,0.115));
        }`,
    };
  }
}

export function shadeHair(material:StandardMaterial) {
  if(material.getScene().getEngine().isWebGPU)return;
  material.specularColor.set(0,0,0);
  material.useSpecularOverAlpha=false;
  new FibreLight(material);
}

// The fringe moves away from the eye during the rush. Shade a soft band
// in head space so its penumbra opens with the same motion as the locks.
class PortraitLight extends MaterialPluginBase {
  part=0;

  constructor(material:StandardMaterial) {
    super(material,'ShenPortrait',210,{},true,true);
  }

  override getUniforms() {
    return {
      ubo:[{name:'shenPart',size:1,type:'float'}],
      fragment:'uniform float shenPart;',
    };
  }

  override bindForSubMesh(buffer:UniformBuffer) {
    buffer.updateFloat('shenPart',this.part);
  }

  override getCustomCode(stage:string):Record<string,string> {
    if(stage==='vertex')return {
      CUSTOM_VERTEX_DEFINITIONS:'varying vec3 vShenPoint;',
      CUSTOM_VERTEX_UPDATE_WORLDPOS:'vShenPoint=positionUpdated*1000.0;',
    };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS:`
        varying vec3 vShenPoint;
        float shenOval(vec2 delta,vec2 radii) {
          vec2 p=delta/radii;
          return exp2(-1.44*dot(p,p));
        }`,
      CUSTOM_FRAGMENT_BEFORE_FOG:`
        vec2 p=vec2(abs(vShenPoint.x),vShenPoint.y);
        float brow=shenOval(p-vec2(30.0,187.0),vec2(23.0,8.0));
        float cheek=shenOval(p-vec2(42.0,147.0),vec2(22.0,15.0));
        float mouth=shenOval(p-vec2(0.0,123.0),vec2(18.0,6.2));
        float eye=shenOval(p-vec2(30.0,172.0),vec2(15.0,5.7));
        float value=clamp(dot(diffuseBase,vec3(0.23,0.58,0.19)),0.0,1.0);
        float turn=1.0-clamp(dot(normalW,viewDirectionW),0.0,1.0);
        // Warm the transition into shadow, retaining the cold window light.
        float warmth=4.0*value*(1.0-value)*(0.64+0.36*turn);
        vec3 tint=mix(vec3(1.06,0.973,0.994),vec3(0.985,1.01,1.025),
                      smoothstep(0.17,0.82,value));
        tint+=vec3(0.07,0.008,-0.009)*warmth*(1.0-eye);
        tint+=vec3(0.068,-0.024,-0.018)*cheek+vec3(0.15,-0.064,-0.012)*mouth;
        tint*=1.0-0.075*brow;
        float seam=vShenPoint.x-0.13*(p.y-171.0)+2.1*sin(p.y*0.082)-49.0*shenPart;
        float penumbra=smoothstep(-21.0,36.0,seam)*smoothstep(92.0,170.0,p.y);
        float side=smoothstep(41.0,79.0,p.x)*smoothstep(112.0,190.0,p.y);
        float shade=(1.0-0.52*penumbra)*(1.0-0.36*side);
        // Compress the cyan key light on small planes, especially the
        // nose. A soft knee preserves detail in the darker half of the face.
        vec3 peak=max(color.rgb-vec3(0.285),vec3(0.0));
        color.rgb=(color.rgb-0.4*peak)*tint*shade;
        // A local, wet lower lip and a cool corneal highlight.
        vec3 key=normalize(vec3(1.0,${MOON_DROP},-${MOON_SKEW})+viewDirectionW);
        float cosine=max(0.0,dot(key,normalW));
        float wet=pow(cosine,35.0)*(0.035*mouth+0.044*eye);
        color.rgb+=vec3(0.83,0.94,1.0)*wet*shade*value;`,
    };
  }
}

export function shadeFace(material:StandardMaterial) {
  if(material.getScene().getEngine().isWebGPU)return null;
  return new PortraitLight(material);
}
