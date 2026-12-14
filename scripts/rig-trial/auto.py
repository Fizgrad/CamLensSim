"""Run with Blender --background --factory-startup --python auto.py -- OUTPUT_DIR."""
import bpy
import json
import sys
from pathlib import Path
import numpy as np
from mathutils import Vector

out = Path(sys.argv[-1])
bones = json.loads((out / 'joints.json').read_text())
data = (Path(__file__).resolve().parents[2] / 'models/prepared/cartethyia/actor.bin').read_bytes()
off = int.from_bytes(data[:4], 'little')
header = json.loads(data[4:off])
n = header['vertices']
xyz = np.frombuffer(data, '<f', n*3, off).reshape(-1, 3)
indices = np.frombuffer(data, '<I', offset=off+n*36)
# Weld duplicate seam positions on the body proxy only. Keep the source ordering
# for the inverse map so the texture and material splits are never rebuilt.
body = header['groups'][9]
tri = indices[body['start']:body['start']+body['count']]
ids, remap = np.unique(tri, return_inverse=True)
_, first, inverse = np.unique(xyz[ids].round(5), axis=0, return_index=True, return_inverse=True)
points = xyz[ids[first]]
faces = inverse.reshape(-1)[remap].reshape(-1, 3)
faces = faces[(np.diff(np.sort(faces, axis=1), axis=1) != 0).all(axis=1)]

bpy.ops.wm.read_factory_settings(use_empty=True)
def convert(p):
    return Vector((p[0], -p[2], p[1])) * 10
mesh = bpy.data.meshes.new('Body')
mesh.from_pydata([convert(p) for p in points], [], faces.tolist())
mesh.validate()
mesh.update()
assert len(mesh.vertices) == len(points)
body = bpy.data.objects.new('Body', mesh)
bpy.context.collection.objects.link(body)
rig = bpy.data.objects.new('Rig', bpy.data.armatures.new('Rig'))
bpy.context.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
edits = []
for i, b in enumerate(bones):
    bone = rig.data.edit_bones.new(b['name'])
    bone.head = convert(b['position'])
    child = next((c for c in bones if c['parent'] == i), None)
    if child:
        bone.tail = convert(child['position'])
    else:
        side = 1 if b['name'].endswith('_L') else -1
        delta = (.107*side, -.076, 0) if b['name'].startswith('Hand') else (
            (0, .188, 0) if b['name'] == 'Head' else (0, -.064, .118))
        bone.tail = bone.head + convert(delta)
    if b['parent'] >= 0:
        bone.parent = edits[b['parent']]
    edits.append(bone)
bpy.ops.object.mode_set(mode='OBJECT')
body.select_set(True)
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
bpy.context.view_layer.objects.active = body
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
bpy.ops.object.vertex_group_normalize_all(lock_active=False)
mesh.validate()
assert np.allclose([v.co[:] for v in mesh.vertices], [convert(p)[:] for p in points])
weights = np.zeros((n, len(bones)), dtype='<f')
names = [b['name'] for b in bones]
proxy = np.zeros((len(points), len(bones)))
for v in mesh.vertices:
    for g in v.groups:
        proxy[v.index, names.index(body.vertex_groups[g.group].name)] = g.weight
weights[ids] = proxy[inverse.reshape(-1)]
print('covered', np.count_nonzero(weights.sum(axis=1)), 'of', len(ids), flush=True)
if not np.isfinite(weights).all() or not (weights[ids].sum(axis=1)>0).all():
    raise RuntimeError('Blender produced no weights')
weights.tofile(out / 'auto.f32')
bpy.ops.export_scene.gltf(filepath=str(out / 'proxy.glb'), export_format='GLB', export_animations=False)
