import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMETERS, getLens, getSensor } from '../data/equipment';
import { DEFAULT_POSE_LIMITS } from '../domain/camera';
import { birdFraming } from './bird';
import { exposureSamples, pendulumPosition } from './sampling';

describe('photo samples', () => {
  it('stratifies the pixel with no offset in the mean', () => {
    for (const time of [undefined, 0]) {
      const samples = exposureSamples(time, 1/30);
      expect(samples.length).toBe(time === undefined ? 8 : 16);
      for (const axis of ['dx','dy'] as const) {
        expect(new Set(samples.map(s => s[axis])).size).toBe(samples.length);
        expect(samples.reduce((sum,s) => sum+s[axis],0)).toBeCloseTo(0);
      }
    }
  });
  it('samples a longer travel at the slow shutter without shifting the center', () => {
    const travel = (speed:number) => {
      const xs = exposureSamples(0,1/speed).map(s => pendulumPosition(s.time!).x);
      expect(Math.max(...xs)).toBeCloseTo(-Math.min(...xs), 6);
      return Math.max(...xs)-Math.min(...xs);
    };
    expect(travel(30)).toBeGreaterThan(30*travel(1000));
  });
});

describe('bird framing', () => {
  const bounds = { min:{x:-.12,y:1.99,z:-.08}, max:{x:.07,y:2.16,z:.06} };
  const eye = {x:.026,y:2.12,z:.033};
  for (const lensId of ['prime-200','tele-300','tele-600']) {
    it(lensId + ' leaves room to focus across sensor sizes', () => {
      const lens = getLens(lensId);
      const p = {...DEFAULT_PARAMETERS,lensId,focalLengthMm:lens.minFocalMm};
      const frame = (sensor:string,maxZ=18) => birdFraming(bounds,eye,p,getSensor(sensor),lens,
        {...DEFAULT_POSE_LIMITS,maxZ});
      expect(frame('full-frame')!.z - eye.z).toBeGreaterThan(lens.minFocusM);
      expect(frame('m43')!.z).toBeGreaterThan(frame('full-frame')!.z);
      expect(frame('full-frame',1)).toBeNull();
    });
  }
});
