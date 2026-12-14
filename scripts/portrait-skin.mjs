import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Proxy material groups, then shoulder, elbow, wrist in eye-relative metres.
// Left/right are anatomical. Both sides of each supplied rest mesh are symmetric.
const profiles = {
  cartethyia: [[9], [.144,-.194,-.084], [.321,-.322,-.084], [.478,-.426,-.077]],
  chisa: [[3,4], [.149,-.192,-.071], [.265,-.351,-.044], [.324,-.511,.032]],
  denia: [[4], [.143,-.202,-.066], [.311,-.324,-.066], [.461,-.438,-.066]],
  elysia: [[3], [.141,-.196,-.081], [.292,-.325,-.081], [.428,-.432,-.081]],
  jahoda: [[4,5], [.147,-.209,-.106], [.306,-.347,-.107], [.454,-.482,-.098]],
  lynae: [[2,4], [.142,-.19,-.076], [.25,-.39,-.046], [.321,-.544,.055]],
  maid: [[1], [.148,-.199,-.086], [.336,-.353,-.089], [.504,-.472,-.093]],
  phoebe: [[3,5], [.138,-.194,-.075], [.311,-.329,-.073], [.462,-.442,-.065]],
  phrolova: [[0,2], [.138,-.193,-.08], [.304,-.331,-.08], [.453,-.459,-.065]],
  summer: [[4,5,6], [.151,-.18,-.086], [.343,-.305,-.09], [.504,-.427,-.09]],
};

export function skeleton(id) {
  const [body, upper, lower, wrist] = profiles[id];
  const bones = [];
  function add(name, parent, ...position) {
    return bones.push({ name, parent, position })-1;
  }
  const z = upper[2];
  const hips = add('Hips',-1,0,-.65,z);
  const spine = add('Spine',hips,0,-.48,z);
  const chest = add('Chest',spine,0,-.32,z);
  const neck = add('Neck',chest,0,upper[1]+.051,z);
  const head = add('Head',neck,0,-.075,z*.72);
  const limbs = {};
  for (const side of [1,-1]) {
    const joint = (name,parent,x,y,z) => add(name+(side>0?'_L':'_R'),parent,side*x,y,z);
    const shoulder = joint('Shoulder',chest,.044,upper[1]+.024,z);
    const arm = joint('UpperArm',shoulder,...upper);
    const elbow = joint('LowerArm',arm,...lower);
    const hand = joint('Hand',elbow,...wrist);
    const thigh = joint('UpperLeg',hips,.078,-.67,z);
    const knee = joint('LowerLeg',thigh,.088,-1.082,z+.034);
    const foot = joint('Foot',knee,.103,-1.48,z-.008);
    limbs[side] = {shoulder,arm,elbow,hand,thigh,knee,foot};
  }
  return {body,bones,hips,spine,chest,neck,head,limbs};
}

