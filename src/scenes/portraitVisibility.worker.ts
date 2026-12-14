import { visibility, type Buffers } from './portraitVisibility';

self.onmessage = ({ data }: MessageEvent<Buffers>) => {
  const result = visibility(data);
  self.postMessage(result, { transfer: [result.buffer] });
};
