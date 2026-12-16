import type { RenderQuality } from '../domain/types';
import { RENDER_QUALITY } from '../data/renderQuality';
import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';

/** Planar scene reflection, gently distorted by static capillary ripples. */
export function createLake(print = false) {
  const shader = {
    name: 'AlpineLakeReflection',
    uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
    vertexShader: /* glsl */`
      uniform mat4 textureMatrix;
      varying vec4 vReflectionUv;
      varying vec3 vWorldPosition;
      void main() {
        vReflectionUv = textureMatrix * vec4(position, 1.0);
        vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse;
      uniform vec2 cropScale;
      uniform samplerCube sky;
      uniform vec3 color;
      varying vec4 vReflectionUv;
      varying vec3 vWorldPosition;
      void main() {
        vec4 uv = vReflectionUv;
        float wave1 = sin(vWorldPosition.x * 6.7 + vWorldPosition.z * 2.3)
          * sin(vWorldPosition.z * 12.1 + vWorldPosition.x * 0.9);
        float wave2 = sin(vWorldPosition.z * 18.4 - vWorldPosition.x * 5.1) * 0.5;
        float wave = wave1 + wave2;
        uv.xy += vec2(wave * 0.00072, sin(vWorldPosition.z * 8.0 + vWorldPosition.x * 2.5) * 0.00065 + wave * 0.0018) * uv.w / cropScale;
        vec3 view = normalize(vWorldPosition-cameraPosition);
        vec3 n = normalize(vec3(.012*wave,1.,.008*wave2));
        vec3 ray = reflect(view,n);
        // Skybox faces use Three's cube-map handedness.
        vec3 skyColor = textureCube(sky,vec3(-ray.x,ray.yz)).rgb;
        vec2 p = uv.xy / uv.w;
        float edge = max(abs(p.x-.5),abs(p.y-.5));
        float fade = smoothstep(.46,.5,edge) * step(.999,min(cropScale.x,cropScale.y));
        vec3 reflection = mix(texture2DProj(tDiffuse,uv).rgb,skyColor,fade);
        float grazing = 1.0 - clamp(normalize(cameraPosition - vWorldPosition).y, 0.0, 1.0);
        float fresnel = 0.18 + 0.51 * pow(grazing, 4.0);
        vec3 water = vec3(0.065, 0.158, 0.225);
        vec3 result = mix(water, reflection * mix(vec3(1.0), color, 0.12), fresnel);
        gl_FragColor = vec4(result, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  };
  const lake = new Reflector(new THREE.CircleGeometry(1, 160), {
    color: '#a9c5ca', textureWidth: 1024, textureHeight: 512, clipBias: 0.002, multisample: 0, shader,
  });
  const scale = new THREE.Vector2(1,1);
  const uniforms = (lake.material as THREE.ShaderMaterial).uniforms;
  uniforms.cropScale = {value:scale};
  uniforms.sky = { value: null };
  let reuse = 0;
  const reflect = lake.onBeforeRender;
  lake.onBeforeRender = function (...args) {
    const background = args[1].background;
    uniforms.sky.value = background instanceof THREE.CubeTexture ? background : null;
    // Project the previous mirror image in world space between refreshes.
    // The sky fills newly exposed margins during a pan. Never reuse a tile.
    if (args[2].userData.moving && reuse > 0) {
      reuse--;
      return;
    }
    reuse = 4;
    const crop = args[2].userData.printScale;
    if (crop) scale.fromArray(crop);
    reflect.apply(this,args);
  };
  lake.name = 'alpine-lake-reflection';
  lake.rotation.x = -Math.PI / 2;
  lake.position.set(3, -0.8, -46);
  lake.scale.set(34, 38, 1);
  const target = lake.getRenderTarget();
  return { lake, target,
    setQuality(quality: RenderQuality) {
      const scale = RENDER_QUALITY[quality].resolutionScale * (print ? 2 : 1);
      const width = Math.round(1024 * scale), height = Math.round(512 * scale);
      if (target.width !== width || target.height !== height) {
        reuse = 0;
        target.setSize(width, height);
      }
    },
  };
}