const script = fileURLToPath(new URL('./rig-trial/auto.py',import.meta.url));
export const rigInputs = [import.meta.filename,script];
export function blenderWeights(id, source, rig) {
  const dir = mkdtempSync(join(tmpdir(),'portrait-'));
  try {
    writeFileSync(join(dir,'source.bin'),source);
    writeFileSync(join(dir,'joints.json'), JSON.stringify(rig.bones));
    writeFileSync(join(dir,'body.json'), JSON.stringify(rig.body));
    if (['lynae','phrolova'].includes(id)) writeFileSync(join(dir,'remesh'),'');
    const app = '/Applications/Blender.app/Contents/MacOS/Blender';
    const blender = process.env.BLENDER || (existsSync(app) ? app : 'blender');
    console.log('Binding', id, 'using', blender);
    execFileSync(blender,['--background','--factory-startup','--python-exit-code','1',
      '--python',script,'--',dir],{stdio:'inherit'});
    const data = readFileSync(join(dir,'auto.f32'));
    return new Float32Array(data.buffer,data.byteOffset,data.length/4);
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
}

function smooth(a,b,x) {
  const t = Math.max(0,Math.min(1,(x-a)/(b-a)));
  return t*t*(3-2*t);
}
const blend = (a,b,t) => [[a,1-t],[b,t]];

// Separate connected garment panels before assigning sleeve and cape weights.
// Cutting by height would leave half of a loose cuff attached to the torso.
function panels(raw, indices, { start, count }) {
  const parent = new Map();
  function root(i) {
    while (parent.has(i)) {
      const p = parent.get(i);
      if (parent.has(p)) parent.set(i, parent.get(p));
      i = p;
    }
    return i;
  }
  for (let k = start; k < start + count; k += 3) {
    const a = root(indices[k]);
    for (const b of [root(indices[k+1]), root(indices[k+2])]) {
      if (b !== a) parent.set(b, a);
    }
  }
  const boxes = new Map();
  for (const i of indices.subarray(start, start+count)) {
    const key = root(i);
    const box = boxes.get(key) ?? { minX: Infinity, maxX: 0, minY: Infinity };
    box.minX = Math.min(box.minX, Math.abs(raw[3*i]));
    box.maxX = Math.max(box.maxX, Math.abs(raw[3*i]));
    box.minY = Math.min(box.minY, raw[3*i+1]);
    boxes.set(key, box);
  }
  return i => boxes.get(root(i));
}

// Keep the FBX vertex order and group ranges. Only the body proxy is welded.
export function skinPortrait(id, source) {
  const rig = skeleton(id);
  const {bones,head,neck,chest,spine,hips,limbs} = rig;
  const auto = blenderWeights(id,source,rig);
  const start = source.readUInt32LE();
  const {vertices:n,groups} = JSON.parse(source.toString('utf8',4,start));
  if (auto.length !== n*bones.length) throw Error('Invalid Blender output for '+id);
  const raw = new Float32Array(source.buffer,source.byteOffset+start,n*9);
  const indices = new Uint32Array(source.buffer,source.byteOffset+start+n*36);
  const geometry = new Float32Array(n*8);
  const joints = new Uint16Array(n*4), weights = new Float32Array(n*4);
  const part = new Uint8Array(n);
  groups.forEach(({start,count},g) => {
    for (const i of indices.subarray(start,start+count)) part[i]=g;
  });

  const panel = ['chisa','phoebe'].includes(id) ? panels(raw, indices, groups[3]) : null;
  function influences(i) {
    const x = Math.abs(raw[3*i]), y = raw[3*i+1], z = raw[3*i+2];
    const g = part[i], kind = groups[g].kind;
    const {shoulder,arm,elbow,hand,thigh,knee,foot} = limbs[raw[3*i]<0?-1:1];
    if (kind === 'eye' || y > -.08) return [[head,1]];
    if (kind === 'hair') return blend(chest,head,smooth(-.56,-.125,y));
    if (raw[8*n+i] === 1 && (kind !== 'skin' || y > -.145)) return [[head,1]];
    if (y > -.15 && x < .09) return blend(neck,head,smooth(-.145,-.08,y));

    // Chisa's separate, hollow jacket acquired clavicle weights down to
    // the cuffs. Blend along the actual upper arm and forearm instead.
    if (id === 'chisa' && g === 3) {
      const {minX,maxX,minY} = panel(i);
      if (minY > -.59 && (minX > .16 || maxX > .255)) {
        const along = .49*(x-.149) - .87*(y+.192);
        if (along < .11) return blend(shoulder,arm,smooth(-.022,.047,along));
        return blend(arm,elbow,smooth(.145,.25,along));
      }
      if (y < -.3) return blend(hips,spine,smooth(-.64,-.32,y));
      if (x > .11) return blend(shoulder,arm,smooth(.115,.17,x) * smooth(-.3,-.225,y));
    }
    if (id === 'phoebe' && g === 3 && panel(i).minY < -.55) {
      if (y > -.435) return blend(spine,chest,smooth(-.435,-.29,y));
      return blend(hips,spine,smooth(-.64,-.435,y));
    }
    if (id === 'lynae' && y < -.545 && y > -.95 && (x<.235 || z<-.15)) {
      return blend(hips,thigh,smooth(-.63,-.88,y));
    }
    if (rig.body.includes(g)) {
      const row = auto.subarray(i*bones.length,(i+1)*bones.length);
      const result = [];
      for (let j=0;j<row.length;j++) if (row[j]>0) result.push([j,row[j]]);
      return result;
    }

    // Long sleeve streamers must stay with the sleeve even below hip level.
    if (id==='cartethyia' && ((g===0 && x>.18) || (x>.31 && y>-.56 && z<-.14))) {
      return blend(arm,elbow,smooth(.26,.38,x)*(1-smooth(.17,.32,-z)));
    }
    const [,upper,lower,wrist] = profiles[id];
    const slope = (wrist[1]-upper[1])/(wrist[0]-upper[0]);
    const nearArm = Math.abs(y-upper[1]-(x-upper[0])*slope)<.118 && z>-.17;
    if (nearArm && x>.108 && id!=='lynae' && !(id==='elysia' && g===6)) {
      if (x<.19) return blend(shoulder,arm,smooth(.115,.185,x));
      if (x>wrist[0]-.05) return blend(elbow,hand,smooth(wrist[0]-.03,wrist[0]+.025,x));
      return blend(arm,elbow,smooth(lower[0]-.055,lower[0]+.055,x));
    }
    if (y>-.235) return x>.06 ? blend(chest,shoulder,smooth(.06,.122,x)) : blend(chest,neck,smooth(-.205,-.15,y));
    if (y>-.435) return blend(spine,chest,smooth(-.435,-.29,y));
    if (y>-.65) return blend(hips,spine,smooth(-.64,-.435,y));
    if (y>-.94) return blend(hips,thigh,smooth(-.65,-.84,y));
    if (y>-1.27) return blend(thigh,knee,smooth(-1.026,-1.138,y));
    return blend(knee,foot,smooth(-1.426,-1.51,y));
  }
  for (let i=0;i<n;i++) {
    geometry.set(raw.subarray(3*i,3*i+3),8*i);
    geometry.set(raw.subarray(3*n+3*i,3*n+3*i+3),8*i+3);
    geometry.set(raw.subarray(6*n+2*i,6*n+2*i+2),8*i+6);
    const row = influences(i);
    // Restrict the clavicle transition to the shoulder cap. Heat diffusion
    // across several layers of clothing otherwise narrows the whole sleeve.
    const {arm,shoulder} = limbs[raw[3*i]<0?-1:1];
    const [,a,b] = profiles[id];
    const dx = Math.abs(raw[3*i])-a[0], dy = raw[3*i+1]-a[1];
    const ax = b[0]-a[0], ay = b[1]-a[1], length = Math.hypot(ax,ay);
    const along = (dx*ax+dy*ay)/length;
    const radius = Math.hypot((dx*ay-dy*ax)/length,raw[3*i+2]-a[2]);
    const share = row.reduce((v,[j,w])=>v+(j===arm || j===shoulder ? w : 0),0);
    if (id !== 'chisa' && along > -.025 && along < .135 && radius < .09 && share > .25) {
      // Lynae's wide white shirt needs a firmer cap than the adjacent belt.
      const shirt = id === 'lynae' && part[i] === 2;
      const rigidity = shirt
        ? .96 * smooth(.25, .5, share) * smooth(-.025, .038, along)
        : .8 * smooth(.25, .85, share) * smooth(-.025, .05, along);
      const amount = rigidity * (1-smooth(.08,.135,along)) * (1-smooth(shirt ? .061 : .05, .09, radius));
      for (const pair of row) pair[1] *= 1-amount;
      const existing = row.find(([j])=>j===arm);
      if (existing) existing[1] += amount;
      else row.push([arm,amount]);
    }
    const top = row.sort((a,b)=>b[1]-a[1]).slice(0,4);
    const sum = top.reduce((v,[,w])=>v+w,0);
    if (!(sum>0) || !Number.isFinite(sum)) throw Error('Missing weights '+id+' '+i);
    top.forEach(([j,w],k)=>{joints[4*i+k]=j;weights[4*i+k]=w/sum;});
  }
  const json = Buffer.from(JSON.stringify({vertices:n,groups,bones}));
  const prefix = Buffer.alloc(4+Math.ceil(json.length/4)*4,32);
  prefix.writeUInt32LE(prefix.length);
  json.copy(prefix,4);
  return Buffer.concat([prefix,...[geometry,joints,weights,indices].map(a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength))]);
}
