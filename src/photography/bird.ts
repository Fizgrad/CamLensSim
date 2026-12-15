import type { CameraParameters, SensorPreset, LensPreset, Vec3 } from '../domain/types';
import type { PoseLimits } from '../domain/camera';
import { minFocusMeters } from '../data/equipment';
import { workingImageDistanceMm } from '../optics/calculate';

export function birdFraming(bounds: {min: Vec3; max: Vec3}, eye: Vec3, p: CameraParameters,
  sensor: SensorPreset, lens: LensPreset, limits: PoseLimits) {
  if (lens.kind === 'fisheye' || p.tiltDeg !== 0) return null;
  const { min, max } = bounds;
  const ratio = Math.max((max.x - min.x) / sensor.widthMm, (max.y - min.y) / sensor.heightMm) / 0.82;
  const near = Math.max(minFocusMeters(lens, p.focalLengthMm) + 0.02, max.z - eye.z + 0.08);
  let distance = Math.max(near, ratio * p.focalLengthMm);
  for (let i = 0; i < 10; i++) {
    distance = Math.max(near, ratio * workingImageDistanceMm(p.focalLengthMm, distance) + max.z - eye.z);
  }
  const scale = (distance + eye.z - max.z) / (2 * workingImageDistanceMm(p.focalLengthMm, distance));
  const x = (min.x + max.x) / 2 - p.shiftX * sensor.widthMm * scale;
  const y = (min.y + max.y) / 2 - p.shiftY * sensor.heightMm * scale;
  const z = eye.z + distance;
  if (z > limits.maxZ || z < limits.minZ || x < limits.minX || x > limits.maxX ||
    y < limits.minY || y > limits.maxY) return null;
  return { x, y, z, yawDeg: 0, pitchDeg: 0 };
}
