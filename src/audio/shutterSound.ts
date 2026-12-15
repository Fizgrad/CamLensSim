import { withCameraAudio } from './cameraAudio';

let shutter: AudioBuffer | undefined;

// A latch click, two curtain impacts and a quieter spring return. Build one
// short mono sample locally so the first shot never waits for a download.
function mechanicalShutter(audio: AudioContext) {
  const rate = audio.sampleRate;
  const buffer = audio.createBuffer(1, Math.ceil(rate * .21), rate);
  const samples = buffer.getChannelData(0);
  const strike = (offset: number, level: number, pitch: number, decay: number) => {
    const start = Math.round(offset * rate);
    let low = 0;
    for (let i = start; i < samples.length; i++) {
      const t = (i - start) / rate;
      const noise = Math.random() * 2 - 1;
      low += .24 * (noise - low);
      const phase = 2 * Math.PI * pitch * t;
      const impact = (noise - low) * Math.exp(-t / .0035);
      const body = .46 * Math.sin(phase) + .19 * Math.sin(phase * 2.31) + low;
      samples[i] += level * Math.min(1, t / .00045) * (impact + body * Math.exp(-t / decay));
    }
  };
  strike(0, .20, 1650, .005);
  strike(.009, .48, 340, .016);
  strike(.025, .16, 890, .008);
  strike(.072, .40, 245, .020);
  strike(.087, .17, 680, .012);
  strike(.113, .07, 1040, .009);
  return buffer;
}

export function playShutterSound() {
  withCameraAudio(audio => {
    const source = audio.createBufferSource();
    source.buffer = shutter ??= mechanicalShutter(audio);
    source.connect(audio.destination);
    source.onended = () => source.disconnect();
    source.start();
  });
}
