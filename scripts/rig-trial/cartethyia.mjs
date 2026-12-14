// Isolated rig trial. Keep the source actor and the site's asset cache intact.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const dir = process.argv[2] ?? join(tmpdir(), 'portrait-rig');
mkdirSync(dir, { recursive: true });
const input = readFileSync('models/prepared/cartethyia/actor.bin');
const start = input.readUInt32LE();
const { groups, vertices: n } = JSON.parse(input.toString('utf8', 4, start));
const bones = [];
function add(name, parent, x, y, z) {
  const index = bones.length;
  bones.push({ name, parent, position: [x, y, z] });
  return index;
}
const hips = add('Hips', -1, 0, -.65, -.075);
const spine = add('Spine', hips, 0, -.48, -.08);
const chest = add('Chest', spine, 0, -.32, -.085);
const neck = add('Neck', chest, 0, -.143, -.078);
const head = add('Head', neck, 0, -.075, -.057);
const limbs = {};
for (const s of [1, -1]) {
  const joint = (name, parent, x, y, z) => add(name + (s > 0 ? '_L' : '_R'), parent, s*x, y, z);
  const shoulder = joint('Shoulder', chest, .044, -.17, -.083);
  const arm = joint('UpperArm', shoulder, .144, -.194, -.084);
  const elbow = joint('LowerArm', arm, .321, -.322, -.084);
  const hand = joint('Hand', elbow, .478, -.426, -.077);
  const thigh = joint('UpperLeg', hips, .078, -.67, -.079);
  const knee = joint('LowerLeg', thigh, .088, -1.082, -.045);
  const foot = joint('Foot', knee, .103, -1.48, -.087);
  limbs[s] = { shoulder, arm, elbow, hand, thigh, knee, foot };
}
writeFileSync(join(dir, 'joints.json'), JSON.stringify(bones, null, 2));

const f32 = (offset, count) => new Float32Array(input.buffer, input.byteOffset + offset, count);
const pos = f32(start, 3*n), normal = f32(start+12*n, 3*n), uv = f32(start+24*n, 2*n);
const triangles = new Uint32Array(input.buffer, input.byteOffset+start+36*n);
const group = new Uint8Array(n);
groups.forEach(({start,count}, i) => {
  for (const k of triangles.subarray(start,start+count)) group[k] = i;
});
const geometry = new Float32Array(8*n);
for (let i = 0; i < n; i++) {
  geometry.set(pos.subarray(i*3,i*3+3), 8*i);
  geometry.set(normal.subarray(i*3,i*3+3), 8*i+3);
  geometry.set(uv.subarray(i*2,i*2+2), 8*i+6);
}
const smooth = (a,b,x) => {
  const t = Math.max(0, Math.min(1, (x-a)/(b-a)));
  return t*t*(3-2*t);
};
function blend(a,b,t) { return [[a,1-t],[b,t]]; }
function segmentDistance(i,j,p) {
  const a = bones[i].position, b = bones[j].position;
  const d = b.map((v,k) => v-a[k]);
  const t = Math.max(0, Math.min(1, d.reduce((v,x,k) => v+x*(p[k]-a[k]),0)/d.reduce((v,x)=>v+x*x,0)));
  return Math.hypot(...p.map((v,k) => v-a[k]-d[k]*t));
}
function procedural(p, g) {
  const [px,y,z] = p, x = Math.abs(px);
  const { shoulder, arm, elbow, hand, thigh, knee, foot } = limbs[px<0?-1:1];
  if (g === 6 || g === 7) return blend(chest,head,smooth(-.56,-.115,y));
  if (g === 4 || g === 5 || y > -.08 || (y > -.135 && x > .09)) return [[head,1]];
  if (y > -.15 && x < .09) return blend(neck,head,smooth(-.145,-.08,y));
  // The streamers start at the back of the sleeves. Continue the arm
  // field along the entire ribbon rather than pinning its tips to the legs.
  const ribbon = g === 0 && x > .18;
  const cuff = (g === 1 || g === 2) && x > .31 && y > -.56;
  const d1 = segmentDistance(arm,elbow,p), d2 = segmentDistance(elbow,hand,p);
  if (ribbon || cuff || (g === 9 && x > .44 && y > -.56) || Math.min(d1,d2) < .069 && x > .098) {
    if (x < .19) {
      const t = smooth(.111,.185,x);
      return [[chest,(1-t)*.18],[shoulder,(1-t)*.82],[arm,t]];
    }
    if (ribbon || (cuff && z < -.14)) {
      // Long fabric trails behind the elbow, not through the knees during flex.
      return blend(arm,elbow,smooth(.26,.38,x)*(1-smooth(.17,.32,-z)));
    }
    if (x > .405) return blend(elbow,hand,smooth(.451,.499,x));
    const t = smooth(.264,.378,x);
    const a = (1-t)/(.035+d1), b = t/(.035+d2);
    return blend(arm,elbow,b/(a+b));
  }
  if (y > -.235) return x > .06 ? blend(chest,shoulder,smooth(.06,.122,x)) : blend(chest,neck,smooth(-.205,-.15,y));
  if (y > -.435) return blend(spine,chest,smooth(-.435,-.29,y));
  if (y > -.65) return blend(hips,spine,smooth(-.64,-.435,y));
  if (y > -.94) return blend(hips,thigh,smooth(-.65,-.84,y));
  if (y > -1.27) return blend(thigh,knee,smooth(-1.026,-1.138,y));
  return blend(knee,foot,smooth(-1.426,-1.51,y));
}
function pack(label, auto) {
  const joints = new Uint16Array(n*4), weights = new Float32Array(n*4);
  const header = Buffer.from(JSON.stringify({ vertices:n, groups, bones }));
  const prefix = Buffer.alloc(4 + Math.ceil(header.length/4)*4, 32);
  prefix.writeUInt32LE(prefix.length);
  header.copy(prefix,4);
  let used = 0;
  for (let i=0;i<n;i++) {
    const p = Array.from(pos.subarray(3*i,3*i+3));
    let influences = procedural(p, group[i]);
    if (auto && group[i] === 9 && p[1] < -.145) {
      influences = bones.map((_,j) => [j,auto[i*bones.length+j]]);
      used++;
    }
    const top = influences.filter(([,w])=>w>0).sort((a,b)=>b[1]-a[1]).slice(0,4);
    const sum = top.reduce((v,[,w])=>v+w,0);
    if (!(sum>0) || (group[i]===4 && top[0][0]!==head)) throw Error('Invalid skin at '+i);
    top.forEach(([j,w],k)=>{joints[4*i+k]=j;weights[4*i+k]=w/sum;});
  }
  const bytes = a => Buffer.from(a.buffer,a.byteOffset,a.byteLength);
  writeFileSync(join(dir,label+'.bin'),Buffer.concat([prefix, ...[geometry,joints,weights,triangles].map(bytes)]));
  console.log(label, n, 'vertices,', used, 'auto weighted');
}
pack('B');
if (process.argv.includes('--auto')) {
  const data = readFileSync(join(dir,'auto.f32'));
  if (data.length !== 4*n*bones.length) throw Error('Unexpected Blender weight count');
  pack('A',new Float32Array(data.buffer,data.byteOffset,n*bones.length));
}
