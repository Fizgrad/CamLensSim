import { photographicLight, filmOutput } from './photographicLight';
import { pupilGLSL } from './pupil';
import { sensorNoiseShader } from './sensorNoiseShader';
import { sunlightComposite } from './sunlight';

/**
 * Physically motivated screen-space depth of field with optional tilt, fisheye
 * projection and annular (mirror lens) bokeh.
 *
 * The pipeline keeps the rendered frame in linear HDR, derives a signed
 * circle-of-confusion radius per pixel from the thin-lens model (combined with
 * the Airy diffraction spot), and gathers a polygonal aperture kernel. Sharp
 * pixels retain the full-resolution base. A separate premultiplied near layer
 * can cover that base, but deeper sources cannot blur over closer surfaces.
 * Hidden background is reconstructed from visible neighbours, not recovered.
 * Wide kernels gather from class-aware prefiltered levels so a fixed sample
 * count stays dense at any aperture.
 */

/**
 * Largest defocus radius in full-resolution pixels. Opening the aperture keeps
 * enlarging bokeh until a tenth of the frame width, so f/0.95 is clearly softer
 * than f/2 even with a close subject and a distant background.
 */
export function blurRadiusLimit(fullWidthPx: number): number {
  return Math.round(Math.min(400, Math.max(48, fullWidthPx * 0.1)));
}

const fullscreenVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** Signed sensor CoC diameter from the shared thin-lens plane coefficients. */
const cocFunction = /* glsl */ `
  uniform vec4 sensorRect;
  uniform float foregroundSoftness;
  vec2 sensorUV(vec2 uv) {
    return sensorRect.x > 0.0 ? uv * sensorRect.xy + sensorRect.zw : uv;
  }
  float signedCocDiameterMm(float depth, vec2 ndc) {
    // z/s - y*sin(alpha)/f = 1. Shift changes the sampled ray, not the focus plane.
    float inverseObjectM = depth == 1e20 ? 0.0 : 1.0 / max(depth, 0.001);
    float raySlopeY = (ndc.y + shiftY) * tan(vFovRad * 0.5);
    float geometric = (focalMm / aperture) * (imageDistanceMm / 1000.0)
      * (inverseFocusM - inverseObjectM - focusGradientPerM * raySlopeY);
    // Artistic foreground softness acts only on geometric defocus. Express
    // it in sensor units so diffraction and the focus plane stay unchanged.
    geometric *= 1.0 + foregroundSoftness * smoothstep(.003, .014, -geometric / sensorWidthMm);
    float signCoc = geometric < 0.0 ? -1.0 : 1.0;
    return signCoc * sqrt(geometric * geometric + diffractionMm * diffractionMm);
  }
  float displayRadius(float depth, vec2 ndc) {
    return .5 * signedCocDiameterMm(depth, ndc) * fullWidthPx / sensorWidthMm;
  }
`;

