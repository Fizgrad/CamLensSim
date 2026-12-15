const length = 1.24;
export const period = 2 * Math.PI * Math.sqrt(length / 9.81);
export const swingAngle = (time: number) => .46 * Math.sin(time * 2 * Math.PI / period);
export function pendulumPosition(time: number) {
  const angle = swingAngle(time);
  return { x: length * Math.sin(angle), y: 2.39 - length * Math.cos(angle), z: .94 };
}

// Stratify both axes and permute the time strata independently of horizontal
// jitter, so a moving edge does not share the sensor's horizontal sweep.
export function exposureSamples(time: number | undefined, seconds: number, count = time === undefined ? 8 : 16) {
  const stride = count >= 64 ? 25 : count >= 32 ? 13 : count === 4 ? 3 : 5;
  const offset = (index: number) => ((index % count) + .5) / count - .5;
  return Array.from({length: count}, (_, i) => ({
    dx: offset(i), dy: offset(i * stride),
    time: time === undefined ? undefined : time + offset(i * 11) * seconds,
  }));
}
