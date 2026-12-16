import { TraceConvergence } from './traceConvergence';
import { prepareTraceNodes } from './traceNodes';
import { traceBatch } from './previewBudget';
import { traceBvhBuilder } from './traceBvh';
import * as THREE from 'three';
import { WebGLPathTracer, PhysicalCamera } from 'three-gpu-pathtracer';
import { createPathTracingScene } from './pathTracingScene';
import type { SceneInstance } from '../scenes/types';
import { installTracerSolarBackground } from './physicalSun';
import { PathTracingDenoiser } from './pathTracingDenoise';
import { installTracerPlanarFocus, pupilUniforms } from './pathTracingFocus';
import { installTracerShadowRayCorrection } from './pathTracingShadowRays';

export function configurePhysicalCamera(camera: PhysicalCamera, source: THREE.PerspectiveCamera,
  lens: { focalMm: number; aperture: number; focusM: number; blades: number }, dof: boolean, sensorHeight: number) {
  camera.copy(source);
  // PhysicalCamera.copy expects another PhysicalCamera; restore its extra fields explicitly.
  camera.apertureRotation = 0;
  camera.anamorphicRatio = 1;
  camera.filmGauge = sensorHeight * Math.max(source.aspect, 1);
  // The camera shader adapter interprets this as distance along the optical axis.
  // Keep it finite: at 100,000 km residual focus-extension error is < 2e-8 mm
  // even for the custom 1200 mm lens. Raster DOF uses the exact infinity limit.
  camera.focusDistance = lens.focusM === Infinity ? 1e8 : lens.focusM;
  camera.bokehSize = dof ? lens.focalMm / lens.aperture : 0;
  camera.apertureBlades = lens.blades;
}

// WebGLPathTracer 0.0.24 disposes the primary targets but leaves its
// secondary renderer and material-owned data textures resident on the GPU.
function releaseTracer(tracer: WebGLPathTracer) {
  type Pass = { material: THREE.ShaderMaterial; dispose(): void; _blendQuad: { material: THREE.Material } };
  const internal = tracer as unknown as {
    _pathTracer?: Pass; _lowResPathTracer?: Pass;
    _colorBackground?: THREE.Texture; _internalBackground?: THREE.Texture;
  };
  for (const pass of [internal._pathTracer, internal._lowResPathTracer]) {
    if (!pass) continue;
    const u = pass.material.uniforms;
    // Background maps and the scene's source textures are owned by the world.
    for (const key of ['bvh', 'attributesArray', 'materialIndexAttribute', 'materials',
      'envMapInfo', 'stratifiedTexture', 'stratifiedOffsetTexture']) u[key].value.dispose();
    for (const key of ['textures', 'iesProfiles']) u[key].value.renderTarget?.dispose();
    u.lights.value.tex.dispose();
    pass.material.dispose();
    pass._blendQuad.material.dispose();
  }
  internal._colorBackground?.dispose();
  internal._internalBackground?.dispose();
  internal._lowResPathTracer?.dispose();
  tracer.dispose();
}