export const downsampleShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    uniform sampler2D tColor;
    uniform sampler2D blurRadii;
    uniform bool splitHighlights;
    ${sunlightComposite}
    uniform sampler2D tDepth;
    uniform float nearPlane, farPlane;
    uniform vec2 texel;
    varying vec2 vUv;
    float depthAt(vec2 uv) {
      float d = texture2D(tDepth, uv).r;
      return nearPlane * farPlane / (farPlane - d * (farPlane - nearPlane));
    }
    void main() {
      vec2 o = texel * 0.5;
      vec2 offsets[4];
      offsets[0] = vec2(-o.x, -o.y); offsets[1] = vec2(o.x, -o.y);
      offsets[2] = vec2(-o.x, o.y); offsets[3] = vec2(o.x, o.y);
      float nearest = min(min(depthAt(vUv + offsets[0]), depthAt(vUv + offsets[1])),
        min(depthAt(vUv + offsets[2]), depthAt(vUv + offsets[3])));
      vec3 sum = vec3(0.0); float weights = 0.0;
      for (int i = 0; i < 4; i++) {
        float weight = 1.0 - step(max(0.002, nearest * 0.01), abs(depthAt(vUv + offsets[i]) - nearest));
        sum += litColor(vUv + offsets[i]) * weight;
        weights += weight;
      }
      vec3 color = sum / max(weights,1.0);
      float peak = max(color.r,max(color.g,color.b));
      float split = 0.0;
      if (splitHighlights && peak>1.5) {
        float radius = abs(texture2D(blurRadii,vUv).r);
        // Exclude large luminous surfaces. Only isolated high-contrast
        // details warrant a separate scatter draw.
        vec2 stepUV = texel*min(radius*.65,24.0);
        vec3 around = .25*(texture2D(tColor,vUv+vec2(stepUV.x,0)).rgb+
          texture2D(tColor,vUv-vec2(stepUV.x,0)).rgb+
          texture2D(tColor,vUv+vec2(0,stepUV.y)).rgb+
          texture2D(tColor,vUv-vec2(0,stepUV.y)).rgb);
        float surround = max(around.r,max(around.g,around.b));
        float isolated = smoothstep(.12,.6,1.0-surround/peak);
        split = smoothstep(3.0,8.0,radius)*smoothstep(1.5,3.0,peak)*isolated*(1.0-1.0/peak);
      }
      float retained = max(1.0-split,1.0/65504.0);
      gl_FragColor = vec4(color*retained,(1.0-retained)/retained);
    }
  `,
};

export const cocShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDepth;
    uniform vec2 texel;
    uniform float nearPlane;
    uniform float farPlane;
    uniform float focalMm;
    uniform float aperture;
    uniform float inverseFocusM;
    uniform float sensorWidthMm;
    uniform float diffractionMm;
    uniform float fullWidthPx;
    uniform float focusGradientPerM;
    uniform float imageDistanceMm;
    uniform float shiftY;
    uniform float vFovRad;
    uniform float aspect;
    varying vec2 vUv;

    float linearDepth(float depth) {
      if (depth >= 1.0) return 1e20;
      return nearPlane * farPlane / (farPlane - depth * (farPlane - nearPlane));
    }

    ${cocFunction}

    void main() {
      vec2 o = texel * 0.5;
      float d0 = linearDepth(texture2D(tDepth, vUv + vec2(-o.x, -o.y)).r);
      float d1 = linearDepth(texture2D(tDepth, vUv + vec2(o.x, -o.y)).r);
      float d2 = linearDepth(texture2D(tDepth, vUv + vec2(-o.x, o.y)).r);
      float d3 = linearDepth(texture2D(tDepth, vUv + vec2(o.x, o.y)).r);
      float depth = min(min(d0, d1), min(d2, d3));
      vec2 ndc = sensorUV(vUv) * 2.0 - 1.0;
      float signedRadius = displayRadius(depth, ndc);
      gl_FragColor = vec4(clamp(signedRadius, -65504.0, 65504.0), min(depth, farPlane), 0.0, 1.0);
    }
  `,
};

/** Shared aperture support and area, in half-resolution pixels. */
const apertureFunctions = /* glsl */ `
    ${pupilGLSL}
    const float TWO_PI = 6.28318530718;
    /** 1 inside the aperture polygon / annulus, 0 outside. */
    float apertureMask(vec2 direction, float distancePx, float radiusPx, float sides, float ring) {
      if (radiusPx <= 0.001) return 1.0;
      if (ring > 0.5) {
        float rn = distancePx / radiusPx;
        float inner = smoothstep(0.26, 0.42, rn);
        float outer = 1.0 - smoothstep(0.9, 1.0, rn);
        return inner * outer;
      }
      float limit = radiusPx * irisRadius(-direction,sides);
      return 1.0 - smoothstep(limit - 0.65, limit + 0.65, distancePx);
    }


    float apertureAreaFraction(float sides, float ring) {
      // Approximate area of the smoothly feathered annulus, inner radius ~0.34.
      if (ring > 0.5) return 0.95 * 0.95 - 0.34 * 0.34;
      if (sides < 3.0) return 1.0;
      return mix(sides*sin(TWO_PI/sides)/TWO_PI,1.0,smoothstep(.30,1.0,pupilOpening));
    }
`;

/** Number of prefiltered levels built for each blur class (far and near). */
export const PREFILTER_LEVELS = 4;
/** Gathers stay within this many source texels so the fixed sample set is dense. */
const GATHER_TEXELS = 16;

/**
 * Class-aware prefiltered pyramid used by wide gathers. Each level averages
 * only the children of one blur class that are already defocused by at least
 * the level's footprint, so a sharp or near silhouette never bleeds into far
 * bokeh (and vice versa). Alpha stores class coverage; classSign is +1 for
 * far and -1 for near samples.
 */
