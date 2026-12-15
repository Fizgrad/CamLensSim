// Normalized intersection of two circular stops. Their separation follows
// image height and falls as the iris closes. The long axis stays tangential.
// This is an optical approximation, not a prescription for a particular lens.
export const pupilGLSL = /* glsl */ `
  uniform vec4 pupilRect;
  uniform vec2 pupilShift;
  uniform float pupilOpening;
  uniform float pupilAspect;
  vec2 pupilOffset(vec2 uv) {
    vec2 field = 2.0*(uv*pupilRect.xy+pupilRect.zw)-1.0+pupilShift;
    vec2 sensor = vec2(pupilAspect,1.0);
    field *= sensor / length(sensor);
    return field * (0.56 * smoothstep(0.38,1.0,pupilOpening) * min(length(field),1.0));
  }
  float pupilRadius(vec2 dir,vec2 offset) {
    float d = abs(dot(dir,offset));
    return sqrt(1.0+d*d)-d;
  }
  float pupilArea(vec2 offset) {
    float d = length(offset);
    return 0.63661977237*((1.0+d*d)*atan(1.0,d)-d);
  }
  float irisRadius(vec2 dir,float sides) {
    if (sides < 3.0 || pupilOpening >= .9999) return 1.0;
    float sector = 6.28318530718/sides;
    float angle = mod(atan(dir.y,dir.x)+sector*.5,sector)-sector*.5;
    float polygon = cos(sector*.5)/max(.08,cos(angle));
    return mix(polygon,1.0,smoothstep(.30,1.0,pupilOpening));
  }
`;
