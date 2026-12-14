import type { PoseLimits } from './camera';
import type { CameraParameters, CameraPose, LensPreset, SensorPreset, Vec3 } from './types';
import { minFocusMeters } from '../data/equipment';
import { workingImageDistanceMm } from '../optics/calculate';

export const portraitFrames = [
  { id: 'full', label: '全身' },
  { id: 'half', label: '半身' },
  { id: 'close', label: '特写' },
] as const;
export type PortraitFrame = typeof portraitFrames[number]['id'];

export function portraitFraming(
  frame: PortraitFrame,
  bounds: { min: Vec3; max: Vec3 },
  eyes: readonly Vec3[],
  parameters: CameraParameters,
  lens: LensPreset,
  sensor: SensorPreset,
  limits: PoseLimits,
): CameraPose | null {
  if (!eyes.length || lens.kind === 'fisheye' || parameters.tiltDeg !== 0) return null;
  const { min, max } = bounds;
  const eye = eyes[0];
  const faceX = eyes.reduce((sum, point) => sum + point.x, 0) / eyes.length;
  const bodyHeight = eye.y - min.y;
  const bottom = frame === 'full' ? min.y : eye.y - bodyHeight * (frame === 'half' ? 0.52 : 0.105);
  const headroom = frame === 'close' ? 0.88 : 0.84;
  const span = Math.max(
    (max.y - bottom) / sensor.heightMm,
    frame === 'full' ? (max.x - min.x) / sensor.widthMm : 0,
  ) / headroom;
  const centerX = frame === 'full' ? (max.x + min.x) / 2 : faceX;
  const centerY = (max.y + bottom) / 2;
  // Use the nearest extent for full-length photos. Tighter crops are sized
  // at the face plane so an arm or ornament ahead of it cannot shrink the face.
  const front = frame === 'full' ? Math.max(eye.z, max.z) : eye.z;
  const focal = parameters.focalLengthMm;
  const minFocus = Math.max(minFocusMeters(lens, focal) + 0.015, (front - eye.z) + 0.08);
  let distance = Math.max(minFocus, span * focal + front - eye.z);
  // Focus breathing modifies the field of view at the new focus distance.
  for (let step = 0; step < 8; step++) {
    const imageDistance = workingImageDistanceMm(focal, distance);
    distance = Math.max(minFocus, span * imageDistance + front - eye.z);
  }
  const imageDistance = workingImageDistanceMm(focal, distance);
  const scale = (distance + eye.z - front) / (2 * imageDistance);
  const pose = {
    x: centerX - parameters.shiftX * sensor.widthMm * scale,
    y: centerY - parameters.shiftY * sensor.heightMm * scale,
    z: eye.z + distance,
    yawDeg: 0,
    pitchDeg: 0,
  };
  if (pose.x < limits.minX || pose.x > limits.maxX || pose.y < limits.minY || pose.y > limits.maxY ||
      pose.z < limits.minZ || pose.z > limits.maxZ) return null;
  return pose;
}