export const prefilterShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    uniform sampler2D tSource;
    uniform sampler2D tCoc;
    uniform vec2 sourceTexel;
    uniform float threshold;
    uniform float classSign;
    varying vec2 vUv;
    void main() {
      vec3 sum = vec3(0.0), plain = vec3(0.0);
      float weights = 0.0;
      for (int i = 0; i < 4; i++) {
        vec2 corner = vec2(float(i - (i / 2) * 2), float(i / 2)) - 0.5;
        vec2 uv = vUv + corner * sourceTexel;
        // Conservative class test over the child's own footprint.
        float blur = 0.0;
        for (int a = 0; a < 4; a++) for (int b = 0; b < 4; b++) {
          vec2 offset = (vec2(float(a), float(b)) + 0.5) / 4.0 - 0.5;
          blur = max(blur, texture2D(tCoc, uv + offset * sourceTexel).r * classSign);
        }
        vec3 color = texture2D(tSource, uv).rgb;
        plain += color * 0.25;
        float weight = smoothstep(threshold * 0.5, threshold * 1.5, blur);
        sum += color * weight;
        weights += weight;
      }
      // Gathers skip texels that hold no sample of their class.
      gl_FragColor = vec4(weights > 0.001 ? sum / weights : plain, weights * 0.25);
    }
  `,
};

const prefilterFunctions = /* glsl */ `
    uniform sampler2D tPrefilter1, tPrefilter2, tPrefilter3, tPrefilter4;
    uniform vec2 prefilterTexels[4];
    uniform float filterDensity;
    float prefilterLevel(float gatherTexels) {
      return clamp(ceil(log2(max(gatherTexels, 1.0) / (filterDensity>0.0 ? filterDensity : ${GATHER_TEXELS.toFixed(1)}))), 0.0, 4.0);
    }
    /** Bilinear lookup that ignores neighbours holding no sample of the class. */
    vec4 blendCovered(vec4 a, vec4 b, vec4 c, vec4 d, vec2 fraction) {
      vec4 sum = vec4(0.0);
      float weights = 0.0, weight;
      weight = (1.0 - fraction.x) * (1.0 - fraction.y) * step(0.001, a.a); sum += a * weight; weights += weight;
      weight = fraction.x * (1.0 - fraction.y) * step(0.001, b.a); sum += b * weight; weights += weight;
      weight = (1.0 - fraction.x) * fraction.y * step(0.001, c.a); sum += c * weight; weights += weight;
      weight = fraction.x * fraction.y * step(0.001, d.a); sum += d * weight; weights += weight;
      return weights > 0.0 ? sum / weights : vec4(0.0);
    }
    #define CHAIN_LEVEL(SAMPLER, SIZE) \
      vec2 p = uv / SIZE - 0.5; \
      vec2 fraction = fract(p), base = (floor(p) + 0.5) * SIZE; \
      return blendCovered(texture2D(SAMPLER, base), texture2D(SAMPLER, base + vec2(SIZE.x, 0.0)), \
        texture2D(SAMPLER, base + vec2(0.0, SIZE.y)), texture2D(SAMPLER, base + SIZE), fraction);
    vec4 prefiltered(vec2 uv, float level) {
      if (level < 0.5) return vec4(texture2D(tHalfColor, (floor(uv / halfTexel) + 0.5) * halfTexel).rgb, 1.0);
      if (level < 1.5) { CHAIN_LEVEL(tPrefilter1, prefilterTexels[0].xy) }
      if (level < 2.5) { CHAIN_LEVEL(tPrefilter2, prefilterTexels[1].xy) }
      if (level < 3.5) { CHAIN_LEVEL(tPrefilter3, prefilterTexels[2].xy) }
      CHAIN_LEVEL(tPrefilter4, prefilterTexels[3].xy)
    }
