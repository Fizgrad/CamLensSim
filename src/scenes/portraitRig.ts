import * as T from 'three';
import type { Stance } from './portraitOptions';

export interface Joint { name: string; parent: number; position: [number, number, number] }
const axis = new T.Vector3(0, 0, 1);
const bend = new T.Vector3(1, 0, 0);

export function bindDress(mesh: T.SkinnedMesh, joints: Joint[]) {
  const positions = joints.map(({ position: [x,y,z] }) => new T.Vector3(x, y, -z));
  const bones = joints.map(({ name }) => Object.assign(new T.Bone(), { name }));
  joints.forEach(({ parent }, i) => {
    const bone = bones[i];
    bone.position.copy(positions[i]);
    if (parent >= 0) bone.position.sub(positions[parent]);
    (bones[parent] ?? mesh).add(bone);
  });
  mesh.normalizeSkinWeights();
  mesh.bind(new T.Skeleton(bones));
}

function turn(stance: Stance) {
  return new T.Quaternion().setFromEuler(new T.Euler(0, stance.turn, stance.tilt, 'YXZ'));
}

// Rotate about world axes, retaining the bind orientation of each source rig.
export function poseRig(root: T.Object3D, stance: Stance, pmx: boolean) {
  if (root instanceof T.SkinnedMesh && !pmx) {
    posePortrait(root, stance);
    return;
  }
  function rotate(name: string, rotation: T.Quaternion) {
    const bone = root.getObjectByName(name);
    if (!bone?.parent) return;
    const parent = bone.parent.getWorldQuaternion(new T.Quaternion());
    bone.quaternion.premultiply(parent.clone().invert().multiply(rotation).multiply(parent));
  }
  const head = turn(stance);
  rotate(pmx ? '頭' : 'Head_06', head);
  const open = stance.id === 'open';
  for (const side of [-1, 1]) {
    const left = side > 0;
    const prefix = left ? '左' : '右';
    const reach = stance.id === 'tilt' && left;
    const flex = reach ? 0.72 : open ? 0.06 : left ? 0.25 : 0.16;
    rotate(pmx ? prefix + '腕' : left ? 'Left_arm_059' : 'Right_arm_085',
      new T.Quaternion().setFromAxisAngle(axis, -side * stance.arm));
    rotate(pmx ? prefix + 'ひじ' : left ? 'Left_elbow_061' : 'Right_elbow_087',
      new T.Quaternion().setFromAxisAngle(bend, -flex));
    rotate(pmx ? prefix + '手首' : left ? 'Left_wrist_063' : 'Right_wrist_089',
      new T.Quaternion().setFromAxisAngle(axis, side * (open ? 0.11 : -0.09)));
    if (pmx) {
      // Let the long tails settle towards gravity instead of following the head rigidly.
      rotate(prefix + '髪３', new T.Quaternion().slerp(head.clone().invert(), 0.48));
      for (const finger of ['人指','中指','薬指','小指']) {
        rotate(prefix + finger + '２', new T.Quaternion().setFromAxisAngle(bend, open ? -0.025 : -0.14));
      }
    }
  }
  // A small pose-dependent lateral swing applied to the skirt chains.
  if (pmx) {
    for (let i = 0; i < 16; i++) {
      rotate('S_1_' + i, new T.Quaternion().setFromAxisAngle(axis, 0.07 * stance.turn - 0.12 * stance.tilt));
    }
  } else root.traverse(bone => {
    if (/Finger2_[LR]_/.test(bone.name)) {
      rotate(bone.name, new T.Quaternion().setFromAxisAngle(bend, open ? -0.02 : -0.12));
    }
  });
}

export function bindPortrait(mesh: T.SkinnedMesh, joints: Joint[]) {
  const bones = joints.map(({ name }) => Object.assign(new T.Bone(), { name }));
  joints.forEach(({ position, parent }, i) => {
    const bone = bones[i];
    bone.position.fromArray(position);
    if (parent >= 0) bone.position.sub(new T.Vector3().fromArray(joints[parent].position));
    (bones[parent] ?? mesh).add(bone);
  });
  mesh.bind(new T.Skeleton(bones));
}

function posePortrait(mesh: T.SkinnedMesh, stance: Stance) {
  const { id, hip, knee, shoulder, spine } = stance;
  const joint = (name: string) => mesh.skeleton.getBoneByName(name)!;
  joint('Hips').rotation.y = hip;
  joint('Spine').rotation.y = spine * .38;
  joint('Chest').rotation.y = spine * .62;
  joint('Neck').rotation.y = stance.turn * .3;
  // Preserve the gaze in actor space after the parent rotations.
  joint('Head').rotation.set(0, stance.turn * .7 - spine - hip, stance.tilt, 'YXZ');
  for (const side of [1, -1]) {
    const limb = (name: string) => joint(name + (side > 0 ? '_L' : '_R'));
    const upper = limb('UpperArm'), elbow = limb('LowerArm'), hand = limb('Hand');
    // Measure each model's actual rest angle, including the steeper sleeves.
    const span = elbow.position.clone().add(hand.position);
    const rest = Math.atan2(-span.y, Math.abs(span.x));
    const target = id === 'open' ? .14 : id === 'lookBack' ? 1.48 : id === 'tilt' ? 1.36 : 1.423;
    limb('Shoulder').rotation.z = -side * shoulder;
    upper.rotation.z = -side * (target - rest - shoulder);
    const flex = id === 'tilt' && side > 0 ? .78 : id === 'open' ? .08 : id === 'lookBack' ? .34 : .245;
    const axis = new T.Vector3(hand.position.y, -hand.position.x, 0).normalize();
    elbow.quaternion.setFromAxisAngle(axis, flex);
    hand.rotation.z = side * (id === 'open' ? .09 : -.052);
    limb('UpperLeg').rotation.set(-knee / 2, -hip, 0, 'YXZ');
    limb('LowerLeg').rotation.x = knee;
    limb('Foot').rotation.x = -knee / 2;
  }
}
