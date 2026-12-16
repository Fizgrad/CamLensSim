import * as T from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

// One texel per 4x4 block. Check unfiltered radiance at doubling intervals,
// so the new paths have the same weight as all preceding paths combined.
// Only stable, low-contrast blocks can retire. No CPU readback or mip chain.
export class TraceConvergence {
  private readonly maps = [0,1].map(() => new T.WebGLRenderTarget(1,1,{
    depthBuffer: false, type: T.HalfFloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter,
  }));
  private readonly check = new T.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: { image: { value: null }, previous: { value: null }, initial: { value: true } },
    vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: /* glsl */ `
      uniform sampler2D image, previous;
      uniform bool initial;
      void main() {
        ivec2 block = ivec2(gl_FragCoord.xy);
        vec4 old = initial ? vec4(0.) : texelFetch(previous,block,0);
        if (old.a >= 2.) { gl_FragColor = old; return; }
        ivec2 last = textureSize(image,0)-1;
        vec3 low=vec3(1.), high=vec3(0.), mean=vec3(0.);
        for(int j=0;j<16;j++) {
          ivec2 p=min(block*4+ivec2(j%4,j/4),last);
          vec3 c=max(texelFetch(image,p,0).rgb,vec3(0.));
          c=c/(1.+c);
          low=min(low,c);
          high=max(high,c);
          mean+=c/16.;
        }
        float light = dot(mean,vec3(.2126,.7152,.0722));
        bool flatBlock = all(lessThan(high-low,vec3(.015)));
        bool stable = all(lessThan(abs(old.rgb-mean),vec3(.002)));
        bool eligible = !initial && flatBlock && stable && light>.04 && light<.93;
        gl_FragColor=vec4(mean,eligible ? old.a+1. : 0.);
      }
    `,
  });
  private readonly quad = new FullScreenQuad(this.check);
  private readonly mask = { value: null as T.Texture | null };
  private readonly active = { value: false };
  private next = 8;
  private index = 0;

  constructor(material: T.ShaderMaterial) {
    material.uniforms.traceMask = this.mask;
    material.uniforms.useTraceMask = this.active;
    material.fragmentShader = material.fragmentShader.replace('void main() {', `
      uniform sampler2D traceMask;
      uniform bool useTraceMask;
      void main() {
        if (useTraceMask && texelFetch(traceMask,ivec2(gl_FragCoord.xy)/4,0).a >= 2.) discard;
    `);
  }

  get enabled() { return this.active.value; }

  reset() {
    this.next = 8;
    this.active.value = false;
  }

  update(renderer: T.WebGLRenderer, target: T.WebGLRenderTarget, samples: number) {
    if (samples !== this.next) return;
    const output = this.maps[this.index];
    this.index ^= 1;
    output.setSize(Math.ceil(target.width/4), Math.ceil(target.height/4));
    const u = this.check.uniforms;
    u.image.value = target.texture;
    u.previous.value = samples === 8 ? target.texture : this.maps[this.index].texture;
    u.initial.value = samples === 8;
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(output);
    try { this.quad.render(renderer); } finally { renderer.setRenderTarget(previous); }
    this.mask.value = output.texture;
    this.active.value = samples >= 32;
    this.next *= 2;
  }

  dispose() {
    this.maps.forEach(map => map.dispose());
    this.quad.dispose();
    this.check.dispose();
  }
}
