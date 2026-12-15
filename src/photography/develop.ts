import { exposureSamples } from './sampling';
import { getLens, getSensor } from '../data/equipment';
import { getScene } from '../scenes/registry';
import { characters, robinUrl, stances } from '../scenes/portraitOptions';
import { blurRadiusLimit } from '../renderer/depthOfField';
import { SimulatorRenderer } from '../renderer/SimulatorRenderer';
import { disposeScene } from '../scenes/modeling';
import { encode, type Setup } from './album';
import { dngWriter } from './dng';
import { photoTiles, type PrintOptions } from './tiles';
import { createStack } from './stack';

export type Process = 'stack' | 'trace';
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

export async function develop(setup: Setup, process: Process, signal: AbortSignal, report: (text: string) => void,
  options: PrintOptions, paused: () => boolean = () => false) {
  const { sceneId, parameters: p, view } = setup.state;
  const scene = getScene(sceneId), sensor = getSensor(p.sensorId), lens = getLens(p.lensId);
  const trace = process === 'trace';
  const {width,samples:count,raw} = options;
  if (!Number.isInteger(width) || width < 128 || width > 7680 || !Number.isInteger(count)
    || count < 1 || count > (trace ? 16384 : 64)) throw new Error('尺寸或采样数超出范围');
  const height = Math.round(width * sensor.heightMm / sensor.widthMm);
  // Include the gather, its mip footprint and both separable filter axes.
  const radius = blurRadiusLimit(width);
  const filterSupport = lens.kind === 'mirror' ? 0 : Math.min(192, radius);
  const guard = trace || !view.depthOfField ? 32 : Math.ceil((radius + filterSupport + 48) / 32) * 32;
  const tiles = photoTiles(width,height,trace ? 768 : 1152,guard);
  const result = Object.assign(document.createElement('canvas'),{width,height});
  const ctx = result.getContext('2d',{willReadFrequently:true});
  if (!ctx) throw new Error('设备无法创建输出画布，请降低尺寸');
  const writer = raw ? dngWriter(width,height,p) : null;
  let start = performance.now();
  let lastWork = start;
  async function checkpoint() {
    await nextFrame();
    signal.throwIfAborted();
    if (paused()) {
      const at = performance.now();
      while (paused()) { signal.throwIfAborted(); await new Promise(r => setTimeout(r,100)); }
      start += performance.now()-at;
      lastWork = performance.now();
    }
    signal.throwIfAborted();
  }
  const progress = (text: string) => report(text + ' · ' + ((performance.now() - start) / 1000).toFixed(1) + ' s');
  let engine: SimulatorRenderer | undefined, actor, robin;
  try {
    progress('准备精修');
    if (sceneId === 'animal') {
      const { perchedRobin } = await import('../scenes/perchedRobin');
      robin = await perchedRobin(robinUrl, scene.defaultFocusPoint);
    }
    if (sceneId === 'portrait') {
      const character = characters.find(c => c.id === setup.character);
      const pose = stances.find(s => s.id === setup.stance);
      if (!character || !pose) throw new Error('找不到对应人物或姿势');
      const { makeActor } = await import('../scenes/portraitActors');
      actor = await makeActor(character, pose);
    }
    signal.throwIfAborted();
    const size = {width:tiles[0].width,height:tiles[0].height};
    engine = new SimulatorRenderer(document.createElement('div'),scene,()=>{},progress,actor,robin,size);
    const settings = {...view,quality:'fine' as const};
    const samples = trace ? [] : exposureSamples(view.motionTime,p.shutterSeconds,count);
    let cpu = false;
    const backends = new Set<string>();
    for (const [index,t] of tiles.entries()) {
      await checkpoint();
      engine.setTile(t,trace ? count : 0);
      const sx = t.x-t.left, sy = t.y-(height-t.bottom-t.height);
      const status = (label:string,n:number) =>
        progress(label+' · 分块 '+(index+1)+' / '+tiles.length+' · 采样 '+n+' / '+count);
      if (trace) {
        engine.update(p,sensor,lens,{...settings,renderMode:'pathtraced'});
        let last = 0;
        lastWork = performance.now();
        while (last<count) {
          await checkpoint();
          if (performance.now()-lastWork > 240000) throw new Error('光追长时间没有进展，请降低尺寸或使用多帧精修');
          const frame = engine.developFrame(0,0);
          if (!frame || frame.samples <= last) continue;
          lastWork = performance.now();
          last = frame.samples;
          status('光追',last);
          if (last>=count) {
            ctx.drawImage(frame.canvas,sx,sy,t.w,t.h,t.x,t.y,t.w,t.h);
            writer?.write(engine.linearFrame(),t);
          }
        }
      } else {
        for (;;) {
          const stack = await createStack(t.width,t.height,cpu);
          let linear: Float32Array | undefined;
          try {
            for (const [i,{dx,dy,time}] of samples.entries()) {
              await checkpoint();
              engine.update(p,sensor,lens,{...settings,renderMode:'realtime',motionTime:time});
              const frame = engine.developFrame(dx,dy)!;
              if (writer) linear = engine.linearFrame(linear,count);
              await stack.add(frame.canvas);
              status(stack.name,i+1);
            }
            const pixels = await stack.finish();
            ctx.putImageData(pixels,t.left,height-t.bottom-t.height,sx,sy,t.w,t.h);
            if (linear) writer?.write(linear,t);
            backends.add(stack.name);
            break;
          } catch (error) {
            if (signal.aborted || stack.name === 'CPU') throw error;
            cpu = true;
            progress('切换至兼容模式');
          } finally { stack.dispose(); }
        }
      }
    }
    engine.dispose();
    engine = undefined;
    actor = robin = undefined;
    signal.throwIfAborted();
    progress('编码照片');
    const image = await encode(result);
    result.width = 0;
    signal.throwIfAborted();
    const method = trace ? '光追 · '+count+' 次' : [...backends].join('/')+' · '+count+' 帧';
    return {image,method,width,height,dng:writer?.finish()};
  } finally {
    if (engine) engine.dispose();
    else { if (actor) disposeScene(actor); if (robin) disposeScene(robin); }
  }
}