`;

/** Conservative separable dilation of the near radius; no colors are dilated. */
export const nearRadiusShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    uniform sampler2D tInput;
    uniform vec2 direction;
    uniform float radiusLimit;
    uniform bool fromCoc;
    varying vec2 vUv;
    void main() {
      float radius = 0.0, spread = 0.0;
      float stride = length(direction * vec2(textureSize(tInput, 0)));
      // One pass reaches 28 source texels; a strided pass extends the range.
      for (int i = -28; i <= 28; i++) {
        if (abs(float(i)) > ceil(radiusLimit)) continue;
        vec2 uv = clamp(vUv + float(i) * direction, vec2(0.0), vec2(1.0));
        vec2 sampleRadius = texture2D(tInput, uv).rg;
        float value = fromCoc ? min(max(-sampleRadius.r * .5, 0.0), radiusLimit) : sampleRadius.r;
        radius = max(radius, value);
        // The second channel falls off with distance, independent of the
        // surface at the receiving pixel. It stays continuous across edges.
        spread = max(spread, (fromCoc ? value : sampleRadius.g) - abs(float(i)) * stride * .66);
      }
      gl_FragColor = vec4(radius, spread, 0.0, 1.0);
    }
  `,
};

/** Near colors and fractional coverage; RGB is premultiplied by alpha. */
export const foregroundShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    uniform sampler2D tHalfColor, tCoc, tNearRadius, tNearRadiusWide;
    uniform vec2 halfTexel;
    uniform float maxRadius, blades, annular;
    uniform int sampleCount;
    uniform vec2 diskSamples[64];
    varying vec2 vUv;
    ${apertureFunctions}
    ${prefilterFunctions}
    void main() {
      float near = texture2D(tNearRadius, vUv).r;
      // The wide pass only extends a radius that already reached the first limit.
      float wide = texture2D(tNearRadiusWide, vUv).r;
      float gather = wide > 28.0 ? max(near, wide) : near;
      if (gather < 0.6) { gl_FragColor = vec4(0.0); return; }
      vec2 centerInfo = texture2D(tCoc, vUv).rg;
      float centerDepth = centerInfo.g;
      float level = prefilterLevel(gather);
      vec3 sum = vec3(0.0);
      float weights = 0.0;
      vec2 pupil = annular>.5 ? vec2(0.0) : pupilOffset(vUv);
      float area = apertureAreaFraction(blades, annular)*pupilArea(pupil);
      for (int i = 0; i < 64; i++) {
        if (i >= sampleCount) break;
        float distancePx = length(diskSamples[i]) * gather;
        vec2 direction = normalize(diskSamples[i]);
        float stretch = pupilRadius(direction,pupil);
        vec2 uv = vUv + direction * distancePx * stretch * halfTexel;
        // Clamp-to-edge would invent repeated opaque foreground outside the frame.
        if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
        vec2 sampleInfo = texture2D(tCoc, uv).rg;
        if (sampleInfo.r >= -0.6) continue;
        // Two defocused surfaces on the near side can overlap. Rejecting
        // the second at its original depth boundary carves a sharp cutout.
        if (centerInfo.r > -1.8 && sampleInfo.g > centerDepth + max(0.002, centerDepth * 0.01)) continue;
        float sourceRadius = min(-sampleInfo.r, maxRadius) * 0.5;
        if (distancePx > sourceRadius) continue;
        float support = apertureMask(direction, distancePx, sourceRadius, blades, annular);
        // Normalize by each source kernel's area, not the number of accepted samples.
        float weight = support * stretch * stretch * gather * gather / (max(sourceRadius * sourceRadius, 0.25) * area);
        vec4 source = prefiltered(uv, level);
        // A prefiltered texel without any near sample must not tint the foreground.
        weight *= step(0.001, source.a);
        sum += source.rgb * weight;
        weights += weight;
      }
      float alpha = clamp(weights / float(sampleCount), 0.0, 1.0);
      vec3 color = sum / max(weights, 0.00001);
      gl_FragColor = vec4(color * alpha, alpha);
    }
  `,
};

export const bokehShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    uniform sampler2D tHalfColor;
    uniform sampler2D tCoc;
    uniform vec2 halfTexel;
    uniform float maxRadius;
    uniform int sampleCount;
    uniform vec2 diskSamples[64];
    uniform float blades;
    uniform float annular;
    varying vec2 vUv;

    ${apertureFunctions}
    ${prefilterFunctions}

    void main() {
      vec3 center = texture2D(tHalfColor, vUv).rgb;
      vec2 centerInfo = texture2D(tCoc, vUv).rg;
      float centerCoc = min(abs(centerInfo.r), maxRadius);
      if (centerCoc < 0.6) { gl_FragColor = vec4(center, 1.0); return; }
      bool reconstruct = centerInfo.r < -0.6;
      // Only reveal the background within this pixel's actual defocus disk.
      // A frame-wide search lets unrelated highlights lift opaque near surfaces.
      float gather = centerCoc * 0.5;
      float level = reconstruct ? 0.0 : prefilterLevel(gather);
      vec2 pupil = annular>.5 ? vec2(0.0) : pupilOffset(vUv);
      float weightSum = reconstruct ? 0.0 : 1.0-smoothstep(1.0,4.0,gather);
      vec3 sum = center*weightSum;
      vec3 surface = vec3(0.0);
      float surfaceWeight = 0.0;
      for (int i = 0; i < 64; i++) {
        if (i >= sampleCount) break;
        float radius = length(diskSamples[i]) * gather;
        vec2 direction = normalize(diskSamples[i]);
        float stretch = pupilRadius(direction,pupil);
        vec2 uv = vUv + direction * radius * stretch * halfTexel;
        if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
        vec2 sampleInfo = texture2D(tCoc, uv).rg;
        // The foreground is composited separately and must not contaminate the base.
        if (reconstruct) {
          // Look through the occluding layer, even when the next surface
          // is also in front of the focus plane. In opaque interiors keep a
          // filtered copy of the surface instead of falling back to a sharp texel.
          float tolerance = max(.002, centerInfo.g * .01);
          if (sampleInfo.g < centerInfo.g - tolerance) continue;
          if (sampleInfo.r < -.6 && sampleInfo.g <= centerInfo.g + tolerance) {
            float w = stretch * stretch * apertureMask(direction, radius, gather, blades, annular);
            surface += texture2D(tHalfColor, uv).rgb * w;
            surfaceWeight += w;
            continue;
          }
        } else if (sampleInfo.r < -.6) continue;
        float sampleCoc = min(abs(sampleInfo.r), maxRadius) * 0.5;
        float weight = reconstruct ? 1.0 : smoothstep(-0.5, 0.5, sampleCoc - radius);
        weight *= stretch*stretch;
        if (!reconstruct) weight *= apertureMask(direction, radius, sampleCoc, blades, annular);
        // The disk of a nearby feather may be tiny compared to the distant
        // leaves showing behind it. Filter the fill at the leaves' own scale.
        float sourceLevel = reconstruct && sampleInfo.r > 0.0
          ? prefilterLevel(sampleCoc) : level;
        vec4 source = prefiltered(uv, sourceLevel);
        weight *= step(0.001, source.a);
        sum += source.rgb * weight;
        weightSum += weight;
      }
      vec3 fallback = surfaceWeight > .00001 ? surface / surfaceWeight : center;
      gl_FragColor = vec4(weightSum > 0.00001 ? sum / weightSum : fallback, 1.0);
    }
  `,
};

