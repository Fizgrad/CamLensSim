// World units are metres. Buffer layout matches the worker's 32-byte nodes.
struct Node { lo: vec3f, hx: f32, hyz: vec2f, right: u32, flags: u32 }
struct Vertex { normal: vec3f, tint: u32, uv: vec2f, material: u32, pad: u32 }
struct Surface {
  base: vec4f, emission: vec4f, properties: vec4f, rowX: vec4f, rowY: vec4f,
  normalX: vec4f, normalY: vec4f, roughX: vec4f, roughY: vec4f, finish: vec4f
}
struct Light { center: vec4f, power: vec4f, axis: vec4f, u: vec4f, v: vec4f }
struct Camera {
  world: mat4x4f, inverseProjection: mat4x4f,
  frame: vec4u, lens: vec4f, sun: vec4f, sunlight: vec4f, env: vec4f
}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage,read> nodes: array<Node>;
@group(0) @binding(2) var<storage,read> indices: array<u32>;
@group(0) @binding(3) var<storage,read> positions: array<vec4f>;
@group(0) @binding(4) var<storage,read> vertices: array<Vertex>;
@group(0) @binding(5) var<storage,read> surfaces: array<Surface>;
@group(0) @binding(6) var<storage,read> lights: array<Light>;
@group(0) @binding(7) var<storage,read> sky: array<vec4f>;
@group(0) @binding(8) var<storage,read_write> film: array<vec4f>;
@group(0) @binding(9) var atlas: texture_2d_array<f32>;
@group(0) @binding(10) var bilinear: sampler;

@group(0) @binding(11) var details: texture_2d_array<f32>;

const PI = 3.14159265;
var<private> state: u32;
fn rand() -> f32 {
  state = state*747796405u+2891336453u;
  let x = ((state >> ((state >> 28u)+4u)) ^ state)*277803737u;
  return f32(((x >> 22u)^x) >> 8u)/16777216.;
}
fn disk() -> vec2f {
  let a = 2.*PI*rand();
  return sqrt(rand())*vec2f(cos(a),sin(a));
}
fn basis(n: vec3f) -> mat3x3f {
  let u = normalize(cross(n,select(vec3f(0,1,0),vec3f(1,0,0),abs(n.y)>.95)));
  return mat3x3f(u,cross(n,u),n);
}
fn background(d: vec3f, primary: bool) -> vec3f {
  let dim = vec2u(camera.env.xy);
  let uv = vec2f(atan2(d.z,d.x)/(2.*PI),asin(clamp(d.y,-1.,1.))/PI)+.5;
  let xy = min(vec2u(uv*camera.env.xy),dim-1u);
  let offset = select(0u,dim.x*dim.y,primary);
  return sky[offset+xy.y*dim.x+xy.x].rgb;
}
struct Hit { t:f32, tri:u32, bary:vec3f, texel:vec4f }
fn intersect(o:vec3f,d:vec3f,limit:f32,shadow:bool) -> Hit {
  var hit: Hit;
  hit.t = limit;
  let inverse = 1./select(d,vec3f(1e-18),abs(d)<vec3f(1e-18));
  var stack: array<u32,48>;
  var top = 0u;
  var idx = 0u;
  loop {
    let node = nodes[idx];
    let a = (node.lo-o)*inverse;
    let b = (vec3f(node.hx,node.hyz)-o)*inverse;
    let lo = min(a,b);
    let hi = max(a,b);
    if (max(max(lo.x,lo.y),max(lo.z,0.)) <= min(min(hi.x,hi.y),min(hi.z,hit.t))) {
      if ((node.flags >> 16u)==0u) {
        let positive = d[node.flags] >= 0.;
        stack[top] = idx + select(1u,node.right,positive);
        top++;
        idx += select(node.right,1u,positive);
        continue;
      }
      let end = (node.right+(node.flags & 65535u))*3u;
      for (var k=node.right*3u; k<end; k+=3u) {
        let i = indices[k];
        let j = indices[k+1u];
        let l = indices[k+2u];
        let p = positions[i].xyz;
        let e1 = positions[j].xyz-p;
        let e2 = positions[l].xyz-p;
        let h = cross(d,e2);
        let det = dot(e1,h);
        if (abs(det)<1e-13) { continue; }
        let s = o-p;
        let u = dot(s,h)/det;
        let q = cross(s,e1);
        let v = dot(d,q)/det;
        let t = dot(e2,q)/det;
        if (u<0. || v<0. || u+v>1. || t<.00001 || t>=hit.t) { continue; }
        let m = surfaces[vertices[i].material];
        if (shadow && (m.rowX.w==0. || m.properties.z>.5)) { continue; }
        if (det*m.rowY.w<0. && m.properties.z==0.) { continue; }
        let w = 1.-u-v;
        var texel = vec4f(1.);
        if (m.base.w>=0. && (!shadow || m.properties.w>0.)) {
          let uv = vec3f(vertices[i].uv*w + vertices[j].uv*u + vertices[l].uv*v,1.);
          texel = textureSampleLevel(atlas,bilinear,vec2f(dot(uv,m.rowX.xyz),dot(uv,m.rowY.xyz)),i32(m.base.w),0.);
          if (texel.a<m.properties.w) { continue; }
        }
        hit = Hit(t,k,vec3f(w,u,v),texel);
        if (shadow) { return hit; }
      }
    }
    if (top==0u) { break; }
    top--;
    idx = stack[top];
  }
  return hit;
}
// Estimate the projected texel footprint without screen-space derivatives.
// Grazing angles cover more lake surface and need a coarser normal mip.
fn footprint(hit: Hit, uvArea: f32, distance:f32, cosine:f32) -> f32 {
  let p = positions[indices[hit.tri]].xyz;
  let e1 = positions[indices[hit.tri+1u]].xyz-p;
  let e2 = positions[indices[hit.tri+2u]].xyz-p;
  let area = max(length(cross(e1,e2)),1e-14);
  let pixel = 2.*distance*camera.inverseProjection[1].y/f32(camera.frame.y);
  return pixel*pixel*abs(uvArea)*f32(textureDimensions(details).x)*f32(textureDimensions(details).y)
    /(area*max(.015,cosine));
}
fn detail(uv: vec3f, x: vec4f, y: vec4f, footprint2:f32) -> vec3f {
  let lod = .5*log2(max(1.,footprint2*abs(x.x*y.y-x.y*y.x)));
  return textureSampleLevel(details,bilinear,vec2f(dot(uv,x.xyz),dot(uv,y.xyz)),i32(x.w),lod).rgb;
}

