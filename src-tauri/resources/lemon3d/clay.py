"""Arcilla: volúmenes que se funden entre sí (campos de distancia). Lo mejor para formas orgánicas."""
import numpy as np
import bpy
from .core import V, ModelError, make_mesh, apply_mod


def _v(p):
    return np.array([float(p[0]), float(p[1]), float(p[2])], dtype=np.float32)


class Clay:
    """Suma volúmenes con `blend` (metros de fusión) y conviértelos en malla con .mesh().

    c = Clay(); c.ball((0,0,1), 0.2); c.limb((0,0,1), (0,0,0.4), 0.1, 0.05, blend=0.05)
    mirror=True añade la copia simétrica en X. cut=True resta en lugar de sumar.
    """

    def __init__(self, voxel=0.01):
        self.voxel, self.ops = voxel, []

    def _add(self, kind, lo, hi, args, blend, cut, mirror):
        self.ops.append((kind, np.array(lo), np.array(hi), args, max(1e-5, float(blend)), cut))
        if mirror:
            f = np.array([-1, 1, 1], dtype=np.float32)
            m = [a * f if isinstance(a, np.ndarray) and a.shape == (3,) and i in self._points[kind] else a for i, a in enumerate(args)]
            if kind in ("ball", "box") and args[2] is not None:
                s = np.diag(f)
                m[2] = s @ args[2] @ s
            l, h = np.array(lo) * f, np.array(hi) * f
            self.ops.append((kind, np.minimum(l, h), np.maximum(l, h), tuple(m), max(1e-5, float(blend)), cut))
        return self

    _points = {"ball": (0,), "box": (0,), "limb": (0, 1), "ring": (0,)}

    @staticmethod
    def _rot(rot):
        if rot is None:
            return None
        from mathutils import Euler
        from math import radians
        return np.array(Euler([radians(a) for a in rot]).to_matrix().transposed(), dtype=np.float32)

    def ball(self, center, radius, blend=0.02, rot=None, cut=False, mirror=False):
        """Esfera (radius número) o elipsoide (radius (x,y,z)). rot en grados."""
        r = _v(radius) if hasattr(radius, "__len__") else np.full(3, float(radius), np.float32)
        c, m = _v(center), float(r.max())
        return self._add("ball", c - m, c + m, (c, r, self._rot(rot)), blend, cut, mirror)

    def limb(self, a, b, r1, r2=None, blend=0.02, flat=False, cut=False, mirror=False):
        """Cápsula cónica de a (radio r1) a b (radio r2). flat=True corta los extremos en plano."""
        a, b, r2 = _v(a), _v(b), r1 if r2 is None else r2
        m = max(r1, r2)
        return self._add("limb", np.minimum(a, b) - m, np.maximum(a, b) + m, (a, b, float(r1), float(r2), bool(flat)), blend, cut, mirror)

    def box(self, center, size, round=0.01, blend=0.005, rot=None, cut=False, mirror=False):
        c, s = _v(center), _v(size) / 2
        m = float(np.linalg.norm(s))
        return self._add("box", c - m, c + m, (c, s, self._rot(rot), float(min(round, s.min()))), blend, cut, mirror)

    def ring(self, center, radius, thickness, blend=0.01, cut=False, mirror=False):
        """Toro horizontal."""
        c, m = _v(center), radius + thickness
        return self._add("ring", c - m, c + m, (c, float(radius), float(thickness)), blend, cut, mirror)

    def include(self, other, grow=0.0):
        """Añade otra Clay, engordada `grow` metros (útil para ropa sobre el cuerpo)."""
        self.ops += [_grown(o, grow) for o in other.ops]
        return self

    def mesh(self, name="clay", material=None, voxel=None, smooth=2, tris=None, clip=None):
        """Genera la malla. voxel: detalle en metros; tris: máximo de triángulos; clip=(eje,signo,valor) la corta."""
        import openvdb as vdb
        if not self.ops:
            raise ModelError(f"Clay '{name}' está vacía: añade ball(), limb() o box() antes de mesh()")
        h = voxel or self.voxel
        band = h * 4
        adds = [o for o in self.ops if not o[5]]
        lo = np.min([o[1] for o in adds], 0) - band
        hi = np.max([o[2] for o in adds], 0) + band
        n = np.ceil((hi - lo) / h).astype(int) + 1
        while int(n.prod()) > 30_000_000:  # evita agotar la memoria con detalles imposibles
            h *= 1.25
            n = np.ceil((hi - lo) / h).astype(int) + 1
        ax = [(lo[i] + h * np.arange(n[i])).astype(np.float32) for i in range(3)]
        d = np.full(n, band, np.float32)
        for kind, l, u, args, k, cut in self.ops:
            pad = band + k
            s = [slice(max(0, int((l[i] - pad - lo[i]) / h)), min(int(n[i]), int((u[i] + pad - lo[i]) / h) + 2)) for i in range(3)]
            if any(x.start >= x.stop for x in s):
                continue
            P = np.stack(np.meshgrid(*(ax[i][s[i]] for i in range(3)), indexing="ij"), -1)
            e = _DIST[kind](P, *args)
            cur = d[tuple(s)]
            e = -e if cut else e
            q = np.clip(0.5 + 0.5 * (cur - e) / k, 0, 1) if not cut else np.clip(0.5 - 0.5 * (cur - e) / k, 0, 1)
            new = cur * (1 - q) + e * q + (k * q * (1 - q) if cut else -k * q * (1 - q))
            d[tuple(s)] = np.minimum(new, band)
        if clip:
            axis, sign, value = clip
            shape = [1, 1, 1]
            shape["xyz".index(axis)] = -1
            d = np.maximum(d, (ax["xyz".index(axis)] - value).reshape(shape) * -sign)
        g = vdb.FloatGrid(1.0)
        g.copyFromArray(d)
        p, q = g.convertToQuads(0.0)
        if not len(q):
            raise ModelError(f"Clay '{name}' no generó superficie: baja voxel (ahora {h:.4f} m) o revisa los cut=True")
        p = p * h + lo
        a, b, c3 = p[q[:, 0]], p[q[:, 1]], p[q[:, 2]]
        if np.einsum("ij,ij->i", a, np.cross(b, c3)).sum() < 0:  # caras siempre hacia fuera
            q = q[:, ::-1]
        o = make_mesh(name, p.tolist(), q.tolist(), material)
        if smooth:
            m = o.modifiers.new("s", "SMOOTH")
            m.factor, m.iterations = 0.5, smooth
            apply_mod(o, m)
        return decimate(o, tris) if tris else o