// Smooth the finite aperture samples before adding isolated emitters. Keeping
// the foreground premultiplied filters silhouette coverage with its radiance.
export const defocusResolveShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    uniform sampler2D tInput, tCoc, tNearRadius, tNearRadiusWide;
    uniform vec2 axis;
    uniform float maxRadius;
    uniform bool foreground;
    varying vec2 vUv;
    void main() {
      vec4 center = texture2D(tInput, vUv);
      vec2 info = texture2D(tCoc, vUv).rg;
      float radius = min(abs(info.x), maxRadius) * .5;
      if (foreground) {
        vec2 wide = texture2D(tNearRadiusWide, vUv).rg;
        vec2 local = texture2D(tNearRadius, vUv).rg;
        radius = max(local.g, wide.g);
      }
      if (radius < 1.0) { gl_FragColor = center; return; }
      // A defocused silhouette behind focus covers the distant background
      // by its own projected disc. Find that smaller disc even when the
      // background kernel's first tap would skip over a thin feather.
      if (!foreground && info.x > 4.0) {
        float support = radius;
        for (float d = 1.0; d < 96.0; d *= 2.0) {
          if (d >= radius) break;
          for (int side = -1; side <= 1; side += 2) {
            float source = texture2D(tCoc, vUv + axis * (float(side) * d)).r * .5;
            if (source <= 1.0 || source >= radius) continue;
            float coverage = (1.0 - smoothstep(.65, 1.25, d / source))
                           * smoothstep(1.0, 2.0, source);
            support = min(support, mix(radius, source, coverage));
          }
        }
        radius = support;
      }
      // Keep the support within the extra 192 full-resolution pixels
      // reserved around each print tile (6 * .4 * 40 half pixels).
      float sigma = min(40.0, radius * (foreground ? .68 : .40));
      float stride = max(1.0, sigma * .4);
      vec4 sum = center;
      float total = 1.0;
      for (int i = -6; i <= 6; i++) {
        if (i == 0) continue;
        float d = round(float(i) * stride);
        if (abs(d) > 2.65 * sigma) continue;
        vec2 uv = vUv + axis * d;
        vec2 other = texture2D(tCoc, uv).rg;
        float w = exp(-.5 * d * d / (sigma * sigma));
        if (foreground) {
          // Keep the near layer off closer, focused occluders.
          if (info.x >= -.6 && other.x < -.6 && other.y > info.y * 1.01) continue;
        } else {
          // Suppress sharp samples, but allow differently blurred objects
          // behind the focus plane to blend across depth discontinuities.
          float source = other.x * sign(info.x) * .5;
          w *= smoothstep(.0, .65, source / radius);
          if (info.x > 0.0 && other.x < info.x) {
            w *= smoothstep(.9, 1.8, source)
               * (1.0 - smoothstep(.8, 1.2, abs(d) / max(source, .01)));
          }
        }
        sum += texture2D(tInput, uv) * w;
        total += w;
      }
      gl_FragColor = sum / total;
    }
  `,
};

// Build a coverage-weighted pyramid of the completed far layer. All near
// surfaces are holes, including hair and the petals in front of the subject.
export const FILL_LEVELS = 6;
export const backgroundFillShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D tBlur, tCoc;
    uniform vec2 fillOffset;
    void main() {
      ivec2 size = textureSize(tBlur, 0);
      ivec2 origin = (ivec2(gl_FragCoord.xy) - ivec2(fillOffset)) * 2;
      vec4 sum = vec4(0.0);
      for (int i = 0; i < 4; i++) {
        ivec2 p = clamp(origin + ivec2(i % 2, i / 2), ivec2(0), size - 1);
        float coverage = smoothstep(-1.8, -.55, texelFetch(tCoc, p, 0).r);
        sum += vec4(texelFetch(tBlur, p, 0).rgb, 1.0) * coverage;
      }
      gl_FragColor = sum * .25;
    }
  `,
};

