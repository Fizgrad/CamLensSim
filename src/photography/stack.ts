/// <reference types="@webgpu/types" />

// The source is a tone-mapped sRGB camera frame. Average samples in display
// linear light, never average the encoded bytes or blend in the HUD.
const shader = /* wgsl */ `
@group(0) @binding(0) var frame: texture_2d<f32>;
@group(0) @binding(1) var<storage,read_write> sums: array<vec4f>;
@group(0) @binding(2) var<storage,read_write> result: array<u32>;

@compute @workgroup_size(8, 8)
fn integrate(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(frame);
  if (any(id.xy >= size)) { return; }
  let i = id.y * size.x + id.x;
  let rgb = textureLoad(frame, id.xy, 0).rgb;
  let linear = select(pow((rgb + vec3f(0.055)) / 1.055, vec3f(2.4)), rgb / 12.92, rgb <= vec3f(0.04045));
  let sum = sums[i] + vec4f(linear, 1.0);
  sums[i] = sum;
  let c = sum.rgb / sum.a;
  let color = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - vec3f(0.055), 12.92 * c, c <= vec3f(0.0031308));
  result[i] = pack4x8unorm(vec4f(color, 1.0));
}`;

async function compileStack() {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error('WebGPU unavailable');
  const device = await adapter.requestDevice();
  try {
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto',
      compute: { module: device.createShaderModule({ code: shader }), entryPoint: 'integrate' } });
    return { device, pipeline };
  } catch (error) { device.destroy(); throw error; }
}

// Share device and shader compilation across camera edits. Each exposure
// owns its own zero-initialized buffers, even if the previous one is cancelling.
let compiled: ReturnType<typeof compileStack> | undefined;
async function webStack(width: number, height: number) {
  if (!compiled) {
    const current = compiled = compileStack();
    const reset = () => { if (compiled === current) compiled = undefined; };
    current.then(({device}) => device.lost.then(reset), reset);
  }
  const {device,pipeline} = await compiled;
  const resources: (GPUBuffer | GPUTexture)[] = [];
  const dispose = () => resources.forEach(resource => resource.destroy());
  try {
    const bytes = width * height * 4;
    const frame = device.createTexture({ size: [width, height], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    resources.push(frame);
    const sums = device.createBuffer({size: bytes * 4, usage: GPUBufferUsage.STORAGE});
    resources.push(sums);
    const output = device.createBuffer({size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC});
    resources.push(output);
    const readable = device.createBuffer({size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST});
    resources.push(readable);
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: frame.createView() }, { binding: 1, resource: {buffer: sums} },
      { binding: 2, resource: {buffer: output} },
    ]});
    return {
      name: 'WebGPU',
      async add(source: HTMLCanvasElement) {
        device.queue.copyExternalImageToTexture({ source }, { texture: frame }, [width, height]);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
        pass.end();
        device.queue.submit([encoder.finish()]);
        await device.queue.onSubmittedWorkDone();
      },
      async finish() {
        const encoder = device.createCommandEncoder();
        encoder.copyBufferToBuffer(output, 0, readable, 0, bytes);
        device.queue.submit([encoder.finish()]);
        await readable.mapAsync(GPUMapMode.READ);
        const pixels = new Uint8ClampedArray(readable.getMappedRange().slice(0));
        readable.unmap();
        if (pixels[3] !== 255) throw new Error("WebGPU 合成失败");
        return new ImageData(pixels, width, height);
      },
      dispose,
    };
  } catch (error) { dispose(); throw error; }
}

function cpuStack(width: number, height: number) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const sums = new Float32Array(width * height * 4);
  const lut = Float32Array.from({ length: 256 }, (_, i) => {
    const c = i / 255;
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  });
  let count = 0;
  return {
    name: 'CPU',
    async add(source: HTMLCanvasElement) {
      ctx.drawImage(source, 0, 0);
      const { data } = ctx.getImageData(0, 0, width, height);
      for (let i = 0; i < data.length; i++) sums[i] += lut[data[i]];
      count++;
    },
    async finish() {
      const result = ctx.createImageData(width, height);
      for (let i = 0; i < sums.length; i++) {
        const c = sums[i] / count;
        result.data[i] = 255 * (c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055);
      }
      return result;
    },
    dispose() { canvas.width = 0; },
  };
}

export async function createStack(width: number, height: number, cpu: boolean) {
  if (!cpu) {
    try { return await webStack(width, height); } catch { /* Unavailable or blocked by browser. */ }
  }
  return cpuStack(width, height);
}