export class PathTracingPreview {
  private readonly tracer!: WebGLPathTracer;
  private readonly physicalWorld: ReturnType<typeof createPathTracingScene>;
  private readonly camera = new PhysicalCamera();
  private readonly denoiser = new PathTracingDenoiser();
  private filteredTexture: THREE.Texture | null = null;
  private filteredSamples = 0;
  private readonly pupil = pupilUniforms();
  private readonly printOrigin = new THREE.Vector2();
  private convergence?: TraceConvergence;
  get adaptive() { return this.convergence?.enabled ?? false; }
  private batch = 2;
  private missed = false;
  private readonly fences: WebGLSync[] = [];
  readonly ready: Promise<void>;
  constructor(private readonly renderer: THREE.WebGLRenderer, world: SceneInstance, source: THREE.PerspectiveCamera,
    signal?: AbortSignal, onProgress?: (fraction: number) => void) {
    if (!renderer.extensions.has('EXT_color_buffer_float')) throw new Error('设备不支持光追所需的浮点渲染');
    this.physicalWorld = createPathTracingScene(world);
    try {
      this.tracer = new WebGLPathTracer(renderer);
      // Each needsUpdate dispatches an immediate compile in this tracer.
      // Install all adapters first to avoid building intermediate programs.
      installTracerPlanarFocus(this.tracer,this.pupil,false);
      installTracerSolarBackground(this.tracer, this.physicalWorld.solar, false);
      installTracerShadowRayCorrection(this.tracer, false);
      const pass = (this.tracer as unknown as { _pathTracer?: { material: THREE.ShaderMaterial } })._pathTracer;
      if (source.userData.printOrigin && pass) {
        // The pinned tracer resets its stratified sampler differently on
        // first allocation and subsequent crops. Scrambled Sobol uses the
        // global pixel and path index, including pixels in shared borders.
        const m = pass.material;
        m.defines.RANDOM_TYPE = 1;
        const compile = m.onBeforeCompile, key = m.customProgramCacheKey();
        m.onBeforeCompile = (shader,renderer) => {
          compile.call(m,shader,renderer);
          shader.uniforms.printOrigin = {value:this.printOrigin};
          shader.fragmentShader = 'uniform vec2 printOrigin;\n'+shader.fragmentShader
            .replace('uint( gl_FragCoord.x )','uint( gl_FragCoord.x + printOrigin.x )')
            .replace('uint( gl_FragCoord.y )','uint( gl_FragCoord.y + printOrigin.y )');
        };
        m.customProgramCacheKey = () => key+':print-sobol';
      }
      let finishNodes: ReturnType<typeof prepareTraceNodes>;
      if (pass) {
        const material = pass.material;
        material.defines.FEATURE_FOG = 0;
        material.defines.FEATURE_BACKGROUND_MAP = 1;
        finishNodes = prepareTraceNodes(material);
        // Fragment discard preserves the accumulated color only on the
        // native float blending path. Offline prints always use fixed counts.
        if (finishNodes && !source.userData.printOrigin && signal && renderer.extensions.has('EXT_float_blend')
          && renderer.capabilities.maxTextures >= 16) {
          this.convergence = new TraceConvergence(material);
        }
        material.needsUpdate = true;
      }
      // All texture layers share a size. Limit the RGBA8 array to roughly 128 MiB
      // on texture-heavy scenes, while keeping high-resolution portrait maps sharp.
      const maps = new Set<THREE.Texture>();
      this.physicalWorld.scene.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        for (const material of [object.material].flat()) {
          for (const value of Object.values(material)) {
            if (value instanceof THREE.Texture) maps.add(value);
          }
        }
      });
      const size = maps.size <= 32 ? 1024 : maps.size <= 56 ? 768 : 512;
      this.tracer.textureSize.set(size, size);
      // Supported by the pinned runtime, omitted from its TypeScript declarations.
      Object.assign(this.tracer, { stableNoise: true });
      this.tracer.bounces = 8;
      this.tracer.transmissiveBounces = 8;
      this.tracer.filterGlossyFactor = 0.1;
      this.tracer.multipleImportanceSampling = true;
      this.tracer.tiles.set(2, 2);
      this.tracer.renderDelay = 0;
      this.tracer.minSamples = 1;
      this.tracer.fadeDuration = 0;
      this.tracer.rasterizeScene = false;
      this.tracer.renderToCanvas = false;
      configurePhysicalCamera(this.camera, source, { focalMm: 50, aperture: 1.8, focusM: 2.4, blades: 9 }, false, 24);
      if (signal) {
        this.tracer.setBVHWorker(traceBvhBuilder(signal, !!source.userData.printOrigin));
        this.ready = this.tracer.setSceneAsync(this.physicalWorld.scene, this.camera, { onProgress }).then(() => {
          if (!signal.aborted && finishNodes?.() === false) {
            this.convergence?.dispose();
            this.convergence = undefined;
          }
        });
      } else {
        this.tracer.setScene(this.physicalWorld.scene, this.camera);
        finishNodes?.();
        this.ready = Promise.resolve();
      }
    } catch (error) { if (this.tracer) releaseTracer(this.tracer); this.convergence?.dispose(); this.denoiser.dispose(); this.physicalWorld.dispose(); throw error; }
  }
  update(source: THREE.PerspectiveCamera, lens: { focalMm: number; aperture: number; focusM: number; blades: number }, dof: boolean, sensorHeight: number) {
    const pupil = source.userData.pupil;
    if (pupil) {
      this.pupil.pupilOpening.value = pupil.opening;
      this.pupil.pupilAspect.value = source.aspect;
      this.pupil.pupilShift.value.fromArray(pupil.shift);
      this.pupil.pupilRect.value.fromArray(pupil.rect);
    }
    if (source.userData.printOrigin) this.printOrigin.fromArray(source.userData.printOrigin);
    configurePhysicalCamera(this.camera, source, lens, dof, sensorHeight);
    // The renderer drawing buffer already applies the selected quality percentage.
    this.tracer.renderScale = 1;
    // Spend a single frame on small previews, but bound work per draw on
    // high-DPI screens. Tile size never changes within an accumulation.
    const canvas = this.renderer.domElement;
    const pixels = canvas ? canvas.width * canvas.height : 0;
    const side = Math.max(1, Math.ceil(Math.sqrt(pixels / 48_000)));
    this.tracer.tiles.set(side, side);
    this.tracer.updateCamera();
    this.tracer.reset();
    this.convergence?.reset();
    this.filteredTexture = null;
    this.filteredSamples = 0;
  }
  render(depth: THREE.Texture, guide: THREE.Texture, finalSample = 0) {
    if (this.physicalWorld.syncSun()) {
      this.tracer.updateLights();
      this.convergence?.reset();
      this.filteredTexture = null; this.filteredSamples = 0;
    }
    // Keep one extra tile queued on a busy GPU. Waiting for an animation
    // frame after every completion otherwise leaves the GPU idle between tiles.
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    while (this.fences.length) {
      const status = gl.clientWaitSync(this.fences[0], 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) {
        this.missed = true;
        if (this.fences.length === 2 || this.batch > 1) {
          return { samples: this.filteredSamples, changed: false, texture: this.filteredTexture };
        }
        break;
      }
      gl.deleteSync(this.fences.shift()!);
      if (status === gl.WAIT_FAILED) throw new Error('无法同步光追任务');
      if (!this.fences.length) {
        this.batch = traceBatch(this.batch, this.missed, this.tracer.tiles.x * this.tracer.tiles.y);
        this.missed = false;
      }
    }
    // Stop exactly on the first complete sample, including after a queued
    // camera reset. A compiling shader can also yield without advancing.
    for (let i = 0; i < this.batch; i++) {
      const before = this.tracer.samples;
      this.tracer.renderSample();
      const after = this.tracer.samples;
      if (before === after || Number.isInteger(after)) break;
    }
    const samples = Math.floor(this.tracer.samples);
    // Publish complete samples so the filter never mixes updated and stale tiles.
    // Offline jobs only consume the last frame. Avoid running the HDR
    // denoiser, tone map and FXAA after every intermediate path.
    const changed = samples > this.filteredSamples && samples >= finalSample;
    this.filteredSamples = samples;
    if (changed) {
      if (!finalSample) this.convergence?.update(this.renderer, this.tracer.target, samples);
      this.filteredTexture = this.denoiser.render(this.renderer, this.tracer.target, depth, guide, this.camera, samples);
    }
    if (this.tracer.samples > 0) {
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) throw new Error('无法同步光追任务');
      this.fences.push(fence);
      gl.flush();
    }
    return { samples, changed, texture: this.filteredTexture };
  }
  dispose() {
    for (const fence of this.fences) (this.renderer.getContext() as WebGL2RenderingContext).deleteSync(fence);
    this.convergence?.dispose();
    releaseTracer(this.tracer);
    this.denoiser.dispose();
    this.physicalWorld.dispose();
  }
}