// Fill exposed regions with the nearest reliable level. If the background
// is completely hidden, continue the filtered near colour through the hole.
export const behindForegroundShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D tBlur, tForeground, tCoc, tFill, tNearRadiusWide;
    uniform vec2 fillOffset;
    uniform float maxRadius;
    void main() {
      float coc = texture2D(tCoc, vUv).r;
      vec4 base = texture2D(tBlur, vUv);
      vec4 near = texture2D(tForeground, vUv);
      // Continue the fill across the edge, instead of switching layers at
      // the original silhouette. Leave unobscured focus detail untouched.
      float interior = smoothstep(.55, 1.8, -coc);
      float boundary = smoothstep(.10, .52, near.a);
      if (max(interior, boundary) < .001 || near.a >= .999) { gl_FragColor = base; return; }
      vec3 fallback = near.a > .001 && interior > .0 ? near.rgb / near.a : base.rgb;
      vec3 sum = vec3(0.0);
      float remaining = 1.0;
      float spread = texture2D(tNearRadiusWide, vUv).g;
      float last = log2(max(1.0, min(max(-coc, 2.0 * spread), maxRadius) * .375));
      last = min(last, ${FILL_LEVELS.toFixed(1)});
      vec2 uv = (gl_FragCoord.xy * .5 + fillOffset) / vec2(textureSize(tFill, 0));
      for (int i = 0; i <= ${FILL_LEVELS}; i++) {
        float level = min(last, max(0.0, last - 2.5) * boundary + float(i));
        vec4 v = textureLod(tFill, uv, level);
        float weight = smoothstep(.005, .32, v.a) * remaining;
        sum += v.rgb / max(v.a, .0001) * weight;
        remaining -= weight;
        if (remaining < .001 || level >= last) break;
      }
      vec3 fill = sum + fallback * remaining;
      gl_FragColor = vec4(mix(base.rgb, fill, max(interior, boundary)), 1.0);
    }
  `,
};

export const compositeShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    uniform sampler2D tColor;
    ${sunlightComposite}
    uniform sampler2D tBlur;
    uniform sampler2D tForeground, tCoc;
    uniform vec2 halfSize;
    uniform sampler2D tDepth;
    uniform vec2 resolution;
    uniform float nearPlane;
    uniform float farPlane;
    uniform float focalMm;
    uniform float aperture;
    uniform float inverseFocusM;
    uniform float sensorWidthMm;
    uniform float diffractionMm;
    uniform float fullWidthPx;
    uniform bool dofEnabled;
    uniform float vignetteAmount;
    ${sensorNoiseShader}
    uniform float focusGradientPerM;
    uniform float imageDistanceMm;
    uniform float shiftY;
    uniform float vFovRad;
    uniform float aspect;
    varying vec2 vUv;

    float linearDepth(float depth) {
      if (depth >= 1.0) return 1e20;
      return nearPlane * farPlane / (farPlane - depth * (farPlane - nearPlane));
    }

    ${cocFunction}

    ${photographicLight}
    // A 2x2 depth reduction keeps the nearest surface. A fine background
    // opening can therefore have no representative in the bilinear footprint.
    // Search only for those pixels, using the full-resolution CoC as a guide.
    vec3 recoverFar(vec2 uv, float minimum, vec3 fallback) {
      vec2 base = floor(uv * halfSize) + .5;
      for (int ring = 0; ring < 4; ring++) {
        float stepSize = exp2(float(ring));
        vec4 sum = vec4(0.0);
        for (int i = 0; i < 8; i++) {
          int j = i + (i >= 4 ? 1 : 0);
          vec2 offset = vec2(float(j % 3), float(j / 3)) - 1.0;
          vec2 p = (base + offset * stepSize) / halfSize;
          if (texture2D(tCoc,p).r < minimum) continue;
          float weight = 1.0 / dot(offset, offset);
          sum += vec4(texture2D(tBlur,p).rgb, 1.0) * weight;
        }
        if (sum.a > 0.0) return sum.rgb / sum.a;
      }
      return fallback;
    }

    vec4 layersAt(vec2 uv, float fullDepth, float signedRadius, inout vec3 blurred) {
      vec2 pixel = uv * halfSize - 0.5;
      vec2 start = floor(pixel), fraction = fract(pixel);
      vec4 sum = vec4(0.0); float weights = 0.0;
      vec4 farWeights = vec4(0.0);
      vec4 rimWeights = vec4(0.0);
      float minimum = min(48.0, signedRadius * .45);
      bool farPixel = signedRadius > 1.8;
      for (int i = 0; i < 4; i++) {
        vec2 corner = vec2(float(i - (i / 2) * 2), float(i / 2));
        vec2 sampleUv = (start + corner + 0.5) / halfSize;
        vec2 blend = mix(1.0 - fraction, fraction, corner);
        float weight = blend.x * blend.y;
        vec2 info = texture2D(tCoc, sampleUv).rg;
        if (farPixel) {
          if (info.r >= minimum) farWeights[i] = weight;
          // A softly defocused contour (e.g. a beak behind the eye) still
          // covers a fraction of the background. Never spread sharp texels.
          else if (info.g < fullDepth) rimWeights[i] = weight * smoothstep(1.8, 6.0, info.r);
        }
        if (signedRadius > -1.8 && info.g > fullDepth + max(0.002, fullDepth * 0.01)) continue;
        sum += texture2D(tForeground, sampleUv) * weight;
        weights += weight;
      }
      // Keep the hardware bilinear lookup in uniform regions.
      float support = dot(farWeights, vec4(1.0));
      if (farPixel && support < .99999) {
        float rim = dot(rimWeights, vec4(1.0));
        float coverage = min(.5, rim);
        vec4 taps = rimWeights * (coverage / max(rim, .0001));
        vec3 result = vec3(0.0);
        if (support < .0001) result = recoverFar(uv, minimum, blurred) * (1.0 - coverage);
        else taps += farWeights * ((1.0 - coverage) / support);
        for (int i = 0; i < 4; i++) {
          if (taps[i] <= 0.0) continue;
          vec2 corner = vec2(float(i % 2), float(i / 2));
          result += texture2D(tBlur, (start + corner + .5) / halfSize).rgb * taps[i];
        }
        blurred = result;
      }
      return sum / max(weights, 0.00001);
    }

    void main() {
      vec2 uv = vUv;
      vec3 sharp = litColor(uv);
      float depth = linearDepth(texture2D(tDepth, uv).r);
      if (opticalEffects) sharp *= contact(uv, depth);
      vec3 color = sharp;
      if (dofEnabled) {
        vec2 ndc = sensorUV(uv) * 2.0 - 1.0;
        float signedRadius = displayRadius(depth, ndc);
        float amount = smoothstep(0.55, 1.8, abs(signedRadius));
        vec3 blurred = texture2D(tBlur, uv).rgb;
        vec4 foreground = layersAt(uv, depth, signedRadius, blurred);
        color = mix(sharp, blurred, amount);
        color = color * (1.0 - foreground.a) + foreground.rgb;
      }

      if (opticalEffects) color += bloom(uv);
      vec2 centered = sensorUV(vUv) - 0.5;
      float radial = dot(centered, centered) * 2.0;
      color *= 1.0 - vignetteAmount * pow(clamp(radial, 0.0, 1.4), 1.35);

      color = applySensorNoise(color, sensorUV(vUv));

      gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
      ${filmOutput}
    }
  `,
};

