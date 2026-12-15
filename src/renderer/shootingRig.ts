import * as T from 'three';
import type { SceneInstance } from '../scenes/types';
import type { ViewSettings } from '../domain/types';

import { swingAngle } from '../photography/sampling';
const directions = { front: [0.15, .46, 1], side: [-1, .48, .06], back: [.26, .52, -1] } as const;
const length = 1.24;
function pendulum() {
  const group = new T.Group();
  group.name = 'shutter-pendulum';
  group.position.set(0, 2.39, .94);
  const cord = new T.Mesh(new T.CylinderGeometry(.002, .002, length, 8),
    new T.MeshStandardMaterial({ color: '#3b3023' }));
  const bob = new T.Mesh(new T.SphereGeometry(.084, 48, 32), new T.MeshPhysicalMaterial({
    color: '#008c93', roughness: .22, metalness: .25, clearcoat: .8,
  }));
  const trim = new T.Mesh(new T.TorusGeometry(.083, .004, 8, 48),
    new T.MeshStandardMaterial({ color: '#e9b053', metalness: .65, roughness: .3 }));
  trim.rotation.x = Math.PI / 2;
  cord.position.y = -length / 2;
  bob.position.y = trim.position.y = -length;
  bob.castShadow = bob.receiveShadow = true;
  group.add(cord, bob, trim);
  return group;
}

export class ShootingRig {
  private readonly original: T.Vector3;
  private bounce?: T.DirectionalLight;
  private swing?: T.Group;
  private previous = 'original/0/';
  constructor(private world: SceneInstance) {
    this.original = world.sunlight.sun.position.clone();
  }

  apply(view: ViewSettings) {
    const { light = 'original', fill = 0, motionTime } = view;
    const key = [light, fill, motionTime].join('/');
    if (key === this.previous) return false;
    this.previous = key;
    const { sun, model } = this.world.sunlight;
    const target = sun.target.position;
    const direction = this.original.clone().sub(target);
    if (light !== 'original') direction.fromArray(directions[light]).setLength(this.original.distanceTo(target));
    sun.position.copy(target).add(direction);
    if (model) {
      const radius = model.position.distanceTo(target);
      model.position.copy(direction).setLength(radius).add(target);
      model.lookAt(target);
    }
    if (fill && !this.bounce) {
      this.bounce = new T.DirectionalLight('#fff2dc', 0);
      this.bounce.position.copy(target).add(new T.Vector3(4, 1.5, 3));
      this.bounce.target = sun.target;
      this.world.scene.add(this.bounce);
    }
    if (this.bounce) {
      this.bounce.intensity = fill * sun.intensity * .55;
      this.bounce.visible = fill > 0;
    }
    if (motionTime !== undefined && !this.swing) {
      this.swing = pendulum();
      this.world.scene.add(this.swing);
    }
    if (this.swing) {
      this.swing.visible = motionTime !== undefined;
      if (motionTime !== undefined) this.swing.rotation.z = swingAngle(motionTime);
    }
    return true;
  }
}
