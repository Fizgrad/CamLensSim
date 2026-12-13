import * as THREE from 'three';
import asset from './assets/portrait-head.json';

/** Decode local CC0 anatomical mesh; no network or asynchronous model loading. */
export function anatomicalHead() {
  const decode = (value: string) => {
    const bytes = Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
    return new DataView(bytes.buffer);
  };
  const packed = decode(asset.positions), packedIndices = decode(asset.indices);
  const positions = new Float32Array(asset.vertices * 3), uv = new Float32Array(asset.vertices * 2);
  const colors = new Float32Array(asset.vertices * 3), indices = new Uint16Array(asset.triangles * 3);
  const base = new THREE.Color('#e6b29f'), blush = new THREE.Color('#e16f76'), noseTip = new THREE.Color('#dd8f7f'), lips = new THREE.Color('#bc505f'), shadow = new THREE.Color('#985e57');
  for (let i = 0; i < positions.length; i++) positions[i] = packed.getInt16(i * 2, true) * asset.quantization;
  for (let i = 0; i < indices.length; i++) indices[i] = packedIndices.getUint16(i * 2, true);
  const color = new THREE.Color(), mouth = new THREE.Color('#853737');
  const highlight = new THREE.Color('#f2c9b2');
  for (let i = 0; i < asset.vertices; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    uv[i * 2] = Math.atan2(x, z) / (Math.PI * 2) + 0.5;
    uv[i * 2 + 1] = (y + 0.11) / 0.24;
    const front = THREE.MathUtils.smoothstep(z, 0.03, 0.07);
    const cheek = Math.exp(-(((Math.abs(x) - 0.037) / 0.024) ** 2) - ((y + 0.004) / 0.018) ** 2) * front;
    const nose = Math.exp(-((x / 0.011) ** 2) - ((y + 0.010) / 0.011) ** 2) * front;
    // Small soft-tissue adjustments, fading out before the ears and hairline.
    const lowerFace = THREE.MathUtils.smoothstep(z, -0.008, 0.041)
      * Math.exp(-(((y + 0.046) / 0.033) ** 2));
    const chin = Math.exp(-((x / 0.029) ** 2) - ((y + 0.077) / 0.016) ** 2) * front;
    positions[i * 3] *= 1 - 0.049 * lowerFace - 0.054 * nose;
    positions[i * 3 + 1] += 0.003 * chin + 0.0009 * cheek;
    positions[i * 3 + 2] -= 0.0013 * nose + 0.0012 * chin;
    // Keep the anatomical mesh's own vermilion roll and philtrum. Lift both
    // corners together with the surrounding cheek for a relaxed expression.
    const u = Math.abs(x) / 0.022;
    const smile = Math.exp(-(((u - 1) / 0.55) ** 2) - ((y + 0.043) / 0.014) ** 2) * front;
    positions[i * 3 + 1] += (0.0054 + x * 0.010) * smile;
    positions[i * 3 + 2] += 0.0021 * cheek - 0.0012 * smile;
    const line = y + 0.043 - 0.0009 * Math.sin(Math.min(u, 1) * Math.PI);
    const bow = Math.exp(-(((u - 0.29) / 0.22) ** 2));
    const thickness = (line > 0 ? 0.0056 + 0.0016 * bow : 0.008) * Math.max(0, 1 - u ** 2);
    const lip = (1 - THREE.MathUtils.smoothstep(Math.abs(line), thickness * 0.67, thickness + 0.0015))
      * (1 - THREE.MathUtils.smoothstep(u, 0.82, 1.05)) * front;
    const lowerLip = Math.exp(-((x / 0.010) ** 2) - ((line + 0.0046) / 0.0023) ** 2) * lip;
    const bridge = Math.exp(-((x / 0.005) ** 2) - ((y - 0.007) / 0.019) ** 2) * front;
    const crease = Math.exp(-(((Math.abs(x) - 0.031) / 0.019) ** 2) - ((y - 0.026) / 0.012) ** 2) * front;
    const jaw = 1 - THREE.MathUtils.smoothstep(y, -0.081, -0.047);
    // Blend the cut neck of the source mesh inside the continuous neck loft.
    const join = (1 - THREE.MathUtils.smoothstep(y, -0.084, -0.049))
      * (1 - THREE.MathUtils.smoothstep(z, 0.012, 0.044));
    positions[i * 3] *= 1 - join * 0.62;
    positions[i * 3 + 2] *= 1 - join * 0.74;
    color.copy(base)
      .lerp(blush, cheek * 0.47)
      .lerp(noseTip, nose * 0.40)
      .lerp(lips, lip * (line > 0 ? 0.77 : 0.79))
      .lerp(mouth, lip * Math.exp(-((line / 0.0010) ** 2)) * 0.72)
      .lerp(shadow, crease * 0.43 + jaw * 0.22)
      .lerp(highlight, THREE.MathUtils.smoothstep(y, 0.035, 0.07) * 0.14 + lowerLip * 0.12 + bridge * 0.25);
    color.toArray(colors, i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}
