import springUrl from './assets/spring.glb?url';
// Assets are optional in clean checkouts. Vite resolves URLs under the configured base.
const files = import.meta.glob<string>([
  '../../models/prepared/miku.bin',
  '../../models/prepared/*/actor.bin',
  '../../models/prepared/*/*.png',
  '../../models/miku/textures/*.png',
  '../../models/genshin-impact-furina/source/*.glb',
], { eager: true, query: '?url', import: 'default' });

export const asset = (suffix: string) => Object.entries(files).find(([key]) => key.endsWith(suffix))?.[1];
export const robinUrl = asset('/robin/actor.bin');
const prepared = [
  ['cartethyia', '卡提希娅'], ['phoebe', '菲比'], ['phrolova', '弗洛洛'],
  ['lynae', '琳奈'], ['denia', '达妮娅'], ['chisa', '千咲'], ['summer', '千咲 · 泳装'],
  ['elysia', '爱莉希雅'], ['maid', '爱莉希雅 · 女仆'],
];
export const characters = [
  { id: 'spring', name: '晴禾 · 春日', url: springUrl },
  { id: 'academy', name: '学院风 · 原版', url: 'builtin:academy' },
  { id: 'miku', name: '初音未来', url: asset('/miku.bin') },
  { id: 'furina', name: '芙宁娜', url: asset('/genshin_impact_-_furina.glb') },
  { id: 'jahoda', name: '雅珂达', url: asset('/jahoda/actor.bin') },
  ...prepared.map(([id, name]) => ({ id, name, url: asset('/' + id + '/actor.bin') })),
].filter((item): item is { id: string; name: string; url: string } => !!item.url);

export const stances = [
  { id: 'relaxed', name: '自然站立', body: -0.12, turn: 0.12, tilt: 0, arm: 0.52, spine: -.045, hip: .028, knee: .045, shoulder: .023 },
  { id: 'lookBack', name: '侧身回眸', body: 0.92, turn: -0.68, tilt: 0.08, arm: 0.58, spine: -.16, hip: .08, knee: .1, shoulder: .07 },
  { id: 'tilt', name: '歪头微倾', body: -0.38, turn: 0.28, tilt: -0.22, arm: 0.4, spine: .088, hip: -.065, knee: .13, shoulder: .065 },
  { id: 'open', name: '舒展双臂', body: 0.21, turn: -0.32, tilt: 0.12, arm: -0.32, spine: -.065, hip: .036, knee: .08, shoulder: -.12 },
];
export type Stance = typeof stances[number];
export type Character = typeof characters[number];

export const supportsOpenArms = (id: string) => id !== 'spring' && id !== 'academy';
