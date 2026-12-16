import type { ComputePreview } from './computePreview';
import { filmOutput, glowShader } from './photographicLight';
import { PreviewBudget } from './previewBudget';
import { highlightPass } from './highlights';
import type { RenderTile } from '../photography/tiles';
import { exposureSamples, pendulumPosition } from '../photography/sampling';
import { birdFraming } from '../photography/bird';
import { ShootingRig } from './shootingRig';
import { encode } from '../photography/album';
import { portraitFraming, type PortraitFrame } from '../domain/portraitFraming';
import { disposeScene } from '../scenes/modeling';
import { patchSolarShadow } from './solarShadow';
import { sensorNoiseCoefficients } from '../optics/sensorNoise';
import { sensorNoiseShader } from './sensorNoiseShader';
import type { PathTracingPreview } from './pathTracing';
import { createSunlightMaterial, sunlightComposite } from './sunlight';
import * as THREE from 'three';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import { createDofDiskSamples } from './dofSampling';
import { RENDER_QUALITY, RENDER_QUALITY_ORDER, qualityPixelRatio } from '../data/renderQuality';
import { clamp } from '../domain/camera';
import type {
  CameraParameters,
  LensPreset,
  SensorPreset,
  Vec3,
  ViewSettings,
  RenderQuality,
} from '../domain/types';
import { exposureScale, exposureValue, workingFovDeg, tiltFocusModel } from '../optics/calculate';
import type { SceneDefinition, SceneInstance } from '../scenes/types';
import {
  bokehShader, movingViewShader,
  defocusResolveShader,
  behindForegroundShader,
  backgroundFillShader,
  FILL_LEVELS,
  nearRadiusShader,
  foregroundShader,
  cocShader,
  compositeShader,
  downsampleShader,
  prefilterShader,
  blurRadiusLimit,
  PREFILTER_LEVELS,
} from './depthOfField';

export type RendererStatus = 'loading' | 'ready' | 'lost' | 'unavailable';

export interface FocusHit {
  distanceM: number;
  point: Vec3;
}

const DEG = Math.PI / 180;
const BASE_EXPOSURE = 0.85;
// Each gather owns its sampler wrappers. Sharing them makes the last bind
// replace the opposite depth class, even across renderer instances.
const createPrefilterUniforms = () => ({
  ...Object.fromEntries([1, 2, 3, 4].map(level => [`tPrefilter${level}`, { value: null }])),
  prefilterTexels: { value: [1, 2, 3, 4].map(() => new THREE.Vector2(1, 1)) },
});
const DOF_DISK_SAMPLES = Object.fromEntries(RENDER_QUALITY_ORDER.map(quality => [quality,
  createDofDiskSamples(RENDER_QUALITY[quality].dofSamples).map(p => new THREE.Vector2(p.x, p.y)),
])) as Record<RenderQuality, THREE.Vector2[]>;

/**
 * Equisolid fisheye projection injected into every scene material's vertex
 * shader. When disabled it falls back to the ordinary perspective matrix, and
 * fisheye depth encodes radial distance with the same near/far encoding as axial
 * perspective depth, so downstream DOF can reconstruct it without a sign change.
 */
const FISHEYE_PROJECT_VERTEX = /* glsl */ `
  vec4 mvPosition = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
  #endif
  mvPosition = modelViewMatrix * mvPosition;
  vFisheyeViewPosition = mvPosition.xyz;
  if (uFisheye) {
    float viewDepth = max(length(mvPosition.xyz), 0.001);
    vec3 dir = normalize(mvPosition.xyz);
    float theta = acos(clamp(-dir.z, -1.0, 1.0));
    float r = 2.0 * uFocalMm * sin(theta * 0.5);
    vec2 radial = dir.xy / max(length(dir.xy), 1e-6);
    float d = uFar * (viewDepth - uNear) / (viewDepth * (uFar - uNear));
    // Spherical clipping is done per fragment, including triangles crossing a
    // radial near/far boundary. Do not clip the rear hemisphere as perspective z.
    float ndcZ = clamp(d, 0.000001, 0.999999) * 2.0 - 1.0;
    gl_Position = vec4((radial * (r / uHalfSensorMm) + 1.0 - 2.0*uSensorRect.zw)/uSensorRect.xy - 1.0, ndcZ, 1.0);
  } else {
    gl_Position = projectionMatrix * mvPosition;
  }
`;

interface LensUniforms {
  focalMm: number;
  aperture: number;
  focusM: number;
  sensorWidthMm: number;
  diffractionMm: number;
  blades: number;
  tiltRad: number;
  shiftY: number;
  fisheye: boolean;
  annular: boolean;
}

