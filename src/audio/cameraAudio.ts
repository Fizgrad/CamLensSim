// Share one browser audio session across autofocus and shutter releases.
let context: AudioContext | undefined;

export function withCameraAudio(play: (audio: AudioContext) => void) {
  if (typeof window === 'undefined') return;
  const Audio = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Audio) return;
  try {
    if (!context || context.state === 'closed') context = new Audio();
    const audio = context;
    if (audio.state === 'running') play(audio);
    else void audio.resume().then(() => play(audio)).catch(() => {});
  } catch { /* Audio is optional even when the browser blocks playback. */ }
}
