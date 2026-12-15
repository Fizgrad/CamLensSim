import { withCameraAudio } from './cameraAudio';

let lastPlayed = -Infinity;

/** A short camera-style double beep, generated locally after a user gesture. */
export function playFocusSound() {
  withCameraAudio(audio => {
    if (audio.state !== 'running' || audio.currentTime - lastPlayed < 0.18) return;
    lastPlayed = audio.currentTime;
    for (const offset of [0, 0.085]) {
      const oscillator = audio.createOscillator(), gain = audio.createGain();
      const start = audio.currentTime + offset;
      oscillator.type = 'sine'; oscillator.frequency.value = 1760;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.055, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.055);
      oscillator.connect(gain); gain.connect(audio.destination);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(start); oscillator.stop(start + 0.065);
    }
  });
}
