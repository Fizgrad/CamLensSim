import { expect, test } from './fixtures';

test('packed traversal returns the same face, distance and barycentric coordinates as the library', async ({ page }) => {
  await page.route('**/node-test', route => route.fulfill({ contentType:'text/html', body:'<!doctype html>' }));
  await page.goto('/node-test');
  const result = await page.evaluate(async () => {
    const three = '/node_modules/.vite/deps/three.js';
    const lib = '/node_modules/.vite/deps/three-mesh-bvh.js';
    const adapter = '/src/renderer/traceNodes.ts';
    const T = await import(three);
    const { BVHShaderGLSL, MeshBVH, MeshBVHUniformStruct } = await import(lib);
    const { prepareTraceNodes } = await import(adapter);
    const renderer = new T.WebGLRenderer();
    const target = new T.WebGLRenderTarget(96, 96);
    const geom = new T.TorusKnotGeometry(.62,.21,128,12);
    const tree = new MeshBVHUniformStruct();
    tree.updateFrom(new MeshBVH(geom,{indirect:true,maxLeafSize:6}));
    const scene = new T.Scene(), camera = new T.Camera();
    const material = new T.ShaderMaterial({
      uniforms:{ bvh:{ value:tree } },
      vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:`
        precision highp usampler2D;
        ${BVHShaderGLSL.common_functions}
        ${BVHShaderGLSL.bvh_struct_definitions}
        ${BVHShaderGLSL.bvh_ray_functions}
        uniform BVH bvh;
        void main(){
          vec3 origin = vec3(gl_FragCoord.xy/40.-1.2,3.);
          vec3 ray = normalize(vec3(.017,-.023,-1.));
          uvec4 face; vec3 normal, bary; float side, dist;
          bool hit=bvhIntersectFirstHit(bvh,origin,ray,face,normal,bary,side,dist);
          gl_FragColor=hit ? vec4(bary.xy,dist/5.,float(1u+face.w%255u)/255.) : vec4(0.);
        }`,
    });
    const plane = new T.PlaneGeometry(2,2);
    scene.add(new T.Mesh(plane,material));
    function draw() {
      renderer.setRenderTarget(target);
      renderer.render(scene,camera);
      const pixels = new Uint8Array(96*96*4);
      renderer.readRenderTargetPixels(target,0,0,96,96,pixels);
      return pixels;
    }
    try {
      const old = draw();
      const finish = prepareTraceNodes(material);
      finish();
      material.needsUpdate = true;
      const packed = draw();
      return { hits: old.filter((v,i)=>i%4===3 && v>0).length, packed: !material.fragmentShader.includes('bvhContents'),
        differences: old.filter((v,i)=>packed[i]!==v).length, error:renderer.getContext().getError() };
    } finally {
      material.dispose(); geom.dispose(); tree.dispose(); plane.dispose(); target.dispose(); renderer.dispose();
    }
  });
  expect(result.hits).toBeGreaterThan(1000);
  expect(result.packed).toBe(true);
  expect(result.differences).toBe(0);
  expect(result.error).toBe(0);
});

test('only stable bright midtones stop tracing and a camera reset resumes every block', async ({ page }) => {
  await page.route('**/mask-test', route => route.fulfill({ contentType:'text/html', body:'<!doctype html>' }));
  await page.goto('/mask-test');
  const result = await page.evaluate(async () => {
    const three = '/node_modules/.vite/deps/three.js';
    const convergence = '/src/renderer/traceConvergence.ts';
    const T = await import(three);
    const { TraceConvergence } = await import(convergence);
    const renderer = new T.WebGLRenderer(), scene = new T.Scene(), camera = new T.Camera();
    const vertexShader = 'void main(){gl_Position=vec4(position.xy,0.,1.);}';
    const light = new T.ShaderMaterial({
      vertexShader, uniforms: { noisy: { value: .2 } },
      fragmentShader: `
        uniform float noisy;
        void main() {
          float x = gl_FragCoord.x;
          float v = x<4. ? .4 : x<8. ? .01 : x<12. ? noisy : mod(floor(x),2.)*.4;
          gl_FragColor = vec4(vec3(v),1.);
        }`,
    });
    const tracer = new T.ShaderMaterial({ vertexShader, fragmentShader:'void main() {gl_FragColor=vec4(1.);}' });
    const mask = new TraceConvergence(tracer);
    const geometry = new T.PlaneGeometry(2,2), quad = new T.Mesh(geometry,light);
    scene.add(quad);
    const target = new T.WebGLRenderTarget(16,4,{depthBuffer:false});
    renderer.setRenderTarget(target);
    function read() {
      quad.material = tracer;
      renderer.render(scene,camera);
      const bytes = new Uint8Array(64);
      renderer.readRenderTargetPixels(target,0,0,16,1,bytes);
      return [bytes[0], bytes[16], bytes[32], bytes[48]];
    }
    try {
      const frames = [];
      for (const count of [8,16,32,64]) {
        quad.material = light;
        light.uniforms.noisy.value = count===16 || count===64 ? .6 : .2;
        renderer.render(scene,camera);
        mask.update(renderer,target,count);
        frames.push(read());
      }
      mask.reset();
      frames.push(read());
      return { frames, error:renderer.getContext().getError() };
    } finally {
      mask.dispose(); light.dispose(); tracer.dispose(); target.dispose(); geometry.dispose(); renderer.dispose();
    }
  });
  const full = [255,255,255,255], selective = [0,255,255,255];
  expect(result.frames).toEqual([full,full,selective,selective,full]);
  expect(result.error).toBe(0);
});
