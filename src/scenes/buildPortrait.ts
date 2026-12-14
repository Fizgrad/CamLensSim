import { ObjectLoader, type Object3D } from 'three';

export async function buildPortrait(url?: string): Promise<Object3D> {
  const data = url ? await (await fetch(url)).arrayBuffer() : null;
  const worker = new Worker(new URL('./portraitBuild.worker.ts', import.meta.url), { type: 'module' });
  try {
    const json = await new Promise<unknown>((resolve, reject) => {
      worker.onmessage = event => resolve(event.data);
      worker.onerror = reject;
      worker.postMessage(data, data ? [data] : []);
    });
    return new ObjectLoader().parse(json);
  } finally {
    worker.terminate();
  }
}
