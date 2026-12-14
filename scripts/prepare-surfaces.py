"""Read-only second pass after prepare-fbx.mjs. Requires Pillow and NumPy.
Run from repository root; stdout is the review table. Redirect --json to
src/scenes/portraitSurfaces.json after reviewing a changed model pack.
"""
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image

# Reviewed source groups containing skin. Reject costume-only islands even
# when the original atlas contains pink satin, pale gold or white gloves.
# Additional annotations for a mesh can override an island by its first face.
review = {
    'cartethyia': [9], 'chisa': [3, 4], 'denia': [4], 'elysia': [3],
    'lynae': [2, 4], 'maid': [1], 'phoebe': [3, 5], 'phrolova': [0],
    'summer': [4, 5, 6],
}
# Verified FBX triangle runs (start, end) after expression-pass filtering.
# Restore painted seams on body meshes. Exclude pale hosiery and gold trim.
body_runs = {
    ('cartethyia', 9): [(8686, 23340)],  # Up_Skin
    ('phrolova', 0): [(2695, 9761), (27913, 28089)],  # body, nail
    ('elysia', 3): [(0, 2559), (3310, 3484)],  # 皮肤, 脖子
    ('maid', 1): [(3392, 4846)],
    ('phoebe', 3): [(17312, 17564)],
    ('phoebe', 5): [(8385, 8515)],
    ('summer', 6): [(0, 11258)],  # Down_Skin
}


def islands(triangles):
    parents = list(range(int(triangles.max()) + 1))

    def root(x):
        while parents[x] != x:
            parents[x] = parents[parents[x]]
            x = parents[x]
        return x

    for a, b, c in triangles.tolist():
        parents[root(b)] = parents[root(c)] = root(a)
    groups = {}
    for i, a in enumerate(triangles[:, 0].tolist()):
        groups.setdefault(root(a), []).append(i)
    return groups.values()


def classify(path, key, triangles, xyz, uv):
    # Sample four barycentric points per face, respecting RepeatWrapping and flipY.
    with Image.open(path) as image:
        pixels = np.asarray(image.convert('RGBA'))
    corners = uv[triangles]
    center = corners.mean(1, keepdims=True)
    samples = np.concatenate([center, (corners + center) / 2], axis=1)
    x, y = (samples * [1, -1] % 1 * image.size).astype(int).transpose(2, 0, 1)
    colors = pixels[y, x, :3].mean(1)
    skin = np.zeros(len(triangles), bool)
    for faces in islands(triangles):
        points = xyz[triangles[faces]].reshape(-1, 3)
        lateral, height, depth = abs(points[:, 0]), points[:, 1], points[:, 2]
        upper = (height.max() > -.7 and height.min() < .03 and
                 (lateral.max() > .18 or depth.max() > -.09))
        leg = height.min() < -.56 and lateral.max() < .24
        rgb = colors[faces]
        r, g, b = rgb.mean(0)
        spread = rgb.mean(1).std()
        warm = r > 183 and 8 < r-g < 70 and -9 < g-b < 24 and b > 130
        exposed = (upper or leg) and warm and spread < 40
        # A continuous body can contain painted seams or dark shadow gradients.
        red, green, blue = rgb.T
        fraction = ((red > 205) & (red-green > 10) & (red-green < 65)
                    & (abs(green-blue) < 20) & (blue > 150)).mean()
        if (upper or leg) and fraction > .48:
            exposed = True
        # Chisa has continuous geometry from thigh to shoe. Sampling that
        # island as a whole averages the knee sock into the exposed thigh.
        if key == ('chisa', 4) and faces[0] in (16759, 18999):
            y = xyz[triangles[faces], 1].mean(1)
            skin[faces] = (y > -1.15) | ((y > -1.2) & (red > 168) & (red-green > 10))
        else:
            skin[faces] = exposed
    if key in body_runs:
        # Within the mixed top atlases keep other high-confidence skin islands.
        if key in [('maid', 1), ('phoebe', 5), ('elysia', 3)]:
            skin[:] = False
        for start, end in body_runs[key]:
            skin[start:end] = True
    # Compact, sorted [first,end) intervals relative to the original group.
    return np.flatnonzero(np.diff(np.r_[False, skin, False])).tolist()


def prepare(name):
    path = Path('models/prepared') / name
    data = (path / 'actor.bin').read_bytes()
    offset = int.from_bytes(data[:4], 'little')
    header = json.loads(data[4:offset])
    n = header['vertices']
    xyz = np.frombuffer(data, '<f', 3*n, offset).reshape(-1, 3)
    uv = np.frombuffer(data, '<f', 2*n, offset+24*n).reshape(-1, 2)
    indices = np.frombuffer(data, '<I', offset=offset+36*n).reshape(-1, 3)
    result = {}
    for i, group in enumerate(header['groups']):
        start, count = group['start']//3, group['count']//3
        spans = []
        reason = 'preserve source material'
        if i in review[name]:
            assert group['kind'] == 'cloth'
            spans = classify(path / group['map'], (name, i), indices[start:start+count], xyz, uv)
            reason = 'body/limb bounds + UV colour, luminance spread and coverage'
            if (name, i) in body_runs or (name, i) == ('chisa', 4):
                reason += ' + reviewed islands'
            result[i] = dict(start=start, count=count, map=group['map'], skin=spans)
        if '--json' not in sys.argv:
            total = sum(b-a for a, b in zip(spans[::2], spans[1::2]))
            label = f'skin {total}, cloth {count-total}' if spans else group['kind']
            print(f'{name} [{i}] {label} ({reason})')
    return result


if __name__ == '__main__':
    table = {name: prepare(name) for name in review}
    if '--json' in sys.argv:
        print(json.dumps(table, indent=2))