// While the lens is moving, use a single depth-aware gather. Sample a
// coarser mip for large discs so the sparse taps don't turn into duplicates.
export const movingViewShader = {
  vertexShader: fullscreenVertex,
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D tColor, tDepth;
    uniform vec2 resolution;
    uniform float nearPlane, farPlane, focalMm, aperture, inverseFocusM;
    uniform float sensorWidthMm, diffractionMm, fullWidthPx, vignetteAmount;
    uniform float focusGradientPerM, imageDistanceMm, shiftY, vFovRad;
    uniform bool dofEnabled;
    ${cocFunction}
    uniform sampler2D previousColor, previousDepth, tSunlight;
    uniform bool sunlightEnabled;
    ${sensorNoiseShader}
    uniform mat4 reprojection;
    uniform bool historyValid;
    float distanceAt(vec2 uv) {
      float d = texture2D(tDepth,uv).r;
      return nearPlane * farPlane / (farPlane - d * (farPlane - nearPlane));
    }
    void main() {
      float d = distanceAt(vUv);
      float radius = dofEnabled ? displayRadius(d, vUv * 2. - 1.) : 0.;
      float r = min(abs(radius), .06 * fullWidthPx);
      vec3 c = textureLod(tColor, vUv, 0.).rgb;
      if (historyValid && r < .6) {
        vec4 prev = reprojection * vec4(vec3(vUv,texture2D(tDepth,vUv).r)*2.-1.,1.);
        vec3 p = prev.xyz/prev.w*.5+.5;
        if (prev.w > 0. && all(lessThan(abs(p-.5),vec3(.5)))) {
          float z = texture2D(previousDepth,p.xy).r;
          float relativeError = abs(z-p.z)/max(1.-p.z, .00001);
          vec3 old = textureLod(previousColor,p.xy,0.).rgb;
          vec3 range = .02 + .32*c;
          c = mix(c,clamp(old,c-range,c+range),.4*(1.-smoothstep(.001,.01,relativeError)));
        }
      }
      if (r > .6) {
        float lod = clamp(log2(r * resolution.x / fullWidthPx) - 2., 0., 4.);
        vec2 dir = vec2(1.,0.);
        vec4 sum = vec4(c, 1.);
        for (int i=0; i<12; ++i) {
          vec2 uv = vUv + dir * sqrt((float(i)+.5)/12.) * r / fullWidthPx
                           * vec2(1.,resolution.x/resolution.y);
          float w = radius < 0. ? 1. : smoothstep(.94, .995, distanceAt(uv)/d);
          sum += vec4(textureLod(tColor,uv,lod).rgb, 1.) * w;
          dir = mat2(-.737369,.67549,-.67549,-.737369) * dir;
        }
        c = mix(c, sum.rgb/sum.a, smoothstep(.6,1.8,r));
      }
      if (sunlightEnabled) {
        vec4 light = texture2D(tSunlight,vUv);
        c = c * light.a + light.rgb;
      }
      vec2 p = vUv - .5;
      c *= 1. - vignetteAmount * pow(dot(p,p)*2.,1.35);
      gl_FragColor = vec4(max(applySensorNoise(c,vUv), vec3(0.)), 1.);
      ${filmOutput}
    }
  `,
};