export class SimulatorRenderer {
  private pathPreview: PathTracingPreview | ComputePreview | null = null;
  private computeRequested = false;
  private computeFailed = false;
  private traceRequested = false;
  private traceSupported = true;
  private traceBuild: AbortController | null = null;
  private outputDirty = true;
  private traceWake?: ReturnType<typeof setTimeout>;
  private traceFailed = false;
  private traceDirty = true;
  private traceGeneration = 0;
  private lastTraceUpdate = 0;
  private traceSignature = '';
  private reportedTraceStatus = '';
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera = new THREE.PerspectiveCamera(30, 1.5, 0.08, 80);
  private readonly world: SceneInstance;
  private readonly rig: ShootingRig;
  private paused = false;
  private stacking = false;
  private stackVersion = 0;
  private stackTimer?: ReturnType<typeof setTimeout>;
  private stackView?: ViewSettings;
  private stackFrame?: HTMLCanvasElement;
  private stackName = '';
  private shutter = 0;
  private readonly observer: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();
  private readonly highlights = highlightPass();
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.Camera();
  private readonly quad: THREE.Mesh;
  private readonly downsampleMaterial: THREE.ShaderMaterial;
  private readonly cocMaterial: THREE.ShaderMaterial;
  private readonly nearRadiusMaterial: THREE.ShaderMaterial;
  private fillTarget: THREE.WebGLRenderTarget | null = null;
  private readonly fillMaterial: THREE.ShaderMaterial;
  private readonly behindMaterial: THREE.ShaderMaterial;
  private readonly resolveMaterial: THREE.ShaderMaterial;
  private readonly prefilterMaterial: THREE.ShaderMaterial;
  private readonly foregroundMaterial: THREE.ShaderMaterial;
  private readonly bokehMaterial: THREE.ShaderMaterial;
  private readonly compositeMaterial: THREE.ShaderMaterial;
  private readonly edgeFilter = new THREE.ShaderMaterial({
    ...FXAAShader,
    uniforms: THREE.UniformsUtils.clone(FXAAShader.uniforms),
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  private displayFrame: THREE.FramebufferTexture | null = null;
  private readonly traceCompositeMaterial: THREE.ShaderMaterial;

  private readonly sunlightMaterial: THREE.ShaderMaterial | null;
  private sunlightTarget: THREE.WebGLRenderTarget | null = null;

  private readonly glowMaterial: THREE.ShaderMaterial;
  private glowTarget?: THREE.WebGLRenderTarget;
  private previousTarget?: THREE.WebGLRenderTarget;
  private previousView = new THREE.Matrix4();
  private historyValid = false;
  private readonly detailLayers: Array<{ mesh: THREE.InstancedMesh; full: number; preview: number }> = [];
  private jitter = 1;
  private readonly motionMaterial: THREE.ShaderMaterial;
  private readonly motionBudget = new PreviewBudget();
  private motionTarget?: THREE.WebGLRenderTarget;
  private motionTimer?: ReturnType<typeof setTimeout>;
  private moving = false;
  private sceneTarget: THREE.WebGLRenderTarget | null = null;
  private halfColorTarget: THREE.WebGLRenderTarget | null = null;
  private cocTarget: THREE.WebGLRenderTarget | null = null;
  private nearRadiusXTarget: THREE.WebGLRenderTarget | null = null;
  private nearRadiusTarget: THREE.WebGLRenderTarget | null = null;
  private nearRadiusWideTarget: THREE.WebGLRenderTarget | null = null;
  /** Class-aware prefiltered colour for wide gathers: far levels, then near levels. */
  private prefilterTargets: THREE.WebGLRenderTarget[] = [];
  private foregroundTarget: THREE.WebGLRenderTarget | null = null;
  private blurTarget: THREE.WebGLRenderTarget | null = null;

  private bufferWidth = 1;
  private bufferHeight = 1;
  private halfWidth = 1;
  private halfHeight = 1;
  private pixelRatio = 1;
  private quality: ViewSettings['quality'] = 'balanced';
  private targetSamples = 4;
  private dofEnabled = true;
  private noise = sensorNoiseCoefficients({ aperture: 1.8, shutterSeconds: 1 / 125, iso: 100 }, { widthMm: 36, heightMm: 24 });
  private noiseSeed = 17;
  private noiseSignature = '';
  private frame = 0;
  private disposed = false;
  private lost = false;

  private vFovRad = 30 * DEG;
  private aspect = 1.5;
  private sensor: SensorPreset | null = null;
  private readonly fisheyeUniforms: Array<Record<string, THREE.IUniform>> = [];
  private readonly fisheyeCulling = new WeakMap<THREE.Object3D, boolean>();
  private readonly fisheyePatched = new Set<THREE.Material>();

  private lens: LensUniforms = {
    focalMm: 50,
    aperture: 1.8,
    focusM: 2.4,
    sensorWidthMm: 36,
    diffractionMm: 0.02,
    blades: 9,
    tiltRad: 0,
    shiftY: 0,
    fisheye: false,
    annular: false,
  };

  constructor(
    private readonly host: HTMLElement,
    definition: SceneDefinition,
    private readonly onStatus: (status: RendererStatus) => void,
    private readonly onTraceStatus: (message: string) => void = () => {},
    portraitActor?: THREE.Group,
    robin?: THREE.Group,
    private readonly outputSize?: { width: number; height: number },
  ) {
    this.camera.near = definition.cameraNear;
    this.camera.far = definition.cameraFar;
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    // Three r180's compileAsync timer assumes that a program still exists
    // after its material has been released. Cancellation can dispose it between
    // polls. Keep the parallel compile, and retire those entries safely.
    this.renderer.compileAsync = async (scene, camera, target) => {
      const pending = this.renderer.compile(scene, camera, target);
      while (pending.size && !this.disposed && !this.lost) {
        for (const material of pending) {
          const props = this.renderer.properties.get(material) as { currentProgram?: { isReady(): boolean } };
          if (!props.currentProgram || props.currentProgram.isReady()) pending.delete(material);
        }
        if (pending.size) await new Promise(resolve => setTimeout(resolve, 10));
      }
      return scene;
    };
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = BASE_EXPOSURE;
    this.renderer.shadowMap.enabled = true;
    // Lights and casters are fixed in world space until a portrait changes.
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.setAttribute(
      'aria-label',
      '实时三维画面，点击物体对焦，拖动环视',
    );
    this.renderer.domElement.setAttribute('role', 'img');
    this.renderer.domElement.addEventListener('webglcontextlost', this.contextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.contextRestored);
    try {
      this.world = definition.create({ renderer: this.renderer, portraitActor, robin, print: !!outputSize });
    } catch (error) {
      this.renderer.domElement.removeEventListener('webglcontextlost', this.contextLost);
      this.renderer.domElement.removeEventListener('webglcontextrestored', this.contextRestored);
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      throw error;
    }
    if (outputSize) {
      const shadow = this.world.sunlight.sun.shadow;
      const edge = Math.min(4096,this.renderer.capabilities.maxTextureSize);
      shadow.mapSize.set(edge,edge);
    }
    if (!outputSize) this.world.scene.traverse(mesh => {
      // Only uniformly scattered detail layers can be thinned by prefix.
      if (mesh instanceof THREE.InstancedMesh && mesh.userData.previewDensity) {
        this.detailLayers.push({ mesh, full: mesh.count, preview: Math.ceil(mesh.count * mesh.userData.previewDensity) });
      }
    });
    this.rig = new ShootingRig(this.world);
    if (portraitActor) this.describePortrait(portraitActor);
    this.world.setQuality?.(this.quality);
    this.attachFisheyeProjection();
    this.sunlightMaterial = this.world.sunlight ? createSunlightMaterial(this.world.sunlight) : null;

    const postMaterial = (
      shader: { vertexShader: string; fragmentShader: string },
      uniforms: Record<string, THREE.IUniform>,
      toneMapped = false,
    ) =>
      new THREE.ShaderMaterial({
        vertexShader: shader.vertexShader,
        fragmentShader: shader.fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
        toneMapped,
      });

    this.downsampleMaterial = postMaterial(downsampleShader, {
      blurRadii:{value:null}, splitHighlights:{value:true},
      tColor: { value: null },
      tDepth: { value: null }, nearPlane: { value: this.camera.near }, farPlane: { value: this.camera.far },
      texel: { value: new THREE.Vector2() },
    });
    this.cocMaterial = postMaterial(cocShader, {
      foregroundSoftness: { value: 0.75 },
      tDepth: { value: null },
      texel: { value: new THREE.Vector2() },
      nearPlane: { value: this.camera.near },
      farPlane: { value: this.camera.far },
      focalMm: { value: 50 },
      aperture: { value: 1.8 },
      inverseFocusM: { value: 1 / 2.4 },
      sensorWidthMm: { value: 36 },
      diffractionMm: { value: 0.02 },
      fullWidthPx: { value: 1 },
      focusGradientPerM: { value: 0 },
      imageDistanceMm: { value: 50 },
      shiftY: { value: 0 },
      vFovRad: { value: this.vFovRad },
      aspect: { value: 1.5 },
    });
    this.bokehMaterial = postMaterial(bokehShader, {
      tHalfColor: { value: null },
      ...createPrefilterUniforms(),
      tCoc: { value: null },
      halfTexel: { value: new THREE.Vector2() },
      maxRadius: { value: 40 },
      sampleCount: { value: 44 },
      diskSamples: { value: DOF_DISK_SAMPLES.balanced },
      blades: { value: 9 },
      annular: { value: 0 },
    });
    this.nearRadiusMaterial = postMaterial(nearRadiusShader, {
      tInput: { value: null }, direction: { value: new THREE.Vector2() },
      radiusLimit: { value: 28 }, fromCoc: { value: true },
    });
    const fillOffset = { value: new THREE.Vector2() };
    this.fillMaterial = postMaterial(backgroundFillShader, { fillOffset, tBlur: {value:null}, tCoc: {value:null} });
    this.behindMaterial = postMaterial(behindForegroundShader, {
      fillOffset,
      tBlur: { value: null }, tForeground: { value: null }, tCoc: { value: null },
      tNearRadiusWide: { value: null }, tFill: { value: null }, maxRadius: { value: 0 },
    });
    this.resolveMaterial = postMaterial(defocusResolveShader, {
      tInput: { value: null }, tCoc: { value: null }, axis: { value: new THREE.Vector2() },
      tNearRadius: { value: null }, tNearRadiusWide: { value: null },
      maxRadius: { value: 0 }, foreground: { value: false },
    });
    this.prefilterMaterial = postMaterial(prefilterShader, {
      tSource: { value: null }, tCoc: { value: null }, sourceTexel: { value: new THREE.Vector2() },
      threshold: { value: 1 }, classSign: { value: 1 },
    });
    this.foregroundMaterial = postMaterial(foregroundShader, {
      tHalfColor: { value: null }, tCoc: { value: null }, tNearRadius: { value: null },
      tNearRadiusWide: { value: null }, ...createPrefilterUniforms(),
      halfTexel: { value: new THREE.Vector2() }, maxRadius: { value: 40 },
      sampleCount: { value: 44 },
      diskSamples: { value: DOF_DISK_SAMPLES.balanced }, blades: { value: 9 }, annular: { value: 0 },
    });
    this.glowMaterial = postMaterial({ vertexShader: compositeShader.vertexShader, fragmentShader: glowShader },
      { tColor: { value: null } });
    this.compositeMaterial = postMaterial(compositeShader, {
      tGlow: { value: null }, opticalEffects: { value: false },
      foregroundSoftness: { value: 0.75 },
      tColor: { value: null },
      tBlur: { value: null },
      tForeground: { value: null }, tCoc: { value: null }, halfSize: { value: new THREE.Vector2(1, 1) },
      tDepth: { value: null },
      resolution: { value: new THREE.Vector2() },
      nearPlane: { value: this.camera.near },
      farPlane: { value: this.camera.far },
      focalMm: { value: 50 },
      aperture: { value: 1.8 },
      inverseFocusM: { value: 1 / 2.4 },
      sensorWidthMm: { value: 36 },
      diffractionMm: { value: 0.02 },
      fullWidthPx: { value: 1 },
      dofEnabled: { value: true },
      vignetteAmount: { value: 0.16 },

      focusGradientPerM: { value: 0 },
      imageDistanceMm: { value: 50 },
      shiftY: { value: 0 },
      vFovRad: { value: this.vFovRad },
      aspect: { value: 1.5 },
    }, true);

    this.traceCompositeMaterial = postMaterial({
      vertexShader: compositeShader.vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform vec4 sensorRect;
        uniform sampler2D tColor;
        ${sunlightComposite}
        ${sensorNoiseShader}
        void main() {
          gl_FragColor = vec4(applySensorNoise(litColor(vUv), vUv*sensorRect.xy+sensorRect.zw), 1.0);
          ${filmOutput}
        }
      `,
    }, { tColor: { value: null } }, true);

    for (const material of [this.downsampleMaterial, this.compositeMaterial, this.traceCompositeMaterial]) {
      Object.assign(material.uniforms, {
        tSunlight: { value: null }, tSunDepth: { value: null },
        sunlightEnabled: { value: false }, sunlightSize: { value: new THREE.Vector2(1, 1) },
        sunlightPlanes: { value: new THREE.Vector2(this.camera.near, this.camera.far) },
      });
    }
    for (const material of [this.compositeMaterial, this.traceCompositeMaterial]) {
      Object.assign(material.uniforms, {
        noiseResolution: { value: new THREE.Vector2(1, 1) }, noiseSeed: { value: this.noiseSeed },
        shotVariance: { value: this.noise.shotVariance }, readVariance: { value: this.noise.readVariance },
      });
    }
    for (const pass of [this.cocMaterial,this.compositeMaterial,this.traceCompositeMaterial,this.sunlightMaterial]) {
      if (pass) pass.uniforms.sensorRect = {value:this.sensorRect};
    }
    for (const pass of [this.bokehMaterial,this.foregroundMaterial,this.highlights.material]) {
      Object.assign(pass.uniforms,{
        pupilRect:{value:this.sensorRect},pupilOpening:{value:1},pupilAspect:{value:1.5},
        pupilShift:{value:new THREE.Vector2()},filterDensity:{value:6},
      });
    }
    this.motionMaterial = postMaterial(movingViewShader, {
      historyValid: { value: false }, previousColor: { value: null }, previousDepth: { value: null },
      reprojection: { value: new THREE.Matrix4() },
      ...this.compositeMaterial.uniforms, tColor: { value: null }, tDepth: { value: null },
      resolution: { value: new THREE.Vector2() },
    }, true);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMaterial);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    if (!outputSize) {
      const warm = new THREE.Mesh(this.quad.geometry, this.motionMaterial);
      void this.renderer.compileAsync(warm, this.quadCamera, this.quadScene);
    }

    this.observer = new ResizeObserver(this.resize);
    host.appendChild(this.renderer.domElement);
    if (!outputSize) this.observer.observe(host);
    this.resize();
  }

  update(
    parameters: CameraParameters,
    sensor: SensorPreset,
    lensPreset: LensPreset,
    view: ViewSettings,
  ) {
    this.sensor = sensor;
    this.shutter = parameters.shutterSeconds;
    this.stackView = view.renderMode === 'multiframe' ? view : undefined;
    if (this.rig.apply(view)) {
      this.renderer.shadowMap.needsUpdate = true;
      this.cancelTraceBuild();
      this.pathPreview?.dispose();
      this.pathPreview = null;
      this.traceDirty = true;
      this.traceFailed = false;
    }
    const pose = parameters.pose;
    this.aspect = sensor.widthMm / sensor.heightMm;
    const isFisheye = lensPreset.kind === 'fisheye';
    if (isFisheye !== this.lens.fisheye) {
      for (const material of this.fisheyePatched) material.needsUpdate = true;
    }
    this.camera.userData.solarProjection = isFisheye
      ? { focalMm: parameters.focalLengthMm, widthMm: sensor.widthMm, heightMm: sensor.heightMm } : null;
    let fovDeg = 30;
    if (!isFisheye) {
      try {
        fovDeg = workingFovDeg(sensor.heightMm, parameters.focalLengthMm, parameters.focusDistanceM, parameters.tiltDeg);
      } catch {
        fovDeg = 30;
      }
    }
    this.vFovRad = fovDeg * DEG;

    this.camera.fov = (this.vFovRad * 180) / Math.PI;
    this.camera.aspect = this.aspect;
    this.camera.position.set(pose.x, pose.y, pose.z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(pose.pitchDeg * DEG, pose.yawDeg * DEG, 0);
    if (view.followMotion && view.motionTime !== undefined) {
      this.camera.lookAt(new THREE.Vector3().copy(pendulumPosition(view.motionTime)));
    }
    this.camera.updateMatrixWorld();

    // Oblique (lens-shift) frustum built by hand, falling back to the standard
    // perspective when shift is zero.
    const near = this.camera.near;
    const far = this.camera.far;
    const top = near * Math.tan(this.vFovRad / 2);
    const bottom = -top;
    const right = top * this.aspect;
    const left = -right;
    const shiftX = parameters.shiftX * right;
    const shiftY = parameters.shiftY * top;
    const projection = new THREE.Matrix4().makePerspective(
      left + shiftX,
      right + shiftX,
      top + shiftY,
      bottom + shiftY,
      near,
      far,
    );
    if (this.tile) {
      const {x:sx,y:sy,z:ox,w:oy} = this.sensorRect;
      projection.elements[0] /= sx;
      projection.elements[5] /= sy;
      projection.elements[8] = (projection.elements[8]+2*ox+sx-1)/sx;
      projection.elements[9] = (projection.elements[9]+2*oy+sy-1)/sy;
      if (isFisheye) this.camera.userData.solarProjection.rect = this.sensorRect;
    }
    this.camera.projectionMatrix.copy(projection);
    this.camera.projectionMatrixInverse.copy(projection).invert();

    // The ordinary 30-degree perspective frustum cannot cull a fisheye image.
    this.world.scene.traverse((object) => {
      const original = this.fisheyeCulling.get(object);
      if (isFisheye) {
        if (original === undefined) this.fisheyeCulling.set(object, object.frustumCulled);
        object.frustumCulled = false;
      } else if (original !== undefined) {
        object.frustumCulled = original;
        this.fisheyeCulling.delete(object);
      }
    });

    this.lens = {
      focalMm: parameters.focalLengthMm,
      aperture: parameters.aperture,
      focusM: parameters.focusDistanceM,
      sensorWidthMm: sensor.widthMm,
      diffractionMm: 2.44 * 0.00055 * parameters.aperture,
      blades: lensPreset.blades,
      tiltRad: (parameters.tiltDeg * Math.PI) / 180,
      shiftY: parameters.shiftY,
      fisheye: isFisheye,
      annular: lensPreset.kind === 'mirror',
    };

    const opening = Math.min(1,lensPreset.minAperture/parameters.aperture);
    for (const pass of [this.bokehMaterial,this.foregroundMaterial,this.highlights.material]) {
      pass.uniforms.pupilOpening.value = opening;
      pass.uniforms.pupilAspect.value = this.aspect;
      pass.uniforms.pupilShift.value.set(parameters.shiftX,parameters.shiftY);
    }
    this.camera.userData.pupil = {opening,shift:[parameters.shiftX,parameters.shiftY],rect:this.sensorRect.toArray()};
    const ev100 = exposureValue(parameters.aperture, parameters.shutterSeconds, parameters.iso);
    const relativeExposure = exposureScale(ev100);
    this.renderer.toneMappingExposure =
      BASE_EXPOSURE * (parameters.constantExposure ? 1 : relativeExposure);

    this.dofEnabled = view.depthOfField;
    if (this.quality !== view.quality) this.world.setQuality?.(view.quality);
    this.quality = view.quality;
    this.noise = sensorNoiseCoefficients(parameters, sensor);
    // One sensor realization per parameter/camera change, held through path convergence.
    const noiseSignature = JSON.stringify([parameters.pose, parameters.focalLengthMm, parameters.aperture,
      parameters.shutterSeconds, parameters.iso, parameters.focusDistanceM, parameters.tiltDeg,
      parameters.shiftX, parameters.shiftY, sensor.widthMm, sensor.heightMm]);
    if (noiseSignature !== this.noiseSignature) {
      this.noiseSignature = noiseSignature;
      this.noiseSeed = (this.noiseSeed + 1) % 4096;
    }
    const nextRatio = this.outputSize ? 1 : qualityPixelRatio(view.quality, window.devicePixelRatio);
    const nextSamples = RENDER_QUALITY[view.quality].msaa;
    if (nextRatio !== this.pixelRatio || nextSamples !== this.targetSamples) {
      this.pixelRatio = nextRatio;
      this.targetSamples = nextSamples;
      this.resize();
    }
    this.updateUniforms(view);
    const compute = view.renderMode === 'webgpu';
    if (compute !== this.computeRequested) {
      this.cancelTraceBuild();
      this.pathPreview?.dispose();
      this.pathPreview = null;
      this.computeRequested = compute;
      this.computeFailed = this.traceFailed = false;
      this.traceDirty = true;
      delete this.host.dataset.traceBackend;
    }
    if (!this.traceRequested) this.traceFailed = false;
    this.traceRequested = compute || view.renderMode === 'pathtraced';
    this.traceSupported = !isFisheye && lensPreset.kind !== 'mirror' && Math.abs(parameters.tiltDeg) < 0.001;
    const traceSignature = JSON.stringify([this.camera.matrixWorld.elements, this.camera.projectionMatrix.elements,
      // Exposure is applied only in the output pass; it must not reset radiance accumulation.
      this.lens, this.camera.userData.pupil, this.dofEnabled, this.quality]);
    if (traceSignature !== this.traceSignature) {
      if (!this.outputSize && this.traceSignature && performance.now() - this.lastTraceUpdate < 150) {
        this.noteMotion();
      }
      this.traceSignature = traceSignature;
      this.traceDirty = true;
      this.lastTraceUpdate = performance.now();
    }
    this.outputDirty = true;
    if (!this.traceRequested || !this.traceSupported) this.cancelTraceBuild();
    if (!this.traceRequested) this.reportTrace('');
    else if (!this.traceSupported) this.reportTrace('当前镜头使用实时预览，光追支持普通透视与平移镜头');
    else if (!this.traceFailed) void this.preparePathTracing();
    this.invalidate();
  }

  frameBird(definition: SceneDefinition, parameters: CameraParameters, sensor: SensorPreset, lens: LensPreset) {
    const bird = this.world.scene.getObjectByName('life-size-robin');
    if (!bird) return null;
    const eye = definition.defaultFocusPoint;
    const pose = birdFraming(new THREE.Box3().setFromObject(bird, true), eye, parameters, sensor, lens, definition.poseLimits);
    if (!pose) return null;
    const origin = new THREE.Vector3().copy(pose);
    const ray = new THREE.Raycaster(origin, new THREE.Vector3().copy(eye).sub(origin).normalize(), 0, origin.distanceTo(eye));
    const hit = ray.intersectObjects(this.world.scene.children)[0];
    if (hit && !bird.getObjectById(hit.object.id) && hit.point.distanceTo(eye) > .01) return null;
    return { patch: pose, focusPoint: eye };
  }

  setDeveloping(busy: boolean) {
    this.paused = busy;
    if (busy) {
      this.cancelTraceBuild();
      this.pathPreview?.dispose();
      this.pathPreview = null;
      if (this.traceRequested) this.reportTrace('精修中，取景暂用实时模式');
    } else if (this.traceRequested && this.traceSupported && !this.traceFailed) {
      void this.preparePathTracing();
    }
    this.invalidate();
  }

  private tile?: RenderTile;
  private readonly sensorRect = new THREE.Vector4(1,1,0,0);
  private finalSample = 0;

  setTile(tile:RenderTile, finalSample:number) {
    if (!this.outputSize || tile.width !== this.bufferWidth || tile.height !== this.bufferHeight)
      throw new Error('精修尺寸超出设备能力，请降低分辨率');
    this.tile = tile;
    // Align the quarter-resolution coverage pyramid to the full sensor.
    const block = 2 ** FILL_LEVELS;
    this.fillMaterial.uniforms.fillOffset.value.set((tile.left / 4) % block, (tile.bottom / 4) % block);
    this.camera.userData.printOrigin = [tile.left,tile.bottom];
    this.camera.userData.printScale = [tile.width/tile.fullWidth,tile.height/tile.fullHeight];
    this.finalSample = finalSample;
    this.sensorRect.set(tile.width/tile.fullWidth,tile.height/tile.fullHeight,
      tile.left/tile.fullWidth,tile.bottom/tile.fullHeight);
  }

  private stackRaw?: Float32Array;

  // A linear floating-point render target bypasses Three's screen-only ACES
  // and sRGB transforms. Keep the lens, scene lighting and simulated noise.
  linearFrame(sum?: Float32Array, count = 1) {
    if (!this.renderer.extensions.has('EXT_color_buffer_float')) throw new Error('此设备无法读取线性帧，请选择 PNG');
    const width = this.bufferWidth, height = this.bufferHeight;
    const target = new THREE.WebGLRenderTarget(width,height,{type:THREE.FloatType,depthBuffer:false,
      minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});
    const previous = this.renderer.getRenderTarget();
    const material = this.quad.material;
    try {
      this.quad.material = this.host.dataset.renderMode === 'pathtraced' ? this.traceCompositeMaterial : this.compositeMaterial;
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.quadScene,this.quadCamera);
      const pixels = new Float32Array(width*height*4);
      this.renderer.readRenderTargetPixels(target,0,0,width,height,pixels);
      if (pixels[3] !== 1) throw new Error('RAW 读取失败，请切换为 PNG');
      const scale = this.renderer.toneMappingExposure / count;
      const output = sum ?? pixels;
      for (let i=0;i<pixels.length;i++) output[i] = (sum ? sum[i] : 0) + pixels[i]*scale;
      return output;
    } finally {
      this.renderer.setRenderTarget(previous);
      this.quad.material = material;
      target.dispose();
    }
  }

  snapshot(raw = false) {
    const {canvas,method} = this.photoFrame();
    const image = encode(canvas);
    const linear = raw ? (canvas === this.stackFrame ? this.stackRaw : this.linearFrame()) : undefined;
    if (raw && !linear) throw new Error('请等待多帧 RAW 合成完成');
    return { image, linear, width:canvas.width, height:canvas.height, method };
  }

  eyeDetail(eye: Vec3) {
    if (this.lens.fisheye) throw new Error('请使用透视镜头查看鸟眼');
    const center = new THREE.Vector3().copy(eye).project(this.camera);
    if (Math.max(Math.abs(center.x), Math.abs(center.y), Math.abs(center.z)) > 1) {
      throw new Error('鸟眼在画面外，请先重新构图');
    }
    const {canvas} = this.photoFrame();
    const crop = document.createElement('canvas');
    crop.width = crop.height = 128;
    const x = Math.round((center.x+1)*canvas.width/2) - 64;
    const y = Math.round((1-center.y)*canvas.height/2) - 64;
    crop.getContext('2d')!.drawImage(canvas,-x,-y);
    return crop.toDataURL();
  }

  private photoFrame() {
    if (this.stacking) throw new Error('正在合成，请在合成完成后拍照');
    clearTimeout(this.motionTimer);
    this.moving = false;
    if (this.stackFrame && this.stackView) {
      const canvas = this.stackFrame;
      return { canvas, method: this.stackName };
    }
    if (this.lost || this.disposed || !this.sceneTarget) throw new Error('取景器尚未就绪');
    // WebGL discards the back buffer after presentation. Recompose the last
    // complete sample before encoding, leaving viewfinder overlays in the DOM.
    if (!this.outputDirty && !this.frame && this.host.dataset.renderMode === 'realtime') {
      this.present(this.compositeMaterial);
    } else if (!this.outputDirty && this.host.dataset.renderMode === 'pathtraced' && this.pathPreview) {
      this.present(this.traceCompositeMaterial);
    } else {
      this.outputDirty = true;
      this.renderFrame();
    }
    const canvas = this.renderer.domElement;
    const samples = Number(this.host.dataset.pathSamples);
    const method = this.host.dataset.traceBackend === 'webgpu' ? 'WebGPU 光追 · ' : this.pathPreview?.adaptive ? '自适应光追 · 最多 ' : '光追 · ';
    return { canvas,
      method: samples ? method + samples + ' 次' : '实时' };
  }

  // A detached renderer owns this camera. Each sample starts with update()
  // so projection offsets never accumulate or change the live view.
  developFrame(dx: number, dy: number) {
    if (!this.outputSize || this.disposed || this.lost) throw new Error('精修中断，显卡暂不可用');
    if (this.traceRequested && (this.traceFailed || !this.traceSupported)) throw new Error('当前无法使用光追，请选择多帧精修');
    if (this.traceRequested && !this.pathPreview) return null;
    this.camera.projectionMatrix.elements[8] += dx * 2 / this.bufferWidth;
    this.camera.projectionMatrix.elements[9] += dy * 2 / this.bufferHeight;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    if (!this.traceRequested && this.dofEnabled) {
      // Rotate the integration pattern independently of the fixed iris blades.
      // Every tile uses the same orientation at the same exposure instant.
      const angle = (dx+.5)*Math.PI;
      const c = Math.cos(angle), s = Math.sin(angle);
      const points = DOF_DISK_SAMPLES[this.quality].map(({x,y})=>new THREE.Vector2(x*c-y*s,y*c+x*s));
      this.bokehMaterial.uniforms.diskSamples.value = points;
      this.foregroundMaterial.uniforms.diskSamples.value = points;
    }
    this.lastTraceUpdate = -Infinity;
    this.renderFrame();
    return { canvas: this.renderer.domElement, samples: Number(this.host.dataset.pathSamples) };
  }

  private portraitEyes(actor: THREE.Object3D): THREE.Vector3[] {
    return (actor.userData.eyes as THREE.Vector3[] | undefined) ?? [];
  }

  private portraitBounds(actor: THREE.Group) {
    // Limit the bounds to rendered triangles. Some imported meshes keep
    // vertices for disabled expressions or effects in the position buffer.
    const bounds = new THREE.Box3();
    const point = new THREE.Vector3();
    actor.traverseVisible(object => {
      if (!(object instanceof THREE.Mesh)) return;
      const { index, groups, attributes } = object.geometry;
      const count = index?.count ?? attributes.position.count;
      const ranges = Array.isArray(object.material) ? groups : [{ start: 0, count }];
      const visited = new Uint8Array(attributes.position.count);
      for (const range of ranges) {
        for (let i = range.start; i < range.start + range.count; i++) {
          const vertex = index?.getX(i) ?? i;
          if (visited[vertex]) continue;
          visited[vertex] = 1;
          object.getVertexPosition(vertex, point).applyMatrix4(object.matrixWorld);
          bounds.expandByPoint(point);
        }
      }
    });
    return bounds;
  }

  framePortrait(actor: THREE.Group, frame: PortraitFrame, parameters: CameraParameters,
    sensor: SensorPreset, lens: LensPreset, limits: SceneDefinition['poseLimits']) {
    const eyes = this.portraitEyes(actor);
    const bounds = this.portraitBounds(actor);
    if (bounds.isEmpty()) return null;
    const pose = portraitFraming(frame, bounds, eyes, parameters, lens, sensor, limits);
    if (!pose) return null;
    const origin = new THREE.Vector3(pose.x, pose.y, pose.z);
    const eye = this.visiblePortraitEyes(actor, origin)[0]?.point ?? eyes[0];
    return { patch: pose, focusPoint: { x: eye.x, y: eye.y, z: eye.z } };
  }

  private visiblePortraitEyes(actor: THREE.Object3D, origin: THREE.Vector3) {
    const ray = new THREE.Raycaster();
    return this.portraitEyes(actor).flatMap(eye => {
      const direction = eye.clone().sub(origin);
      const distance = direction.length();
      ray.set(origin, direction.normalize());
      ray.far = distance + 0.012;
      const hit = ray.intersectObjects(this.world.scene.children)[0];
      if (!hit || !(hit.object instanceof THREE.Mesh)) return [];
      const material = Array.isArray(hit.object.material)
        ? hit.object.material[hit.face?.materialIndex ?? 0] : hit.object.material;
      return material.userData.surface === 'eye' ? [hit] : [];
    }).sort((a, b) => a.distance - b.distance);
  }

  focusPortraitEyes(actor: THREE.Group) {
    const sensor = this.sensor;
    if (!sensor) return null;
    for (const hit of this.visiblePortraitEyes(actor, this.camera.position)) {
      const view = hit.point.clone().applyMatrix4(this.camera.matrixWorldInverse);
      let ndc: THREE.Vector2;
      if (this.lens.fisheye) {
        if (hit.distance < this.camera.near || hit.distance > this.camera.far) continue;
        const theta = Math.acos(clamp(-view.z / hit.distance, -1, 1));
        const radius = 2 * this.lens.focalMm * Math.sin(theta / 2);
        ndc = new THREE.Vector2(view.x, view.y).normalize();
        ndc.multiply(new THREE.Vector2(2 * radius / sensor.widthMm, 2 * radius / sensor.heightMm));
      } else {
        if (-view.z < this.camera.near || -view.z > this.camera.far) continue;
        view.applyMatrix4(this.camera.projectionMatrix);
        ndc = new THREE.Vector2(view.x, view.y);
      }
      if (Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) continue;
      const { x, y, z } = hit.point;
      return { point: { x, y, z }, marker: { x: (ndc.x + 1) * 50, y: (1 - ndc.y) * 50 } };
    }
    return null;
  }

  focusAt(clientX: number, clientY: number): FocusHit | null {
    const rect = this.host.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || !this.sensor) return null;
    let ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      (-(clientY - rect.top) / rect.height) * 2 + 1,
    );
    if (this.lens.fisheye) {
      this.setFisheyeRay(ndc);
    } else {
      this.raycaster.setFromCamera(ndc, this.camera);
      const forwardCosine = -this.raycaster.ray.direction.clone().transformDirection(this.camera.matrixWorldInverse).z;
      this.raycaster.near = this.camera.near / forwardCosine;
      this.raycaster.far = this.camera.far / forwardCosine;
    }
    const hit = this.raycaster.intersectObjects(this.world.scene.children, true)[0];
    if (!hit) return null;
    const viewPoint = hit.point.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const distanceM = this.lens.fisheye ? hit.distance : -viewPoint.z;
    if (!Number.isFinite(distanceM) || distanceM <= 0) return null;
    return {
      distanceM,
      point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
    };
  }

  private updateUniforms(view: ViewSettings) {
    if (!this.sceneTarget) return;
    const fullWidth = this.bufferWidth;
    const fullHeight = this.bufferHeight;
    // Bokeh keeps growing with the aperture up to a tenth of the frame width;
    // a lower cap made fast apertures (e.g. f/2 against f/0.95) look identical.
    const sensorPixels = this.tile?.fullWidth ?? fullWidth;
    const maxRadius = blurRadiusLimit(sensorPixels);
    const sampleCount = RENDER_QUALITY[view.quality].dofSamples;
    const lens = this.lens;
    const focusModel = tiltFocusModel(lens.focalMm, lens.focusM, lens.tiltRad / DEG);

    const downsample = this.downsampleMaterial.uniforms;
    downsample.tColor.value = this.sceneTarget.texture;
    downsample.blurRadii.value = this.cocTarget!.texture;
    const scatter = this.highlights.material.uniforms;
    scatter.tHalfColor.value = this.halfColorTarget!.texture;
    scatter.tCoc.value = this.cocTarget!.texture;
    scatter.maxRadius.value = maxRadius;
    scatter.blades.value = lens.blades;
    scatter.annular.value = lens.annular ? 1 : 0;
    this.highlights.geometry.instanceCount = this.halfWidth*this.halfHeight;
    const density = Math.max(3,Math.sqrt(sampleCount)*.76);
    this.bokehMaterial.uniforms.filterDensity.value = density;
    this.foregroundMaterial.uniforms.filterDensity.value = density;
    downsample.tDepth.value = this.sceneTarget.depthTexture;
    downsample.nearPlane.value = this.camera.near;
    downsample.farPlane.value = this.camera.far;
    downsample.texel.value.set(1 / fullWidth, 1 / fullHeight);

    const coc = this.cocMaterial.uniforms;
    coc.tDepth.value = this.sceneTarget.depthTexture;
    coc.texel.value.set(1 / fullWidth, 1 / fullHeight);
    coc.nearPlane.value = this.camera.near;
    coc.farPlane.value = this.camera.far;
    coc.focalMm.value = lens.focalMm;
    coc.aperture.value = lens.aperture;
    coc.inverseFocusM.value = 1 / lens.focusM;
    coc.sensorWidthMm.value = lens.sensorWidthMm;
    coc.diffractionMm.value = lens.diffractionMm;
    coc.fullWidthPx.value = sensorPixels;
    coc.focusGradientPerM.value = focusModel.gradientPerM;
    coc.imageDistanceMm.value = focusModel.imageDistanceMm;
    coc.shiftY.value = lens.shiftY;
    coc.vFovRad.value = this.vFovRad;
    coc.aspect.value = this.aspect;

    for (const uniforms of this.fisheyeUniforms) {
      uniforms.uFisheye.value = lens.fisheye;
      uniforms.uFocalMm.value = lens.focalMm;
      uniforms.uHalfSensorMm.value.set(
        (this.sensor?.widthMm ?? 36) / 2,
        (this.sensor?.heightMm ?? 24) / 2,
      );
      uniforms.uNear.value = this.camera.near;
      uniforms.uFar.value = this.camera.far;
    }

    const bokeh = this.bokehMaterial.uniforms;
    bokeh.tHalfColor.value = this.halfColorTarget?.texture ?? null;
    bokeh.tCoc.value = this.cocTarget?.texture ?? null;
    bokeh.halfTexel.value.set(1 / this.halfWidth, 1 / this.halfHeight);
    bokeh.maxRadius.value = maxRadius;
    bokeh.sampleCount.value = sampleCount;
    bokeh.diskSamples.value = DOF_DISK_SAMPLES[view.quality];
    bokeh.blades.value = lens.blades;
    bokeh.annular.value = lens.annular ? 1 : 0;

    const foreground = this.foregroundMaterial.uniforms;
    foreground.tHalfColor.value = this.halfColorTarget?.texture ?? null;
    foreground.tCoc.value = this.cocTarget?.texture ?? null;
    foreground.tNearRadius.value = this.nearRadiusTarget?.texture ?? null;
    foreground.tNearRadiusWide.value = this.nearRadiusWideTarget?.texture ?? null;
    this.bindPrefilter(foreground, PREFILTER_LEVELS);
    this.bindPrefilter(bokeh, 0);
    foreground.halfTexel.value.set(1 / this.halfWidth, 1 / this.halfHeight);
    foreground.maxRadius.value = maxRadius;
    foreground.sampleCount.value = sampleCount;
    foreground.diskSamples.value = DOF_DISK_SAMPLES[view.quality];
    foreground.blades.value = lens.blades;
    foreground.annular.value = lens.annular ? 1 : 0;
    this.nearRadiusMaterial.uniforms.radiusLimit.value = maxRadius * 0.5;

    const composite = this.compositeMaterial.uniforms;
    composite.tColor.value = this.sceneTarget.texture;
    // Half color is consumed by the last highlight draw and can be reused.
    const behind = this.behindMaterial.uniforms;
    behind.tBlur.value = this.blurTarget!.texture;
    behind.tForeground.value = this.foregroundTarget!.texture;
    behind.tCoc.value = this.cocTarget!.texture;
    behind.tNearRadiusWide.value = this.nearRadiusWideTarget!.texture;
    behind.tFill.value = this.fillTarget!.texture;
    this.fillMaterial.uniforms.tBlur.value = this.blurTarget!.texture;
    this.fillMaterial.uniforms.tCoc.value = this.cocTarget!.texture;
    behind.maxRadius.value = maxRadius;
    composite.tBlur.value = this.halfColorTarget!.texture;
    composite.tForeground.value = this.foregroundTarget?.texture ?? null;
    composite.tCoc.value = this.cocTarget?.texture ?? null;
    composite.halfSize.value.set(this.halfWidth, this.halfHeight);
    composite.tDepth.value = this.sceneTarget.depthTexture;
    composite.resolution.value.set(fullWidth, fullHeight);
    composite.nearPlane.value = this.camera.near;
    composite.farPlane.value = this.camera.far;
    composite.focalMm.value = lens.focalMm;
    composite.aperture.value = lens.aperture;
    composite.inverseFocusM.value = 1 / lens.focusM;
    composite.sensorWidthMm.value = lens.sensorWidthMm;
    composite.diffractionMm.value = lens.diffractionMm;
    composite.fullWidthPx.value = sensorPixels;
    composite.dofEnabled.value = view.depthOfField;
    composite.focusGradientPerM.value = focusModel.gradientPerM;
    composite.imageDistanceMm.value = focusModel.imageDistanceMm;
    composite.shiftY.value = lens.shiftY;
    composite.vFovRad.value = this.vFovRad;
    composite.aspect.value = this.aspect;
    const extraVignette = lens.fisheye ? 0.18 : lens.annular ? 0.1 : 0;
    composite.vignetteAmount.value =
      0.05 +
      0.13 *
        clamp(1.8 / lens.aperture, 0.15, 1.1) *
        clamp(1 + (50 - lens.focalMm) / 150, 0.75, 1.25) +
      extraVignette;
    for (const material of [this.compositeMaterial, this.traceCompositeMaterial]) {
      material.uniforms.noiseResolution.value.set(sensorPixels, this.tile?.fullHeight ?? fullHeight);
      material.uniforms.noiseSeed.value = this.noiseSeed;
      material.uniforms.shotVariance.value = this.noise.shotVariance;
      material.uniforms.readVariance.value = this.noise.readVariance;
    }
  }

  private readonly resize = () => {
    if (this.disposed || this.lost) return;
    const width = this.outputSize?.width ?? Math.max(1, Math.round(this.host.clientWidth));
    const height = this.outputSize?.height ?? Math.max(1, Math.round(this.host.clientHeight));
    this.pixelRatio = this.outputSize ? 1 : qualityPixelRatio(this.quality, window.devicePixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(width, height);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const bufferWidth = Math.max(1, Math.floor(size.x));
    const bufferHeight = Math.max(1, Math.floor(size.y));
    if (bufferWidth !== this.bufferWidth || bufferHeight !== this.bufferHeight || !this.sceneTarget
      || this.sceneTarget.samples !== this.targetSamples) {
      this.bufferWidth = bufferWidth;
      this.bufferHeight = bufferHeight;
      this.rebuildTargets(bufferWidth, bufferHeight);
    }
    this.host.dataset.resolutionScale = String(RENDER_QUALITY[this.quality].resolutionScale);
    this.traceDirty = true;
    this.outputDirty = true;
    this.updateUniforms({
      focusSound: false,
      renderMode: this.traceRequested ? 'pathtraced' : 'realtime',
      grid: false,
      depthOfField: this.dofEnabled,
      quality: this.quality,
      touchControls: false,
    });
    this.invalidate();
  };

  private rebuildTargets(width: number, height: number) {
    this.disposeTargets();
    const depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);
    depthTexture.format = THREE.DepthFormat;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    this.sceneTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      depthTexture,
      samples: this.targetSamples,
    });
    this.halfWidth = Math.max(1, Math.ceil(width / 2));
    this.halfHeight = Math.max(1, Math.ceil(height / 2));
    const half = { type: THREE.HalfFloatType, depthBuffer: false };
    this.halfColorTarget = new THREE.WebGLRenderTarget(this.halfWidth, this.halfHeight, half);
    this.cocTarget = new THREE.WebGLRenderTarget(this.halfWidth, this.halfHeight, half);
    this.blurTarget = new THREE.WebGLRenderTarget(this.halfWidth, this.halfHeight, half);
    this.nearRadiusXTarget = new THREE.WebGLRenderTarget(this.halfWidth, this.halfHeight, half);
    this.nearRadiusTarget = new THREE.WebGLRenderTarget(this.halfWidth, this.halfHeight, half);
    this.foregroundTarget = new THREE.WebGLRenderTarget(this.halfWidth, this.halfHeight, half);
    const quarterWidth = Math.max(1, Math.ceil(this.halfWidth / 2));
    const quarterHeight = Math.max(1, Math.ceil(this.halfHeight / 2));
    // Reserve a leading partial block for tiles and keep every mip level
    // exactly divisible by two so that neighbouring crops sample identically.
    const block = 2 ** FILL_LEVELS;
    const aligned = (size: number) => (Math.ceil(size / block) + (this.outputSize ? 1 : 0)) * block;
    this.fillTarget = new THREE.WebGLRenderTarget(aligned(quarterWidth), aligned(quarterHeight), {
      ...half, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
    });
    // Strided dilation of the near radius keeps wide foreground kernels reachable.
    this.nearRadiusWideTarget = new THREE.WebGLRenderTarget(quarterWidth, quarterHeight, half);
    this.prefilterTargets = Array.from({ length: PREFILTER_LEVELS * 2 }, (_, index) => {
      const divisor = 2 ** (index % PREFILTER_LEVELS + 1);
      return new THREE.WebGLRenderTarget(Math.max(1, Math.ceil(this.halfWidth / divisor)),
        Math.max(1, Math.ceil(this.halfHeight / divisor)), half);
    });
    // Interpolating opposite CoC signs would erase the foreground at silhouettes,
    // and blending prefiltered texels would mix blur classes at silhouettes.
    for (const target of [this.cocTarget, this.nearRadiusXTarget, this.nearRadiusTarget,
      this.nearRadiusWideTarget, ...this.prefilterTargets]) {
      target.texture.minFilter = target.texture.magFilter = THREE.NearestFilter;
    }
    if (this.sunlightMaterial) {
      this.sunlightTarget = new THREE.WebGLRenderTarget(this.halfWidth, this.halfHeight, half);
    }
    this.renderer.setRenderTarget(this.blurTarget);
    this.renderer.clear();
    this.renderer.setRenderTarget(null);
  }

  private disposeTargets() {
    clearTimeout(this.motionTimer);
    this.moving = false;
    this.historyValid = false;
    this.glowTarget?.dispose();
    this.glowTarget = undefined;
    this.previousTarget?.dispose();
    this.previousTarget = undefined;
    this.motionTarget?.dispose();
    this.motionTarget = undefined;
    this.displayFrame?.dispose();
    this.displayFrame = null;
    this.sunlightTarget?.dispose();
    this.sunlightTarget = null;
    this.sceneTarget?.dispose();
    this.fillTarget?.dispose(); this.fillTarget = null;
    this.halfColorTarget?.dispose();
    this.cocTarget?.dispose();
    this.blurTarget?.dispose();
    this.nearRadiusXTarget?.dispose(); this.nearRadiusTarget?.dispose(); this.nearRadiusWideTarget?.dispose();
    this.prefilterTargets.forEach(target => target.dispose());
    this.foregroundTarget?.dispose();
    this.nearRadiusXTarget = null; this.nearRadiusTarget = null; this.nearRadiusWideTarget = null;
    this.prefilterTargets = [];
    this.foregroundTarget = null;
    this.sceneTarget = null;
    this.halfColorTarget = null;
    this.cocTarget = null;
    this.blurTarget = null;
  }

  private frameObserver: ((canvas: HTMLCanvasElement) => void) | null = null;

  setFrameObserver(observer: typeof this.frameObserver) {
    this.frameObserver = observer;
    if (observer) { this.outputDirty = true; this.invalidate(); }
  }

  private stopStack() {
    this.stacking = false;
    this.stackVersion++;
    clearTimeout(this.stackTimer);
    this.stackFrame = undefined;
    this.stackRaw = undefined;
  }

  private async accumulate(version: number, view: ViewSettings) {
    const active = () => version === this.stackVersion && !this.lost && !this.disposed && !this.paused;
    const { bufferWidth: width, bufferHeight: height } = this;
    if (width * height > 8_000_000) {
      this.reportTrace('多帧取景超出显存预算，请降低画质');
      return;
    }
    const { createStack } = await import('../photography/stack');
    if (!active()) return;
    const samples = exposureSamples(view.motionTime, this.shutter);
    const count = samples.length;
    const canvas = this.renderer.domElement;
    for (const cpu of [false, true]) {
      const stack = await createStack(width, height, cpu);
      let linear: Float32Array | undefined;
      try {
        for (let i = 0; i < count; i++) {
          await new Promise(requestAnimationFrame);
          if (!active()) return;
          const {dx,dy,time} = samples[i];
          const rotation = this.camera.quaternion.clone();
          const matrix = this.camera.projectionMatrix;
          const x = matrix.elements[8], y = matrix.elements[9];
          try {
            matrix.elements[8] += 2 * dx / width;
            matrix.elements[9] += 2 * dy / height;
            this.camera.projectionMatrixInverse.copy(matrix).invert();
            if (time !== undefined) {
              if (view.followMotion) this.camera.lookAt(new THREE.Vector3().copy(pendulumPosition(time)));
              this.rig.apply({ ...view, motionTime: time });
              this.renderer.shadowMap.needsUpdate = true;
            }
            this.renderFrame(true);
            if (view.raw) linear = this.linearFrame(linear,count);
          } finally {
            this.camera.quaternion.copy(rotation);
            this.camera.updateMatrixWorld();
            matrix.elements[8] = x;
            matrix.elements[9] = y;
            this.camera.projectionMatrixInverse.copy(matrix).invert();
            if (this.rig.apply(view)) this.renderer.shadowMap.needsUpdate = true;
          }
          await stack.add(canvas);
          if (!active()) return;
          this.reportTrace(stack.name + ' · 多帧合成 ' + (i + 1) + ' / ' + count);
        }
        const pixels = await stack.finish();
        if (!active()) return;
        const result = Object.assign(document.createElement('canvas'), { width, height });
        result.getContext('2d')!.putImageData(pixels, 0, 0);
        const texture = new THREE.CanvasTexture(result);
        texture.generateMipmaps = false;
        texture.minFilter = THREE.LinearFilter;
        const copy = new THREE.ShaderMaterial({
          uniforms: { image: { value: texture } },
          vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
          fragmentShader: 'uniform sampler2D image; varying vec2 vUv; void main(){gl_FragColor=texture2D(image,vUv);}',
          depthTest: false, depthWrite: false, toneMapped: false,
        });
        this.quad.material = copy;
        this.renderer.setRenderTarget(null);
        this.renderer.render(this.quadScene, this.quadCamera);
        copy.dispose();
        texture.dispose();
        this.stackFrame = result;
        this.stackRaw = linear;
        this.stackName = stack.name + ' · ' + count + ' 帧';
        this.host.dataset.renderMode = 'multiframe';
        this.frameObserver?.(canvas);
        this.reportTrace(this.stackName + ' · 合成完成');
        return;
      } catch {
        if (!active()) return;
        if (stack.name === 'CPU') {
          this.renderFrame();
          this.reportTrace('多帧合成失败，已使用实时预览');
          return;
        }
      } finally { stack.dispose(); }
    }
  }

  private invalidate() {
    this.stopStack();
    this.stacking = !!this.stackView && !this.paused && !this.outputSize;
    if (this.outputSize || this.frame || this.disposed || this.lost) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.disposed || this.lost || !this.sceneTarget) return;
      if (this.moving && !this.paused) {
        this.renderMovingView();
        return;
      }
      this.renderFrame();
      if (this.stackView && !this.paused) {
        const view = this.stackView, version = this.stackVersion;
        this.stackTimer = setTimeout(() => {
          void this.accumulate(version, view).catch(() => {
            if (version === this.stackVersion) this.reportTrace('多帧合成不可用，已使用实时预览');
          }).finally(() => {
            if (version === this.stackVersion) this.stacking = false;
          });
        }, 220);
      }
    });
  }

  private present(material: THREE.ShaderMaterial) {
    this.quad.material = material;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCamera);
    this.outputDirty = false;
    // Offline supersampling already integrates pixel coverage. Avoid blurring
    // every subpixel exposure before the stack is averaged.
    if (this.quality !== 'fine' || (this.outputSize && (!this.traceRequested || this.finalSample >= 32))) return;

    // FXAA works in display space, after exposure, depth of field and tone mapping.
    // Keep it out of the linear radiance history and the depth/colour guides.
    if (!this.displayFrame) {
      const frame = new THREE.FramebufferTexture(this.bufferWidth, this.bufferHeight);
      frame.minFilter = frame.magFilter = THREE.LinearFilter;
      this.displayFrame = frame;
      this.edgeFilter.uniforms.tDiffuse.value = frame;
      this.edgeFilter.uniforms.resolution.value.set(1 / this.bufferWidth, 1 / this.bufferHeight);
    }
    this.renderer.copyFramebufferToTexture(this.displayFrame);
    this.quad.material = this.edgeFilter;
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  noteMotion() {
    if (this.paused || this.disposed || this.lost || this.outputSize) return;
    this.moving = true;
    clearTimeout(this.motionTimer);
    this.motionTimer = setTimeout(() => {
      this.moving = false;
      this.invalidate();
    }, 165);
  }

  private renderMovingView() {
    const scale = this.motionBudget.scale(performance.now(), this.bufferWidth * this.bufferHeight);
    const width = Math.max(1, Math.round(this.bufferWidth * scale));
    const height = Math.max(1, Math.round(this.bufferHeight * scale));
    const last = this.motionTarget;
    const target = this.previousTarget ?? new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(width, height),
      generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
    });
    this.previousTarget = last;
    this.motionTarget = target;
    target.setSize(width, height);
    const u = this.motionMaterial.uniforms;
    const camera = this.camera, matrix = camera.projectionMatrix;
    const x = matrix.elements[8], y = matrix.elements[9];
    const jitter = this.lens.fisheye ? 0 : (this.jitter *= -1) * .42;
    try {
      matrix.elements[8] += jitter / width;
      matrix.elements[9] -= jitter / height;
      camera.projectionMatrixInverse.copy(matrix).invert();
      camera.userData.moving = true;
      for (const layer of this.detailLayers) layer.mesh.count = layer.preview;
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.world.scene, camera);
      this.renderSunlight(target);
      u.historyValid.value = !!last && this.historyValid && !this.lens.fisheye;
      u.previousColor.value = last?.texture ?? target.texture;
      u.previousDepth.value = last?.depthTexture ?? target.depthTexture;
      u.reprojection.value.copy(this.previousView).multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
      this.previousView.multiplyMatrices(matrix, camera.matrixWorldInverse);
      this.historyValid = true;
    } finally {
      for (const layer of this.detailLayers) layer.mesh.count = layer.full;
      delete camera.userData.moving;
      matrix.elements[8] = x;
      matrix.elements[9] = y;
      camera.projectionMatrixInverse.copy(matrix).invert();
    }
    u.tColor.value = target.texture;
    u.tDepth.value = target.depthTexture;
    u.resolution.value.set(width, height);
    this.quad.material = this.motionMaterial;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCamera);
    this.host.dataset.renderMode = 'realtime';
    this.host.dataset.pathSamples = '0';
    this.host.dataset.pathDenoised = 'false';
    this.host.dataset.previewWidth = String(width);
    this.outputDirty = true;
  }

  private renderFrame(intermediate = false) {
    this.historyValid = false;
    delete this.host.dataset.previewWidth;
    const sceneTarget = this.sceneTarget;
    if (!sceneTarget) return;
    if (!this.paused && this.traceRequested && this.traceSupported && this.pathPreview && performance.now() - this.lastTraceUpdate > 250) {
      try {
        if (this.traceDirty) {
          this.pathPreview.update(this.camera, this.lens, this.dofEnabled, this.sensor?.heightMm ?? 24);
          // A completed reset, rather than stale sample counts from the previous
          // camera/quality configuration, identifies each accumulation cycle.
          this.host.dataset.pathGeneration = String(++this.traceGeneration);
          // Cache depth, surface color and fixed-light shadows once per camera change.
          this.renderer.setRenderTarget(sceneTarget);
          this.renderer.render(this.world.scene, this.camera);
          this.renderSunlight();
          this.traceDirty = false;
        }
        this.renderer.setRenderTarget(null);
        const limit = this.finalSample || (this.quality === 'fine' ? 512 : this.quality === 'balanced' ? 256 : 128);
        const { samples, texture, changed } = this.pathPreview.render(sceneTarget.depthTexture!, sceneTarget.texture, this.finalSample, limit);
        // Tiles accumulate offscreen. Only a new complete sample or a display
        // change needs composition, FXAA and a CPU histogram readback.
        const publish = changed !== false || this.outputDirty || this.host.dataset.renderMode !== 'pathtraced';
        if (publish) {
          this.traceCompositeMaterial.uniforms.tColor.value = texture ?? sceneTarget.texture;
          this.present(this.traceCompositeMaterial);
        }
        this.host.dataset.renderMode = 'pathtraced';
        this.host.dataset.pathSamples = String(samples);
        this.host.dataset.pathDenoised = String(!!texture);
        if (!this.outputSize) {
          const mode = this.computeRequested ? (this.computeFailed ? '已回退 WebGL ·' : 'WebGPU 光追 ·')
            : this.pathPreview.adaptive ? '自适应光追 · 最多' : '光追 ·';
          this.reportTrace(samples === 0 ? '光追准备中…' :
            `${mode} ${samples} / ${limit} 次采样 · 已降噪${samples < limit ? ' · 静止后逐步清晰' : ''}`);
        }
        this.onStatus('ready');
        if (samples < limit) this.invalidate();
        if (publish) this.frameObserver?.(this.renderer.domElement);
        return;
      } catch (error) {
        this.pathPreview.dispose(); this.pathPreview = null;
        if (this.computeRequested && !this.computeFailed) {
          this.computeFailed = true;
          void this.preparePathTracing();
        } else {
          this.traceFailed = true;
          this.reportTrace(`光追暂不可用，已使用实时预览：${error instanceof Error ? error.message : '设备不支持'}`);
        }
      }
    }
    this.host.dataset.renderMode = 'realtime';
    this.host.dataset.pathSamples = '0';
    this.host.dataset.pathDenoised = 'false';
    this.renderer.setRenderTarget(sceneTarget);
    this.renderer.render(this.world.scene, this.camera);

    this.renderSunlight();
    if (this.dofEnabled) {
      this.quad.material = this.cocMaterial;
      this.renderer.setRenderTarget(this.cocTarget);
      this.renderer.render(this.quadScene, this.quadCamera);

      this.quad.material = this.downsampleMaterial;
      this.renderer.setRenderTarget(this.halfColorTarget);
      this.renderer.render(this.quadScene, this.quadCamera);

      this.quad.material = this.nearRadiusMaterial;
      const radiusUniforms = this.nearRadiusMaterial.uniforms;
      radiusUniforms.tInput.value = this.cocTarget!.texture;
      radiusUniforms.direction.value.set(1 / this.halfWidth, 0);
      radiusUniforms.fromCoc.value = true;
      this.renderer.setRenderTarget(this.nearRadiusXTarget);
      this.renderer.render(this.quadScene, this.quadCamera);
      radiusUniforms.tInput.value = this.nearRadiusXTarget!.texture;
      radiusUniforms.direction.value.set(0, 1 / this.halfHeight);
      radiusUniforms.fromCoc.value = false;
      this.renderer.setRenderTarget(this.nearRadiusTarget);
      this.renderer.render(this.quadScene, this.quadCamera);
      // Stride six texels: 57 taps then reach 168 half pixels from every pixel.
      const wide = this.nearRadiusWideTarget!;
      radiusUniforms.tInput.value = this.nearRadiusTarget!.texture;
      radiusUniforms.direction.value.set(6 / this.halfWidth, 0);
      // The first horizontal pass is consumed. Reuse its scratch target so
      // the vertical pass never samples its own framebuffer attachment.
      this.renderer.setRenderTarget(this.nearRadiusXTarget);
      this.renderer.render(this.quadScene, this.quadCamera);
      radiusUniforms.tInput.value = this.nearRadiusXTarget!.texture;
      this.renderer.setRenderTarget(wide);
      radiusUniforms.direction.value.set(0, 6 / this.halfHeight);
      this.renderer.render(this.quadScene, this.quadCamera);

      this.renderPrefilters();

      this.quad.material = this.foregroundMaterial;
      this.renderer.setRenderTarget(this.foregroundTarget);
      this.renderer.render(this.quadScene, this.quadCamera);

      this.quad.material = this.bokehMaterial;
      this.renderer.setRenderTarget(this.blurTarget);
      this.renderer.render(this.quadScene, this.quadCamera);
      if (!this.lens.annular) {
        this.resolveDefocus(this.blurTarget!, false);
        this.resolveDefocus(this.foregroundTarget!, true);
      }
      this.renderer.setRenderTarget(this.blurTarget);
      const clear = this.renderer.autoClear;
      try {
        this.renderer.autoClear = false;
        this.highlights.material.uniforms.layer.value = 1;
        this.renderer.render(this.highlights.scene,this.quadCamera);
        this.renderer.setRenderTarget(this.foregroundTarget);
        this.highlights.material.uniforms.layer.value = -1;
        this.renderer.render(this.highlights.scene,this.quadCamera);
      } finally { this.renderer.autoClear = clear; }
      this.quad.material = this.fillMaterial;
      this.renderer.setRenderTarget(this.fillTarget);
      this.renderer.render(this.quadScene, this.quadCamera);
      this.quad.material = this.behindMaterial;
      this.renderer.setRenderTarget(this.halfColorTarget);
      this.renderer.render(this.quadScene, this.quadCamera);
    }

    const effects = this.quality === 'fine' || this.quality === 'balanced';
    const uniforms = this.compositeMaterial.uniforms;
    uniforms.opticalEffects.value = effects;
    if (effects) {
      // Tile origins are multiples of 32. Pad to whole mip blocks to keep
      // downsampling aligned on both sides of a print seam.
      const width = Math.ceil(this.bufferWidth/32)*8;
      const height = Math.ceil(this.bufferHeight/32)*8;
      const glow = this.glowTarget ??= new THREE.WebGLRenderTarget(width, height, {
        depthBuffer: false, type: THREE.HalfFloatType, generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
      });
      this.glowMaterial.uniforms.tColor.value = sceneTarget.texture;
      this.quad.material = this.glowMaterial;
      this.renderer.setRenderTarget(glow);
      this.renderer.render(this.quadScene, this.quadCamera);
      uniforms.tGlow.value = glow.texture;
    }
    this.present(this.compositeMaterial);
    if (intermediate) return;
    this.onStatus('ready');
    this.frameObserver?.(this.renderer.domElement);
    // While waiting for the camera to settle, another frame is only needed
    // when input arrives or tracing can resume.
    if (!this.paused && this.traceRequested && this.traceSupported && this.pathPreview) {
      clearTimeout(this.traceWake);
      this.traceWake = setTimeout(() => this.invalidate(), Math.max(1, 251 + this.lastTraceUpdate - performance.now()));
    }
  }

  /** Reuse the consumed horizontal dilation buffer before scattering lights. */
  private resolveDefocus(target: THREE.WebGLRenderTarget, foreground: boolean) {
    const pass = this.resolveMaterial.uniforms;
    pass.tCoc.value = this.cocTarget!.texture;
    pass.tNearRadius.value = this.nearRadiusTarget!.texture;
    pass.tNearRadiusWide.value = this.nearRadiusWideTarget!.texture;
    pass.maxRadius.value = this.bokehMaterial.uniforms.maxRadius.value;
    pass.foreground.value = foreground;
    this.quad.material = this.resolveMaterial;
    pass.tInput.value = target.texture;
    pass.axis.value.set(1 / this.halfWidth, 0);
    this.renderer.setRenderTarget(this.nearRadiusXTarget);
    this.renderer.render(this.quadScene, this.quadCamera);
    pass.tInput.value = this.nearRadiusXTarget!.texture;
    pass.axis.value.set(0, 1 / this.halfHeight);
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  /** Build far-only and near-only prefiltered levels for wide bokeh gathers. */
  private renderPrefilters() {
    if (!this.halfColorTarget || !this.cocTarget) return;
    this.quad.material = this.prefilterMaterial;
    const prefilter = this.prefilterMaterial.uniforms;
    prefilter.tCoc.value = this.cocTarget.texture;
    // Levels 1..4 of the far pyramid, then levels 1..4 of the near pyramid.
    this.prefilterTargets.forEach((target, index) => {
      const level = index % PREFILTER_LEVELS;
      const source = level === 0 ? this.halfColorTarget! : this.prefilterTargets[index - 1];
      prefilter.tSource.value = source.texture;
      prefilter.sourceTexel.value.set(1 / source.width, 1 / source.height);
      prefilter.threshold.value = 0.75 * 2 ** level;
      prefilter.classSign.value = index < PREFILTER_LEVELS ? 1 : -1;
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.quadScene, this.quadCamera);
    });
  }

  /** Point one gather material at the four levels of its blur class. */
  private bindPrefilter(uniforms: Record<string, THREE.IUniform>, offset: number) {
    for (let level = 0; level < PREFILTER_LEVELS; level++) {
      const target = this.prefilterTargets[offset + level];
      uniforms[`tPrefilter${level + 1}`].value = target?.texture ?? null;
      (uniforms.prefilterTexels.value as THREE.Vector2[])[level].set(1 / (target?.width ?? 1), 1 / (target?.height ?? 1));
    }
  }

  private reportTrace(message: string) {
    if (this.reportedTraceStatus === message) return;
    this.reportedTraceStatus = message;
    this.onTraceStatus(message);
  }

  private cancelTraceBuild() {
    clearTimeout(this.traceWake);
    this.traceBuild?.abort();
    this.traceBuild = null;
  }

  private async preparePathTracing() {
    if (this.paused || this.pathPreview || this.traceBuild || this.disposed || this.lost) return;
    const build = new AbortController();
    this.traceBuild = build;
    const { signal } = build;
    delete this.host.dataset.traceBackend;
    this.reportTrace(this.computeRequested && !this.computeFailed ? '准备 WebGPU 光追…' : '准备光追场景…');
    let preview: PathTracingPreview | ComputePreview | undefined;
    const progress = (fraction:number) => {
      if (!signal.aborted) this.reportTrace(`构建光追加速结构 · ${Math.round(100 * fraction)}%`);
    };
    try {
      if (this.computeRequested && !this.computeFailed) {
        try {
          const { ComputePreview } = await import('./computePreview');
          signal.throwIfAborted();
          preview = await ComputePreview.create(this.renderer,this.world,signal,progress);
        } catch (error) {
          if (signal.aborted) return;
          this.computeFailed = true;
          this.reportTrace('WebGPU 不可用，正在切换 WebGL 光追…');
          console.warn('WebGPU preview unavailable', error);
        }
      }
      if (!preview) {
        const { PathTracingPreview } = await import('./pathTracing');
        if (signal.aborted) return;
        await new Promise(resolve => setTimeout(resolve, 30));
        if (signal.aborted) return;
        preview = new PathTracingPreview(this.renderer, this.world, this.camera, signal, progress);
        await preview.ready;
      }
      if (signal.aborted) return;
      this.host.dataset.traceBackend = this.computeRequested && !this.computeFailed ? 'webgpu' : 'webgl';
      this.pathPreview = preview;
      preview = undefined;
      this.traceDirty = true;
      this.outputDirty = true;
      this.invalidate();
    } catch (error) {
      if (!signal.aborted) {
        this.traceFailed = true;
        this.reportTrace(`光追暂不可用，已使用实时预览：${error instanceof Error ? error.message : '设备不支持'}`);
      }
    } finally {
      preview?.dispose();
      if (this.traceBuild === build) this.traceBuild = null;
    }
  }

  private renderSunlight(motion?: THREE.WebGLRenderTarget) {
    const volume = this.world.sunlight;
    const material = this.sunlightMaterial;
    const shadow = volume?.sun.shadow;
    const enabled = !!(material && shadow?.map && this.sunlightTarget);
    if (enabled && material && volume && shadow) {
      const u = material.uniforms;
      u.tDepth.value = (motion ?? this.sceneTarget!).depthTexture;
      u.tShadow.value = shadow.map!.texture;
      u.inverseProjection.value.copy(this.camera.projectionMatrixInverse);
      u.cameraWorld.value.copy(this.camera.matrixWorld);
      u.shadowMatrix.value.copy(shadow.matrix);
      u.sunDirection.value.copy(volume.sun.position).sub(volume.sun.target.position).normalize();
      u.sunColor.value.copy(volume.sun.color).multiplyScalar(volume.sun.visible ? volume.sun.intensity * 0.85 : 0);
      u.shadowTexel.value.set(1 / shadow.mapSize.x, 1 / shadow.mapSize.y);
      u.nearPlane.value = this.camera.near;
      u.farPlane.value = this.camera.far;
      u.steps.value = motion ? 12 : RENDER_QUALITY[this.quality].volumeSteps;
      const beam = volume.beam;
      u.beamEnabled.value = !!beam?.shadow.map;
      u.tBeamShadow.value = beam?.shadow.map?.texture ?? shadow.map!.texture;
      if (beam) {
        u.beamPosition.value.copy(beam.position);
        u.beamDirection.value.copy(beam.target.position).sub(beam.position).normalize();
        u.beamColor.value.copy(beam.color).multiplyScalar(beam.intensity);
        u.beamCone.value.set(Math.cos(beam.angle), Math.cos(beam.angle * (1 - beam.penumbra)));
        u.beamRange.value = beam.distance;
        u.beamShadowMatrix.value.copy(beam.shadow.matrix);
        u.beamShadowTexel.value.set(1 / beam.shadow.mapSize.x, 1 / beam.shadow.mapSize.y);
      }
      u.fisheye.value = this.lens.fisheye;
      u.focalMm.value = this.lens.focalMm;
      if (this.sensor) u.sensorSize.value.set(this.sensor.widthMm, this.sensor.heightMm);
      this.quad.material = material;
      this.renderer.setRenderTarget(this.sunlightTarget);
      this.renderer.render(this.quadScene, this.quadCamera);
    }
    this.host.dataset.volumetricLight = String(enabled);
    this.host.dataset.fixedLightBeam = String(enabled && !!volume?.beam?.shadow.map);
    for (const pass of [this.downsampleMaterial, this.compositeMaterial, this.traceCompositeMaterial]) {
      pass.uniforms.sunlightEnabled.value = enabled;
      pass.uniforms.tSunlight.value = this.sunlightTarget?.texture ?? this.sceneTarget!.texture;
      pass.uniforms.tSunDepth.value = this.sceneTarget!.depthTexture;
      pass.uniforms.sunlightSize.value.set(this.halfWidth, this.halfHeight);
    }
  }

  private describePortrait(actor: THREE.Group) {
    actor.userData.onShaded = () => this.invalidate();
    this.host.dataset.character = actor.userData.character;
    this.host.dataset.stance = actor.userData.stance;
  }

  // Upload large atlases over several frames while the previous subject stays visible.
  async preparePortrait(actor: THREE.Group, cancelled: () => boolean) {
    const maps = new Set<THREE.Texture>();
    actor.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const material of [o.material].flat()) {
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) maps.add(value);
        }
      }
    });
    const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await nextFrame();
    let start = performance.now();
    for (const map of maps) {
      if (this.disposed || cancelled()) return;
      this.renderer.initTexture(map);
      if (performance.now() - start > 10 || map.image.width >= 1024) {
        await nextFrame();
        start = performance.now();
      }
    }
    if (this.disposed || cancelled()) return;
    this.attachFisheyeProjection(actor);
    const previous = this.renderer.getRenderTarget();
    let compiled;
    try {
      this.renderer.setRenderTarget(this.sceneTarget);
      compiled = this.renderer.compileAsync(actor, this.camera, this.world.scene);
    } finally {
      this.renderer.setRenderTarget(previous);
    }
    await compiled;
  }

  replacePortrait(actor: THREE.Group) {
    this.historyValid = false;
    this.cancelTraceBuild();
    this.renderer.shadowMap.needsUpdate = true;
    const previous = this.world.scene.getObjectByName('outdoor-portrait-model');
    this.pathPreview?.dispose();
    this.pathPreview = null;
    this.traceFailed = false;
    this.traceDirty = true;
    this.host.dataset.pathSamples = '0';
    if (previous && previous !== actor) {
      previous.removeFromParent();
      disposeScene(previous);
    }
    if (previous !== actor) {
      this.world.scene.add(actor);
      this.attachFisheyeProjection();
    }
    this.describePortrait(actor);
    this.invalidate();
  }

  private attachFisheyeProjection(root: THREE.Object3D = this.world.scene) {
    root.traverse((object) => {
      const material = (object as THREE.Mesh).material;
      if (!material) return;
      const list = Array.isArray(material) ? material : [material];
      for (const item of list) {
        if (this.fisheyePatched.has(item)) continue;
        this.fisheyePatched.add(item);
        const compiled = new Set<Record<string, THREE.IUniform>>();
        item.addEventListener('dispose', () => {
          this.fisheyePatched.delete(item);
          for (const uniforms of compiled) {
            const i = this.fisheyeUniforms.indexOf(uniforms);
            if (i >= 0) this.fisheyeUniforms.splice(i, 1);
          }
          compiled.clear();
        });
        const previousKey = item.customProgramCacheKey();
        item.customProgramCacheKey = () => `${previousKey}:equisolid-radial-depth-v2:${Number(this.lens.fisheye)}`;
        item.onBeforeCompile = (shader) => {
          patchSolarShadow(shader, this.world.sunlight.sun);
          shader.uniforms.uFisheye = { value: this.lens.fisheye };
          shader.uniforms.uFocalMm = { value: this.lens.focalMm };
          shader.uniforms.uHalfSensorMm = { value: new THREE.Vector2(
            (this.sensor?.widthMm ?? 36) / 2,
            (this.sensor?.heightMm ?? 24) / 2,
          ) };
          shader.uniforms.uSensorRect = {value:this.sensorRect};
          shader.uniforms.uNear = { value: this.camera.near };
          shader.uniforms.uFar = { value: this.camera.far };
          compiled.add(shader.uniforms);
          this.fisheyeUniforms.push(shader.uniforms);
          shader.vertexShader =
            'uniform bool uFisheye; uniform vec4 uSensorRect;\n' +
            'uniform float uFocalMm;\n' +
            'uniform vec2 uHalfSensorMm;\n' +
            'uniform float uNear;\n' +
            'uniform float uFar;\n' +
            'varying vec3 vFisheyeViewPosition;\n' +
            shader.vertexShader;
          shader.vertexShader = shader.vertexShader.replace(
            '#include <project_vertex>',
            FISHEYE_PROJECT_VERTEX,
          );
          shader.fragmentShader = /* glsl */ `
            #define SIMULATOR_FISHEYE_DEPTH ${Number(this.lens.fisheye)}
            uniform bool uFisheye;
            uniform float uNear, uFar;
            varying vec3 vFisheyeViewPosition;
          ` + shader.fragmentShader.replace('#include <logdepthbuf_fragment>', /* glsl */ `
            #include <logdepthbuf_fragment>
            // Ordinary lenses keep hardware early depth rejection. Only fish-
            // eye variants statically write depth or discard on radial bounds.
            #if SIMULATOR_FISHEYE_DEPTH
              float radialDepth = length(vFisheyeViewPosition);
              if (radialDepth < uNear || radialDepth > uFar) discard;
              gl_FragDepth = uFar * (radialDepth - uNear) / (radialDepth * (uFar - uNear));
            #endif
          `);
        };
      }
    });
  }

  private setFisheyeRay(ndc: THREE.Vector2) {
    if (!this.sensor) return;
    const halfW = this.sensor.widthMm / 2;
    const halfH = this.sensor.heightMm / 2;
    const pmm = { x: ndc.x * halfW, y: ndc.y * halfH };
    const r = Math.hypot(pmm.x, pmm.y);
    const ratio = Math.min(r / (2 * this.lens.focalMm), 1);
    const theta = 2 * Math.asin(ratio);
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const direction = new THREE.Vector3();
    if (r < 1e-6) direction.set(0, 0, -1);
    else direction.set((pmm.x / r) * sinT, (pmm.y / r) * sinT, -cosT);
    direction.applyQuaternion(this.camera.quaternion).normalize();
    this.raycaster.near = this.camera.near;
    this.raycaster.far = this.camera.far;
    this.raycaster.ray.origin.copy(this.camera.position);
    this.raycaster.ray.direction.copy(direction);
  }

  private readonly contextLost = (event: Event) => {
    event.preventDefault();
    this.lost = true;
    this.stopStack();
    this.cancelTraceBuild();
    this.pathPreview?.dispose();
    this.pathPreview = null;
    this.disposeTargets();
    this.onStatus('lost');
  };

  private readonly contextRestored = () => {
    this.lost = false;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    // Do not repeat the same expensive workload immediately after a GPU reset.
    this.traceFailed = this.traceRequested;
    if (this.traceFailed) this.reportTrace('显卡已恢复，暂用实时预览。切换到实时再选光追可重试。');
    this.rebuildTargets(this.bufferWidth, this.bufferHeight);
    this.resize();
  };

  dispose() {
    this.disposed = true;
    this.stopStack();
    this.cancelTraceBuild();
    delete this.host.dataset.character;
    delete this.host.dataset.stance;
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.contextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.contextRestored);
    this.pathPreview?.dispose();
    this.pathPreview = null;
    this.world.dispose();
    this.disposeTargets();
    this.highlights.material.dispose();
    this.highlights.geometry.dispose();
    this.downsampleMaterial.dispose();
    this.cocMaterial.dispose();
    this.bokehMaterial.dispose();
    this.fillMaterial.dispose();
    this.behindMaterial.dispose();
    this.resolveMaterial.dispose();
    this.nearRadiusMaterial.dispose(); this.prefilterMaterial.dispose(); this.foregroundMaterial.dispose();
    this.glowMaterial.dispose();
    this.motionMaterial.dispose();
    this.compositeMaterial.dispose();
    this.edgeFilter.dispose();
    this.traceCompositeMaterial.dispose();
    this.sunlightMaterial?.dispose();
    this.quad.geometry.dispose();
    this.renderer.dispose();
    if (this.outputSize) this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
