// Extract in scene-linear space. Each output texel covers four bilinear
// footprints. Clamp the sun before mip generation to avoid FP16 overflow.
export const glowShader = /* glsl */ `
  uniform sampler2D tColor;
  varying vec2 vUv;
  void main() {
    vec2 px = 1. / vec2(textureSize(tColor,0));
    vec3 sum = vec3(0.);
    for(int i=0;i<4;i++){
      vec2 p = vec2(float(i%2),float(i/2))*2.-1.;
      vec3 c = texture2D(tColor,(4.*gl_FragCoord.xy+p)*px).rgb;
      if(any(isnan(c))) continue;
      c = clamp(c,0.,16.);
      float peak = max(c.r,max(c.g,c.b));
      sum += c * smoothstep(1.,3.,peak);
    }
    gl_FragColor = vec4(sum*.25,1.);
  }
`;

export const photographicLight = /* glsl */ `
  uniform sampler2D tGlow;
  uniform bool opticalEffects;
  vec3 bloom(vec2 uv) {
    uv *= resolution / (4. * vec2(textureSize(tGlow,0)));
    return .016 * (textureLod(tGlow,uv,0.).rgb*.12 +
                   textureLod(tGlow,uv,1.).rgb*.23 +
                   textureLod(tGlow,uv,2.).rgb*.32 +
                   textureLod(tGlow,uv,3.).rgb*.33);
  }
  // Opposing offsets cancel the first-order slope of a flat surface.
  // Reject distant occluders and sky to avoid dirty silhouettes.
  float contact(vec2 uv, float d) {
    if (d >= farPlane) return 1.;
    vec2 dir = vec2(.96,.28);
    float sum = 0.;
    for (int i=0;i<4;i++) {
      vec2 offset = dir * (2. + float(i)*1.6) / resolution;
      vec2 dz = 1. - vec2(linearDepth(texture2D(tDepth,uv+offset).r),
                          linearDepth(texture2D(tDepth,uv-offset).r))/d;
      sum += smoothstep(.001,.013,dz.x+dz.y) *
             (1.-smoothstep(.025,.085,max(abs(dz.x),abs(dz.y))));
      dir = mat2(.7071,.7071,-.7071,.7071)*dir;
    }
    return 1.-.038*sum;
  }
`;

// Restrain hue loss in very bright coloured lights after the ACES shoulder.
// Offscreen linear targets (including DNG) never pass through this transform.
export const filmOutput = /* glsl */ `
  #ifdef TONE_MAPPING
    vec3 sceneRGB = max(gl_FragColor.rgb,vec3(0.));
    float peak = max(sceneRGB.r,max(sceneRGB.g,sceneRGB.b));
    vec3 mapped = toneMapping(sceneRGB);
    float shoulder = smoothstep(1.5,6.,peak*toneMappingExposure);
    vec3 hue = sceneRGB / max(.0001,peak);
    gl_FragColor.rgb = mix(mapped, hue*max(mapped.r,max(mapped.g,mapped.b)),.095*shoulder);
  #endif
  #include <colorspace_fragment>
`;