// Derive a tangent frame only at accepted hits, including mirrored UV islands.
fn mappedNormal(hit: Hit, n: vec3f, uv: vec3f, m: Surface, a: Vertex, b: Vertex, c: Vertex, footprint2:f32) -> vec3f {
  if (m.normalX.w < 0.) { return n; }
  let du = b.uv-a.uv;
  let dv = c.uv-a.uv;
  let det = du.x*dv.y-du.y*dv.x;
  if (abs(det)<1e-12) { return n; }
  let p = positions[indices[hit.tri]].xyz;
  let e1 = positions[indices[hit.tri+1u]].xyz-p;
  let e2 = positions[indices[hit.tri+2u]].xyz-p;
  let t = (e1*dv.y-e2*du.y)*sign(det);
  let tangent = t-n*dot(n,t);
  if (dot(tangent,tangent)<1e-18) { return n; }
  let x = normalize(tangent);
  let y = cross(n,x)*sign(dot(cross(n,x),e2*du.x-e1*dv.x)*det);
  let tex = detail(uv,m.normalX,m.normalY,footprint2)*2.-1.;
  return normalize(x*tex.x*m.normalY.w+y*tex.y*m.roughY.w+n*max(.001,tex.z));
}

fn schlick(f0:vec3f, cosine:f32) -> vec3f {
  return mix(f0,vec3f(1.),pow(clamp(1.-cosine,0.,1.),5.));
}

// Trowbridge-Reitz distribution with height-correlated Smith visibility.
fn ggx(alpha:f32, nh:f32, nv:f32, nl:f32) -> f32 {
  let a2 = alpha*alpha;
  let denom = (1.-nh*nh)+nh*nh*a2;
  let vis = nl*sqrt(a2+(1.-a2)*nv*nv)+nv*sqrt(a2+(1.-a2)*nl*nl);
  return a2/(2.*PI*denom*denom*max(vis,1e-6));
}

