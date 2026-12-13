import { useEffect, useRef } from 'react';
import { exposureScale, exposureValue } from '../optics/calculate';
import type { SimulatorRenderer } from '../renderer/SimulatorRenderer';
import { useSimulator } from '../state/simulator';

// Sample the final tone-mapped frame before WebGL discards its drawing buffer.
export function attachHistogram(renderer: SimulatorRenderer, path: SVGPathElement) {
  const sample = document.createElement('canvas');
  sample.width = 128;
  sample.height = 84;
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const bins = new Uint16Array(64);
  renderer.setFrameObserver(canvas => {
    ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
    const { data } = ctx.getImageData(0, 0, sample.width, sample.height);
    bins.fill(0);
    for (let i = 0; i < data.length; i += 4) {
      bins[(54 * data[i] + 183 * data[i + 1] + 19 * data[i + 2]) >> 10]++;
    }
    const peak = Math.max(1, ...bins);
    path.setAttribute('d', Array.from(bins, (n, i) => `M${i} 24V${24 - 23 * Math.sqrt(n / peak)}`).join(''));
  });
  return () => renderer.setFrameObserver(null);
}

export function ViewfinderMeters({ renderer }: { renderer: SimulatorRenderer }) {
  const histogram = useRef<SVGPathElement>(null);
  const { state: { parameters: p } } = useSimulator();
  useEffect(() => attachHistogram(renderer, histogram.current!), [renderer]);
  const stops = Math.log2(exposureScale(exposureValue(p.aperture, p.shutterSeconds, p.iso)));
  return (
    <div className="meters">
      <svg viewBox="0 0 64 24" role="img" aria-label="画面亮度直方图">
        <path stroke="currentColor" ref={histogram} />
      </svg>
      <div title="机位俯仰角" className={Math.abs(p.pose.pitchDeg) < 0.5 ? 'level' : ''}>
        ─ {p.pose.pitchDeg.toFixed(1)}° ─
      </div>
      <div title="相对参考曝光的档数">
        <div className="ev-scale"><i style={{ left: `${Math.min(100, Math.max(0, 50 + stops * 100 / 6))}%` }} /></div>
        {stops > 0 ? '+' : ''}{stops.toFixed(1)} EV
      </div>
    </div>
  );
}
