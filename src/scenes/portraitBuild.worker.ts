import * as T from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { createPortraitModel } from './human';

// ObjectLoader accepts typed arrays. Send final vertex buffers, not constructor
// parameters (the sleeve, lashes and scalp are sculpted after construction).
function send(root: T.Object3D) {
  // Object3D.toJSON reads local matrices, so bake the authored transforms first.
  root.updateMatrixWorld(true);
  const meta: T.JSONMeta = { geometries: {}, materials: {}, textures: {}, images: {},
    shapes: {}, skeletons: {}, animations: {}, nodes: {} };
  const buffers = new Set<ArrayBuffer>();
  function attribute(a: T.BufferAttribute) {
    buffers.add(a.array.buffer as ArrayBuffer);
    return { type: a.array.constructor.name, itemSize: a.itemSize, normalized: a.normalized, array: a.array };
  }
  root.traverse(mesh => {
    if (!(mesh instanceof T.Mesh)) return;
    const g: T.BufferGeometry = mesh.geometry;
    const attributes = Object.fromEntries(Object.entries(g.attributes).map(([name, a]) =>
      [name, attribute(a as T.BufferAttribute)]));
    meta.geometries[g.uuid] = { uuid: g.uuid, type: 'BufferGeometry', data: {
      attributes, groups: g.groups, index: g.index ? attribute(g.index) : undefined,
    }} as unknown as T.BufferGeometryJSON;
    for (const material of [mesh.material].flat()) {
      for (const map of Object.values(material)) {
        if (!(map instanceof T.Texture) || meta.images[map.source.uuid]) continue;
        const image = map.image;
        const { width, height } = image;
        const data = image instanceof OffscreenCanvas
          ? new Uint8Array(image.getContext('2d')!.getImageData(0, 0, width, height).data.buffer)
          : image.data;
        buffers.add(data.buffer);
        const uuid = map.source.uuid;
        meta.images[uuid] = { uuid, url: { width, height, data, type: data.constructor.name } };
      }
    }
  });
  const { object } = root.toJSON(meta);
  self.postMessage({ object, geometries: Object.values(meta.geometries), materials: Object.values(meta.materials),
    images: Object.values(meta.images), textures: Object.values(meta.textures) }, { transfer: [...buffers] });
}

self.onmessage = ({ data }: MessageEvent<ArrayBuffer | null>) => {
  if (!data) return send(createPortraitModel().actor);
  // Jahoda's texture paths are replaced with the site's explicit atlas URLs.
  const manager = new T.LoadingManager();
  const placeholder = new T.TextureLoader();
  placeholder.load = () => new T.Texture();
  manager.addHandler(/./, placeholder);
  const model = new FBXLoader(manager).parse(data, '');
  model.updateMatrixWorld(true);
  const source = model.getObjectByProperty('isMesh', true) as T.Mesh;
  send(new T.Mesh(source.geometry.applyMatrix4(source.matrixWorld)));
};