// Sample visible GGX normals by projecting a disk onto the stretched hemisphere.
fn microfacet(n:vec3f, view:vec3f, alpha:f32, xy:vec2f) -> vec3f {
  let frame = basis(n);
  let stretch = vec3f(alpha,alpha,1.);
  let v = normalize(stretch*(transpose(frame)*view));
  let t = select(vec3f(1,0,0),vec3f(-v.y,v.x,0.)*inverseSqrt(max(1e-12,dot(v.xy,v.xy))),dot(v.xy,v.xy)>1e-12);
  let y = mix(sqrt(max(0.,1.-xy.x*xy.x)),xy.y,.5+.5*v.z);
  let h = t*xy.x+cross(v,t)*y+v*sqrt(max(0.,1.-xy.x*xy.x-y*y));
  return frame*normalize(stretch*vec3f(h.xy,max(0.,h.z)));
}

struct Shading {
  view:vec3f, f0:vec3f, diffuse:vec3f, alpha:f32, coat:f32, coatAlpha:f32
}
fn direct(p:vec3f, n:vec3f, toward:vec3f, energy:vec3f, limit:f32, s:Shading) -> vec3f {
  let nl = dot(n,toward);
  if (nl<=0. || all(energy<=vec3f(0.))) {return vec3f(0.);}
  if (intersect(p,toward,limit,true).t<limit) {return vec3f(0.);}
  let h = normalize(s.view+toward);
  let nh = clamp(dot(n,h),0.,1.);
  let nv = max(.0001,dot(n,s.view));
  let vh = dot(s.view,h);
  let f = schlick(s.f0,vh);
  let coat = s.coat*schlick(vec3f(.04),vh).x;
  let brdf = (1.-f)*s.diffuse/PI + f*ggx(s.alpha,nh,nv,nl);
  return energy*nl*(brdf*(1.-coat)+vec3f(coat*ggx(s.coatAlpha,nh,nv,nl)));
}
fn radiance(origin:vec3f, direction:vec3f) -> vec3f {
  var o = origin;
  var d = direction;
  var total = vec3f(0.);
  var weight = vec3f(1.);
  var distanceTravelled = 0.;
  // Regularize sharp indirect glints after a diffuse event. Camera rays
  // and uninterrupted mirror/glass chains keep the original highlight.
  var minAlpha = .006;
  for (var bounce=0;bounce<8;bounce++) {
    let hit = intersect(o,d,1e19,false);
    if (hit.t>=1e19) {
      let intensity = select(camera.env.z,1.,bounce==0);
      total += weight*background(d,bounce==0)*intensity;
      if (bounce==0 && dot(d,camera.sun.xyz)>camera.sun.w) {
        total += weight*camera.sunlight.rgb*camera.sunlight.w;
      }
      break;
    }
    let a = vertices[indices[hit.tri]];
    let b = vertices[indices[hit.tri+1u]];
    let c = vertices[indices[hit.tri+2u]];
    let m = surfaces[a.material];
    let w = hit.bary;
    let normal = normalize(a.normal*w.x+b.normal*w.y+c.normal*w.z);
    let front = dot(normal,d)<0.;
    let uv = vec3f(a.uv*w.x+b.uv*w.y+c.uv*w.z,1.);
    distanceTravelled += hit.t;
    var footprint2 = 0.;
    if (m.normalX.w>=0. || m.roughX.w>=0.) {
      let u = b.uv-a.uv;
      let v = c.uv-a.uv;
      footprint2 = footprint(hit,u.x*v.y-u.y*v.x,distanceTravelled,abs(dot(normal,d)));
    }
    let mapped = mappedNormal(hit,normal,uv,m,a,b,c,footprint2);
    let oriented = select(-normal,normal,front);
    let candidate = select(-mapped,mapped,front);
    let n = select(oriented,candidate,dot(candidate,d)<-.0001);
    var rough = m.properties.x;
    if (m.roughX.w>=0.) { rough *= detail(uv,m.roughX,m.roughY,footprint2).g; }
    let tint = unpack4x8unorm(a.tint)*w.x+unpack4x8unorm(b.tint)*w.y+unpack4x8unorm(c.tint)*w.z;
    let base = m.base.rgb * hit.texel.rgb * tint.rgb;
    let point = o+d*hit.t;
    let eps = max(.00003,hit.t*.000002);
    o = point+oriented*eps;
    total += weight*m.emission.rgb*mix(vec3f(1.),hit.texel.rgb,m.finish.w);
    let ior = m.emission.w;
    let r = (ior-1.)/(ior+1.);
    let metal = m.properties.y;
    let f0 = mix(vec3f(r*r*m.finish.x),base,metal);
    let spec = mix(schlick(vec3f(r*r*m.finish.x),-dot(n,d)).x,1.,metal);
    let diff = (1.-spec)*(1.-m.properties.z);
    let shading = Shading(-d,f0,base*(1.-metal)*(1.-m.properties.z),
      max(minAlpha,rough*rough),m.finish.y,max(minAlpha,m.finish.z*m.finish.z));
    {
      let sunlight = normalize(camera.sun.xyz+basis(camera.sun.xyz)*vec3f(disk()*camera.lens.w,0.));
      var irradiance = direct(o,n,sunlight,camera.sunlight.rgb,1e19,shading);
      if (camera.env.w>0.) {
        let light = lights[u32(rand()*camera.env.w)];
        let delta = light.center.xyz-o + light.u.xyz*(rand()-.5)+light.v.xyz*(rand()-.5);
        let distance = length(delta);
        let ray = delta/distance;
        let facing = dot(light.axis.xyz,-ray);
        var factor = 1.;
        if (light.center.w==1.) { factor = max(0.,facing)*light.power.w; }
        if (light.center.w==2.) { factor = smoothstep(light.axis.w,light.u.w,facing); }
        let flux = light.power.rgb*factor*camera.env.w/max(.0001,distance*distance);
        irradiance += direct(o,n,ray,flux,distance-.0001,shading);
      }
      total += weight*irradiance;
    }
    let choice = rand();
    let xy = disk();
    let diffuse = basis(n)*vec3f(xy,sqrt(max(0.,1.-dot(xy,xy))));
    if (choice<spec) {
      let halfVector = microfacet(n,-d,shading.alpha,xy);
      let nv = max(.0001,-dot(n,d));
      let f = schlick(f0,-dot(d,halfVector));
      d = reflect(d,halfVector);
      let nl = dot(n,d);
      if (nl<=0.) { break; }
      let a2 = shading.alpha*shading.alpha;
      let gv = sqrt(a2+(1.-a2)*nv*nv);
      let gl = sqrt(a2+(1.-a2)*nl*nl);
      weight *= f*(nl*(nv+gv)/(nl*gv+nv*gl))/spec;
    } else if (choice<spec+diff) {
      minAlpha = .18;
      d = diffuse;
      weight *= base;
    } else {
      let transmitted = refract(d,n,select(ior,1./ior,front));
      if (dot(transmitted,transmitted)>.01) {
        d = transmitted;
        o = point-oriented*eps;
        if (front) {weight *= base;}
      } else {d = reflect(d,n);}
    }
    if (bounce>=2) {
      let survive = clamp(max(weight.x,max(weight.y,weight.z)),.08,.95);
      if (rand()>survive) { break; }
      weight /= survive;
    }
  }
  return total;
}
@compute @workgroup_size(8,8)
fn trace(@builtin(global_invocation_id) id: vec3u) {
  let pixel = id.xy+vec2u(0,camera.frame.w);
  if (any(pixel>=camera.frame.xy)) {return;}
  let i = pixel.y*camera.frame.x+pixel.x;
  state = i ^ ((camera.frame.z+1u)*2654435769u);
  // Independent per-pixel shifts preserve stratification across progressive samples.
  let pathSeed = state;
  state = i;
  let sampleIndex = f32(camera.frame.z);
  let jitter = fract(vec2f(rand(),rand())+sampleIndex*vec2f(.754877666,.569840291));
  let pupil = fract(vec2f(rand(),rand())+sampleIndex*vec2f(.618033989,.414213562));
  state = pathSeed;
  let uv = (vec2f(pixel)+jitter)/vec2f(camera.frame.xy);
  let near = camera.inverseProjection*vec4f(uv*2.-1.,-1.,1.);
  let view = near.xyz/near.w;
  let focus = view*(camera.lens.x/-view.z);
  let blades = camera.lens.z;
  let a = floor(pupil.x*blades)*(2.*PI/blades);
  let b = a+2.*PI/blades;
  let aperture = mix(vec2f(cos(a),sin(a)),vec2f(cos(b),sin(b)),fract(pupil.x*blades))*sqrt(pupil.y)*camera.lens.y;
  let lens = vec3f(aperture,0.);
  let dir = normalize(focus-lens);
  let origin = camera.world*vec4f(lens+dir*(view.z/dir.z),1.);
  let color = radiance(origin.xyz,(camera.world*vec4f(dir,0.)).xyz);
  var value = color;
  if (camera.frame.z>0u) {value = mix(film[i].rgb,color,1./f32(camera.frame.z+1u));}
  film[i]=vec4f(value,1.);
}
