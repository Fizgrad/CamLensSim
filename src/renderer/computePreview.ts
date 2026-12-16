/// <reference types="@webgpu/types" />
/// <reference types="vite/client" />
import * as T from 'three';
import { SOLAR_ANGULAR_RADIUS, solarRadiance } from '../optics/sun';
import type { SceneInstance } from '../scenes/types';
import { uploadScene } from './computeScene';
import { PathTracingDenoiser } from './pathTracingDenoise';
import code from './computeTrace.wgsl?raw';

type SceneData = Awaited<ReturnType<typeof uploadScene>>;
type Lens = { focalMm: number; aperture: number; focusM: number; blades: number };

// Keep the BVH and radiance history on the compute device. Only a complete
// sample crosses into the existing WebGL denoiser, viewfinder and RAW pipeline.
export class ComputePreview {
  readonly adaptive = false;
  private readonly denoiser = new PathTracingDenoiser();
  private readonly camera = new T.PerspectiveCamera();
  private readonly params = new Float32Array(52);
  private readonly frame = new Uint32Array(this.params.buffer, 128, 4);
  private readonly uniform: GPUBuffer;
  private output?: ReturnType<ComputePreview['allocate']>;
  private epoch = 0;
  private pending = false;
  private complete = false;
  private samples = 0;
  private filtered: T.Texture | null = null;
  private error?: Error;
  private disposed = false;

  static async create(
    renderer: T.WebGLRenderer,
    world: SceneInstance,
    signal: AbortSignal,
    progress: (n: number) => void,
  ) {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('浏览器未提供 WebGPU');
    signal.throwIfAborted();
    const device = await adapter.requestDevice();
    try {
      signal.throwIfAborted();
      const pipeline = await device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: device.createShaderModule({ code }), entryPoint: 'trace' },
      });
      signal.throwIfAborted();
      device.pushErrorScope('validation');
      const scene = await uploadScene(device, world, signal, progress);
      const error = await device.popErrorScope();
      if (error) throw new Error(error.message);
      signal.throwIfAborted();
      return new ComputePreview(renderer, world, device, pipeline, scene);
    } catch (error) {
      device.destroy();
      throw error;
    }
  }

  private constructor(
    private renderer: T.WebGLRenderer,
    private world: SceneInstance,
    private device: GPUDevice,
    private pipeline: GPUComputePipeline,
    private scene: SceneData,
  ) {
    this.uniform = device.createBuffer({
      size: this.params.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.onuncapturederror = (e) => {
      this.error = new Error(e.error.message);
    };
    void device.lost.then(() => {
      if (!this.disposed) this.error = new Error('WebGPU 设备连接中断');
    });
  }

  private allocate(width: number, height: number) {
    const size = width * height * 16;
    if (size > this.device.limits.maxStorageBufferBindingSize) throw new Error('WebGPU 取景尺寸过大');
    const film = this.device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const read = this.device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const pixels = new Float32Array(width * height * 4);
    const texture = new T.DataTexture(pixels, width, height, T.RGBAFormat, T.FloatType);
    const group = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        ...[this.uniform, ...this.scene.buffers, film].map((buffer, binding) => ({ binding, resource: { buffer } })),
        { binding: 9, resource: this.scene.atlas },
        { binding: 10, resource: this.scene.sampler },
        { binding: 11, resource: this.scene.details },
      ],
    });
    return {
      width,
      height,
      film,
      read,
      pixels,
      texture,
      group,
      dispose() {
        film.destroy();
        read.destroy();
        texture.dispose();
      },
    };
  }

  update(source: T.PerspectiveCamera, lens: Lens, dof: boolean) {
    this.epoch++;
    this.samples = 0;
    this.complete = false;
    this.filtered = null;
    this.camera.copy(source);
    const focus = Math.min(1e8, lens.focusM);
    Object.assign(this.camera, { focusDistance: focus });
    source.matrixWorld.toArray(this.params, 0);
    source.projectionMatrixInverse.toArray(this.params, 16);
    this.params.set(
      [
        focus,
        dof ? lens.focalMm / (2000 * lens.aperture) : 0,
        Math.max(3, lens.blades),
        Math.tan(SOLAR_ANGULAR_RADIUS),
      ],
      36,
    );
    const sun = this.world.sunlight.sun;
    const direction = sun
      .getWorldPosition(new T.Vector3())
      .sub(sun.target.getWorldPosition(new T.Vector3()))
      .normalize();
    this.params.set([...direction.toArray(), Math.cos(SOLAR_ANGULAR_RADIUS)], 40);
    this.params.set(
      sun.color
        .clone()
        .multiplyScalar(sun.visible ? sun.intensity : 0)
        .toArray(),
      44,
    );
    this.params[47] = solarRadiance(1);
    this.params.set(this.scene.env, 48);
  }

  private async integrate(epoch: number) {
    const { width, height } = this.renderer.domElement;
    if (this.output?.width !== width || this.output.height !== height) {
      this.output?.dispose();
      this.output = this.allocate(width, height);
    }
    const { film, read, pixels, group } = this.output;
    const device = this.device;
    // Bounded submissions allow camera edits to cancel long high-DPI frames.
    const rows = Math.max(1, Math.floor(131072 / (8 * width))) * 8;
    for (let y = 0; y < height; y += rows) {
      if (epoch !== this.epoch) return;
      this.frame.set([width, height, this.samples, y]);
      device.queue.writeBuffer(this.uniform, 0, this.params);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(Math.min(rows, height - y) / 8));
      pass.end();
      if (y + rows >= height) encoder.copyBufferToBuffer(film, 0, read, 0, pixels.byteLength);
      device.queue.submit([encoder.finish()]);
      if (y + rows < height) await device.queue.onSubmittedWorkDone();
    }
    await read.mapAsync(GPUMapMode.READ);
    try {
      if (epoch !== this.epoch) return;
      pixels.set(new Float32Array(read.getMappedRange()));
      if (pixels[3] !== 1 || pixels[pixels.length - 1] !== 1) throw new Error('WebGPU 取景帧不完整');
      this.complete = true;
    } finally {
      read.unmap();
    }
  }

  render(depth: T.Texture, guide: T.Texture, _finalSample: number, limit: number) {
    if (this.error) throw this.error;
    const changed = this.complete;
    if (changed && this.output) {
      this.complete = false;
      this.output.texture.needsUpdate = true;
      this.filtered = this.denoiser.render(this.renderer, this.output, depth, guide, this.camera, ++this.samples);
    }
    if (this.samples < limit && !this.pending) {
      this.pending = true;
      void this.integrate(this.epoch)
        .catch((error) => {
          this.error = error;
        })
        .finally(() => {
          this.pending = false;
        });
    }
    return { samples: this.samples, texture: this.filtered, changed };
  }

  dispose() {
    this.disposed = true;
    this.epoch++;
    this.output?.dispose();
    this.denoiser.dispose();
    this.device.destroy();
  }
}
