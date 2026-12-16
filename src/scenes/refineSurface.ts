import * as T from 'three';

interface Edge {
  a: number;
  b: number;
  offset: number;
  groupStart: number;
  faces: number;
  vertex: number;
}

/** Refine smooth, curved interior edges once, before posing or baking AO.
 * Original vertices, hard seams and material boundaries stay fixed. */
export function refineSurface(g: T.BufferGeometry, budget: number, tolerance: number, skip = new Set<number>()) {
  const { position, normal, skinIndex } = g.attributes;
  const index = g.index;
  if (
    !index ||
    !position ||
    !normal ||
    budget <= 0 ||
    tolerance <= 0 ||
    Object.keys(g.morphAttributes).length ||
    Object.values(g.attributes).some((a) => !(a instanceof T.BufferAttribute) || a.normalized)
  )
    return 0;
  const count = position.count;
  const groups = g.groups.length ? g.groups : [{ start: 0, count: index.count, materialIndex: 0 }];
  const selected = new Map<number, Edge>();
  const key = (a: number, b: number) => Math.min(a, b) * count + Math.max(a, b);
  const delta = new T.Vector3(),
    na = new T.Vector3(),
    nb = new T.Vector3(),
    tmp = new T.Vector3();
  const ids = index.array;
  // Inspect each chord only in ascending index order, then verify its
  // neighbours separately. A UV seam has no opposite edge in this index set.
  function consider(a: number, b: number, groupStart: number) {
    if (a >= b) return;
    delta.fromBufferAttribute(position, b).sub(tmp.fromBufferAttribute(position, a));
    if (delta.lengthSq() < (12 * tolerance) ** 2) return;
    na.fromBufferAttribute(normal, a);
    nb.fromBufferAttribute(normal, b);
    // Hermite midpoint from the chord projected onto the two tangent planes.
    const da = delta.dot(na),
      db = delta.dot(nb);
    const offset = (db - da) / 8;
    if (Math.abs(offset) < tolerance || na.dot(nb) < 0.72 || da * db > 0) return;
    if (skinIndex) {
      for (let i = 0; i < 4; i++) {
        if (skinIndex.getComponent(a, i) !== skinIndex.getComponent(b, i)) return;
      }
    }
    selected.set(key(a, b), { a, b, offset, groupStart, faces: 0, vertex: 0 });
  }
  for (const group of groups) {
    if (skip.has(group.materialIndex ?? 0)) continue;
    for (let i = group.start; i < group.start + group.count; i += 3) {
      const a = ids[i],
        b = ids[i + 1],
        c = ids[i + 2];
      consider(a, b, group.start);
      consider(b, c, group.start);
      consider(c, a, group.start);
    }
  }
  if (!selected.size) return 0;

  // Only split opposite, consistently wound faces in the same material.
  // Check both altitudes to avoid folding thin triangles.
  function check(a: number, b: number, c: number, groupStart: number) {
    const id = key(a, b);
    const edge = selected.get(id);
    if (!edge) return;
    const side = a < b ? 1 : 2;
    if (groupStart !== edge.groupStart || edge.faces & side) {
      selected.delete(id);
      return;
    }
    na.fromBufferAttribute(position, a);
    delta.fromBufferAttribute(position, b).sub(na);
    const area2 = tmp.fromBufferAttribute(position, c).sub(na).cross(delta).lengthSq();
    if (area2 < 25 * edge.offset * edge.offset * delta.lengthSq()) selected.delete(id);
    else edge.faces |= side;
  }
  for (const group of groups) {
    for (let i = group.start; i < group.start + group.count; i += 3) {
      const a = ids[i],
        b = ids[i + 1],
        c = ids[i + 2];
      check(a, b, c, group.start);
      check(b, c, a, group.start);
      check(c, a, b, group.start);
    }
  }
  for (const [id, edge] of selected) if (edge.faces !== 3) selected.delete(id);
  if (!selected.size) return 0;
  if (selected.size > budget) {
    const ranked = Array.from(selected.values()).sort((a, b) => Math.abs(b.offset) - Math.abs(a.offset));
    for (const edge of ranked.slice(budget)) selected.delete(key(edge.a, edge.b));
  }
  let next = count;
  for (const edge of selected.values()) edge.vertex = next++;
  for (const [name, attr] of Object.entries(g.attributes)) {
    const values = new (attr.array.constructor as T.TypedArrayConstructor)(next * attr.itemSize);
    values.set(attr.array);
    const result = new T.BufferAttribute(values, attr.itemSize);
    for (const { a, b, offset, vertex } of selected.values()) {
      if (name === 'position' || name === 'normal') {
        na.fromBufferAttribute(normal, a).add(nb.fromBufferAttribute(normal, b)).normalize();
        if (name === 'position') {
          delta
            .fromBufferAttribute(position, a)
            .lerp(tmp.fromBufferAttribute(position, b), 0.5)
            .addScaledVector(na, offset);
          result.setXYZ(vertex, delta.x, delta.y, delta.z);
        } else result.setXYZ(vertex, na.x, na.y, na.z);
      } else {
        for (let i = 0; i < attr.itemSize; i++)
          result.setComponent(vertex, i, (attr.getComponent(a, i) + attr.getComponent(b, i)) * 0.5);
      }
    }
    g.setAttribute(name, result);
  }
  // Two new triangles per shared midpoint. Write the final typed index directly.
  const triangles =
    next <= 65535 ? new Uint16Array(index.count + 6 * selected.size) : new Uint32Array(index.count + 6 * selected.size);
  let cursor = 0;
  function face(a: number, b: number, c: number) {
    triangles[cursor++] = a;
    triangles[cursor++] = b;
    triangles[cursor++] = c;
  }
  function split(a: number, b: number, c: number, ab: number, bc: number, ca: number) {
    if (ab && bc && ca) {
      face(a, ab, ca);
      face(ab, b, bc);
      face(ca, bc, c);
      face(ab, bc, ca);
    } else if (ab && bc) {
      face(ab, b, bc);
      face(a, ab, bc);
      face(a, bc, c);
    } else if (ab) {
      face(a, ab, c);
      face(ab, b, c);
    } else face(a, b, c);
  }
  for (const group of groups) {
    const start = cursor;
    for (let i = group.start; i < group.start + group.count; i += 3) {
      const a = ids[i],
        b = ids[i + 1],
        c = ids[i + 2];
      const ab = selected.get(key(a, b))?.vertex ?? 0;
      const bc = selected.get(key(b, c))?.vertex ?? 0;
      const ca = selected.get(key(c, a))?.vertex ?? 0;
      if (bc && !ab) split(b, c, a, bc, ca, ab);
      else if (ca && !bc) split(c, a, b, ca, ab, bc);
      else split(a, b, c, ab, bc, ca);
    }
    group.start = start;
    group.count = cursor - start;
  }
  g.setIndex(new T.BufferAttribute(triangles.subarray(0, cursor), 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  g.userData.refinedEdges = selected.size;
  return selected.size;
}
