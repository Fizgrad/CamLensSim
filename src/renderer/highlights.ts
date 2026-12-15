import * as T from 'three';
import { pupilGLSL } from './pupil';

// Gather filters miss tiny, very bright emitters. Split off just their excess
// linear radiance and distribute each source texel over its own projected iris.
// Alpha of the half-color target carries the removed / retained ratio.
export function highlightPass() {
  const geometry = new T.InstancedBufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0],3));
  geometry.setIndex([0,1,2,0,2,3]);
  const material = new T.ShaderMaterial({
    depthTest:false, depthWrite:false, toneMapped:false, transparent:true,
    blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneFactor,
    blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,
    uniforms:{
      tHalfColor:{value:null},tCoc:{value:null},maxRadius:{value:0},blades:{value:0},
      annular:{value:0},layer:{value:1},
    },
    vertexShader: /* glsl */ `
      uniform sampler2D tHalfColor,tCoc;
      uniform float maxRadius,blades,annular,layer;
      varying vec2 disk;
      flat out vec2 offset;
      flat out vec3 energy;
      flat out vec2 info;
      ${pupilGLSL}
      void main() {
        ivec2 size = textureSize(tHalfColor,0);
        ivec2 index = ivec2(gl_InstanceID % size.x,gl_InstanceID / size.x);
        vec4 color = texelFetch(tHalfColor,index,0);
        gl_Position = vec4(2.0,2.0,0.0,1.0);
        if (color.a <= 0.0) return;
        vec2 source = texelFetch(tCoc,index,0).rg;
        if (source.x*layer <= 0.0) return;
        float radius = min(abs(source.x),maxRadius)*.5;
        vec2 uv = (vec2(index)+.5)/vec2(size);
        offset = annular>.5 ? vec2(0.0) : pupilOffset(uv);
        float area = 1.0;
        if (annular>.5) area = 1.0-.34*.34;
        else if (blades>=3.0) {
          float a = 6.28318530718/blades;
          area = mix(sin(a)/a,1.0,smoothstep(.30,1.0,pupilOpening));
        }
        energy = color.rgb*color.a/(3.14159265*radius*radius*area*pupilArea(offset));
        info = vec2(radius,source.y);
        disk = position.xy*(radius+1.0);
        gl_Position = vec4(2.0*(uv+disk/vec2(size))-1.0,0.0,1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tCoc;
      uniform float blades,annular,layer;
      varying vec2 disk;
      flat in vec2 offset;
      flat in vec3 energy;
      flat in vec2 info;
      ${pupilGLSL}
      void main() {
        float r = length(disk);
        vec2 direction = r>.0001 ? disk/r : vec2(1.0,0.0);
        float edge = info.x*pupilRadius(direction,offset)*irisRadius(direction,blades);
        float feather = .65 + .014*info.x;
        float support = 1.0-smoothstep(edge-feather,edge+feather,r);
        if (annular>.5) support *= smoothstep(.34*info.x-feather,.34*info.x+feather,r);
        if (support<=0.0) discard;
        vec2 dest = texelFetch(tCoc,ivec2(gl_FragCoord.xy),0).rg;
        // Keep an in-focus silhouette in front of a distant light. A near
        // light contributes premultiplied RGB without adding opacity twice.
        if (dest.y < info.y*.99 && (layer<0.0 || dest.x < 1.2)) discard;
        gl_FragColor = vec4(energy*support,0.0);
      }
    `,
  });
  const mesh = new T.Mesh(geometry,material);
  mesh.frustumCulled = false;
  const scene = new T.Scene();
  scene.add(mesh);
  return {material, geometry, scene};
}