def _rim(o):
    """Metros de borde abierto de una malla."""
    import bmesh
    b = bmesh.new()
    b.from_mesh(o.data)
    n = sum(e.calc_length() for e in b.edges if e.is_boundary)
    b.free()
    return n


def quads(o, tris, even=None):
    """Rehace la malla con cuadriláteros que siguen la forma, pegados a la superficie original. False si no se puede."""
    from mathutils.bvhtree import BVHTree
    from .core import triangles, activate
    me = o.data
    t = triangles(o)
    if t < 400 or tris < 300:
        return False
    tree = BVHTree.FromObject(o, bpy.context.evaluated_depsgraph_get())
    keep, mats, rim = me.copy(), list(me.materials), _rim(o)
    size = max(o.dimensions)
    if t > 60000:  # QuadriFlow no gana nada con más detalle y tarda mucho
        m = o.modifiers.new("d", "DECIMATE")
        m.ratio = 60000 / t
        apply_mod(o, m)
    co = np.array([v.co for v in keep.vertices])
    even = bool(even is not False and abs(co[:, 0].min() + co[:, 0].max()) < 0.004 * size and co[:, 0].min() < 0)
    activate(o)
    try:
        ok = "FINISHED" in bpy.ops.object.quadriflow_remesh(mode="FACES", target_faces=max(120, tris // 2), use_mesh_symmetry=even, smooth_normals=True, seed=1)
    except RuntimeError:
        ok = False
    n = np.array([v.co for v in o.data.vertices]) if ok else np.zeros((0, 3))
    torn = ok and _rim(o) > rim * 1.3 + 0.02 * size  # la simetría puede abrir una rendija en el centro
    if torn or len(n) < 60 or np.abs(np.ptp(n, 0) - np.ptp(co, 0)).max() > 0.03 * size:  # se ha comido una parte fina
        bad, o.data = o.data, keep
        bpy.data.meshes.remove(bad)
        return quads(o, tris, False) if even else False
    e = np.array([x.vertices[:] for x in o.data.edges])
    deg = np.bincount(e.ravel(), minlength=len(n))[:, None].clip(1)
    for step in range(4):
        if step:
            acc = np.zeros_like(n)
            np.add.at(acc, e[:, 0], n[e[:, 1]])
            np.add.at(acc, e[:, 1], n[e[:, 0]])
            n = 0.6 * n + 0.4 * acc / deg
        n = np.array([tree.find_nearest(p)[0] for p in n])
    o.data.vertices.foreach_set("co", n.astype(np.float32).ravel())
    o.data.polygons.foreach_set("use_smooth", [True] * len(o.data.polygons))
    if not o.data.materials:
        for m in mats:
            o.data.materials.append(m)
    o.data.update()
    bpy.data.meshes.remove(keep)
    return True


def decimate(o, tris):
    from .core import triangles
    t = triangles(o)
    if t > tris:
        if quads(o, tris):
            return o
        m = o.modifiers.new("d", "DECIMATE")
        m.ratio = tris / t
        m.use_symmetry, m.symmetry_axis = True, "X"
        apply_mod(o, m)
        o.data.polygons.foreach_set("use_smooth", [True] * len(o.data.polygons))
    return o


def _grown(op, g):
    kind, lo, hi, a, k, cut = op
    if kind == "ball":
        a = (a[0], a[1] + g, a[2])
    elif kind == "limb":
        a = (a[0], a[1], a[2] + g, a[3] + g, a[4])
    elif kind == "box":
        a = (a[0], a[1] + g, a[2], a[3] + g)
    elif kind == "field":
        a = (a[0], a[1] + g, a[2])
    else:
        a = (a[0], a[1], a[2] + g)
    return (kind, lo - g, hi + g, a, k, cut)


def _ball(P, c, r, R):
    q = P - c
    if R is not None:
        q = q @ R.T
    k0 = np.linalg.norm(q / r, axis=-1)
    k1 = np.linalg.norm(q / (r * r), axis=-1)
    return np.where(k1 > 1e-9, k0 * (k0 - 1) / np.maximum(k1, 1e-9), -r.min())


def _limb(P, a, b, r1, r2, flat):
    ab = b - a
    L = float(ab @ ab) or 1e-9
    t = (P - a) @ ab / L
    u = np.clip(t, 0, 1)
    d = np.linalg.norm(P - a - u[..., None] * ab, axis=-1) - (r1 + (r2 - r1) * u)
    if flat:
        l = L ** 0.5
        axis = np.linalg.norm(P - a - t[..., None] * ab, axis=-1) - (r1 + (r2 - r1) * u)
        d = np.maximum(axis, np.maximum(-t, t - 1) * l)
    return d


def _box(P, c, s, R, r):
    q = P - c
    if R is not None:
        q = q @ R.T
    q = np.abs(q) - (s - r)
    return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(-1), 0) - r


def _field(P, f, g, planes):
    d = f(P) - g
    for n, k in planes:
        d = np.maximum(d, P @ n - k)
    return d


def _ring(P, c, R, r):
    q = P - c
    return np.hypot(np.hypot(q[..., 0], q[..., 1]) - R, q[..., 2]) - r


_DIST = {"ball": _ball, "limb": _limb, "box": _box, "ring": _ring, "field": _field}


def _inside(self, pts):
    """Distancia aproximada de cada punto a la superficie (negativa = dentro)."""
    d = np.full(len(pts), 1e3, np.float32)
    for kind, _, _, args, k, cut in self.ops:
        e = _DIST[kind](pts, *args)
        q = np.clip(0.5 + 0.5 * (d - e) / k, 0, 1)
        d = np.maximum(d, -e) if cut else d * (1 - q) + e * q - k * q * (1 - q)
    return d


Clay.inside = _inside
