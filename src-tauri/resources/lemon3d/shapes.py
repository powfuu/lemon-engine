"""Formas duras y piezas de entorno. Todas devuelven un objeto de Blender con el pivote en su origen."""
import math
import random as _random
import bmesh
import bpy
from .core import V, ModelError, apply_mod, activate, link, make_mesh
from .mat import toon

DEFAULT = "#9aa0ab"


def _mat(m):
    return toon(m) if isinstance(m, str) else m or toon(DEFAULT)


def _bm(name, build, mat, at=(0, 0, 0), smooth_=False, bevel_=0.0):
    bm = bmesh.new()
    build(bm)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(_mat(mat))
    o = link(bpy.data.objects.new(name, me))
    o.location = at
    if bevel_:
        bevel(o, bevel_)
    if smooth_:
        smooth(o)
    return o


def box(size=(1, 1, 1), at=(0, 0, 0), mat=None, bevel=0.0, name="box"):
    s = (size,) * 3 if isinstance(size, (int, float)) else size
    def b(bm):
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=s, verts=bm.verts)
    return _bm(name, b, mat, at, bevel_=bevel)


def cylinder(radius=0.5, height=1, at=(0, 0, 0), mat=None, sides=24, bevel=0.0, name="cylinder"):
    return cone(radius, radius, height, at, mat, sides, bevel, name)


def cone(r1=0.5, r2=0.0, height=1, at=(0, 0, 0), mat=None, sides=24, bevel=0.0, name="cone"):
    """r1 abajo, r2 arriba. Centrado en `at`."""
    return _bm(name, lambda bm: bmesh.ops.create_cone(bm, cap_ends=True, segments=sides, radius1=r1, radius2=r2, depth=height), mat, at, True, bevel)


def sphere(radius=0.5, at=(0, 0, 0), mat=None, detail=3, name="sphere"):
    r = (radius,) * 3 if isinstance(radius, (int, float)) else radius
    def b(bm):
        bmesh.ops.create_icosphere(bm, subdivisions=detail, radius=1)
        bmesh.ops.scale(bm, vec=r, verts=bm.verts)
    return _bm(name, b, mat, at, True)


def torus(radius=0.5, thickness=0.1, at=(0, 0, 0), mat=None, sides=32, name="torus"):
    c = [(radius + thickness * math.cos(a), thickness * math.sin(a)) for a in (2 * math.pi * i / 12 for i in range(12))]
    return lathe(c + c[:1], at, mat, sides, name)


def lathe(profile, at=(0, 0, 0), mat=None, sides=32, name="lathe"):
    """Revoluciona un perfil [(radio, altura), …] alrededor de Z: jarrones, columnas, cálices, ruedas."""
    if len(profile) < 2:
        raise ModelError("lathe() necesita al menos 2 puntos (radio, altura)")
    vs, fs, n = [], [], len(profile)
    for s in range(sides):
        a = 2 * math.pi * s / sides
        vs += [(r * math.cos(a), r * math.sin(a), z) for r, z in profile]
    for s in range(sides):
        t = (s + 1) % sides
        fs += [(s * n + i, t * n + i, t * n + i + 1, s * n + i + 1) for i in range(n - 1)]
    o = _clean(make_mesh(name, vs, fs, _mat(mat)))
    o.location = at
    return smooth(o)


def extrude(points, depth=0.1, at=(0, 0, 0), mat=None, bevel=0.0, name="extrude"):
    """Extruye un contorno 2D [(x, z), …] a lo largo de Y, centrado: espadas, escudos, placas, letras."""
    def b(bm):
        f = bm.faces.new([bm.verts.new((x, -depth / 2, z)) for x, z in points])
        r = bmesh.ops.extrude_face_region(bm, geom=[f])
        bmesh.ops.translate(bm, vec=(0, depth, 0), verts=[g for g in r["geom"] if isinstance(g, bmesh.types.BMVert)])
    return _bm(name, b, mat, at, bevel_=bevel)


def catmull(pts, per=6):
    """Curva suave que pasa por los puntos."""
    p = [V(x) for x in pts]
    if len(p) < 3:
        return [p[0].lerp(p[-1], i / per) for i in range(per + 1)]
    q, out = [p[0] * 2 - p[1]] + p + [p[-1] * 2 - p[-2]], []
    for i in range(1, len(q) - 2):
        a, b, c, d = q[i - 1:i + 3]
        for s in range(per):
            t = s / per
            out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return out + [p[-1]]


def tube(points, radius=0.05, at=(0, 0, 0), mat=None, sides=10, detail=6, name="tube", flat=1.0, side=None):
    """Tubo por una curva. radius: número o función t(0..1)→radio. flat<1 lo aplasta; side: dirección del ancho."""
    path = catmull(points, detail)
    rad = radius if callable(radius) else (lambda t: radius)
    n, vs, fs = len(path), [], []
    prev = V(side) if side else None
    for i, p in enumerate(path):
        tan = (path[min(n - 1, i + 1)] - path[max(0, i - 1)]).normalized()
        ref = prev or (V((0, 0, 1)) if abs(tan.z) < 0.9 else V((1, 0, 0)))
        u = ref - tan * ref.dot(tan)
        u = u.normalized() if u.length > 1e-6 else tan.orthogonal().normalized()
        prev, w, r = u, tan.cross(u), max(1e-5, rad(i / (n - 1)))
        vs += [p + u * (r * math.cos(a)) + w * (r * flat * math.sin(a)) for a in (2 * math.pi * k / sides for k in range(sides))]
    for i in range(n - 1):
        fs += [(i * sides + k, i * sides + (k + 1) % sides, (i + 1) * sides + (k + 1) % sides, (i + 1) * sides + k) for k in range(sides)]
    fs += [tuple(range(sides))[::-1], tuple(range((n - 1) * sides, n * sides))]
    o = _clean(make_mesh(name, vs, fs, _mat(mat)))
    o.location = at
    return o


def plate(size=(1, 1), at=(0, 0, 0), mat=None, name="plate"):
    """Plano horizontal."""
    return _bm(name, lambda bm: (bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5), bmesh.ops.scale(bm, vec=(size[0], size[1], 1), verts=bm.verts)), mat, at)


def from_mesh(verts, faces, mat=None, name="mesh"):
    """Malla a mano: vértices [(x,y,z)] y caras [(i,j,k[,l])]."""
    return make_mesh(name, verts, faces, _mat(mat), smooth=False)


def _clean(o, dist=1e-5):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=dist)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    return o


def smooth(o, angle=40):
    """Sombreado suave salvo en aristas más cerradas que `angle` grados."""
    activate(o)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
    return o


def bevel(o, width=0.01, segments=2):
    m = o.modifiers.new("b", "BEVEL")
    m.width, m.segments, m.limit_method = width, segments, "ANGLE"
    return smooth(apply_mod(o, m))


def boolean(a, b, op="cut", keep=False):
    """op: 'cut' resta b de a, 'join' une, 'keep' deja la intersección. b desaparece salvo keep=True."""
    ops = {"cut": "DIFFERENCE", "join": "UNION", "keep": "INTERSECT"}
    if op not in ops:
        raise ModelError("boolean(): op debe ser 'cut', 'join' o 'keep'")
    bpy.context.view_layer.update()
    m = a.modifiers.new("bool", "BOOLEAN")
    m.operation, m.object, m.solver = ops[op], b, "EXACT"
    apply_mod(a, m)
    if not keep:
        bpy.data.objects.remove(b, do_unlink=True)
    return a


def _bake(o):
    activate(o)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return o


def _each(o, fn):
    for x in o if isinstance(o, (list, tuple)) else [o]:
        fn(x)
    return o


def move(o, by):
    return _each(o, lambda x: setattr(x, "location", x.location + V(by)))


def rotate(o, deg, around=None):
    """Gira (x,y,z) grados alrededor de su origen, o del punto `around`."""
    from mathutils import Euler, Matrix
    R = Euler([math.radians(a) for a in deg]).to_matrix().to_4x4()
    def f(x):
        bpy.context.view_layer.update()
        c = V(around) if around else x.matrix_world.translation.copy()
        x.matrix_world = Matrix.Translation(c) @ R @ Matrix.Translation(-c) @ x.matrix_world
    return _each(o, f)


def scale(o, k):
    k = (k,) * 3 if isinstance(k, (int, float)) else k
    return _each(o, lambda x: setattr(x, "scale", V(a * b for a, b in zip(x.scale, k))))


def copy(o):
    n = o.copy()
    n.data = o.data.copy()
    return link(n)


def join(objs, name=None):
    """Une en un solo objeto (conserva los materiales)."""
    objs = [o for o in objs if o]
    if not objs:
        raise ModelError("join() recibió una lista vacía")
    for o in objs:
        for m in list(o.modifiers):
            apply_mod(o, m)
    activate(objs[0])
    for o in objs:
        o.select_set(True)
    if len(objs) > 1:
        bpy.ops.object.join()
    o = _bake(bpy.context.view_layer.objects.active)
    o.name = name or o.name
    return o


def mirror(o, axis="x"):
    """Copia simétrica respecto al centro del mundo."""
    n = _bake(copy(o))
    i = "xyz".index(axis)
    for v in n.data.vertices:
        v.co[i] *= -1
    n.data.flip_normals()
    return n


def array(o, count, step):
    """`count` objetos en total, separados por `step`."""
    out = [o]
    for i in range(1, count):
        c = copy(o)
        c.location = o.location + V(step) * i
        out.append(c)
    return out


def scatter(o, count, area=(5, 5), seed=1, size=(0.8, 1.2), avoid=0.0):
    """Reparte copias al azar sobre el suelo. avoid: distancia mínima entre ellas."""
    r, out, tries = _random.Random(seed), [], 0
    while len(out) < count and tries < count * 40:
        tries += 1
        p = V((r.uniform(-0.5, 0.5) * area[0], r.uniform(-0.5, 0.5) * area[1], 0))
        if any((p - V(q.location)).length < avoid for q in out):
            continue
        c = copy(o)
        c.location = p + V((0, 0, o.location.z))
        c.rotation_euler.z = r.uniform(0, math.tau)
        c.scale = o.scale * r.uniform(*size)
        out.append(c)
    bpy.data.objects.remove(o, do_unlink=True)
    return out


def displace(o, strength=0.05, size=0.5, seed=1):
    """Irregularidad natural en la superficie."""
    from mathutils import noise
    off = V((seed * 13.7, seed * 7.3, seed * 3.1))
    ns = [v.normal.copy() for v in o.data.vertices]
    for v, n in zip(o.data.vertices, ns):
        v.co += n * noise.noise(v.co / size + off) * strength
    o.data.update()
    return o


# ---- Piezas de entorno -------------------------------------------------------------------------

def rock(size=1.0, at=(0, 0, 0), mat="#6f7480", seed=1, detail=3):
    o = displace(displace(sphere(0.5 * size, mat=mat, detail=detail, name="rock"), 0.45 * size, 0.6 * size, seed), 0.12 * size, 0.18 * size, seed + 9)
    for v in o.data.vertices:
        v.co.z = max(v.co.z * 0.75, -0.18 * size)
    o.data.update()
    o.location = V(at) + V((0, 0, 0.18 * size))
    return smooth(_clean(o), 28)


def tree(height=4.0, at=(0, 0, 0), trunk="#5b4636", leaves="#4c7a4a", seed=1, dead=False):
    """Árbol estilizado; dead=True solo ramas."""
    r = _random.Random(seed)
    pts = [V((0, 0, 0))]
    for i in range(1, 5):
        pts.append(V((r.uniform(-1, 1) * 0.05 * height * i / 2, r.uniform(-1, 1) * 0.05 * height * i / 2, height * 0.16 * i)))
    parts = [tube(pts, lambda t: height * 0.045 * (1 - 0.72 * t), mat=trunk, sides=8)]
    tips = [pts[-1]]
    for i in range(6 if dead else 4):
        a, base = i * 2.4 + r.random(), pts[2 + i % 3]
        end = base + V((math.cos(a), math.sin(a), r.uniform(0.5, 1.0))) * height * r.uniform(0.16, 0.26)
        mid = base.lerp(end, 0.5) + V((0, 0, -0.02 * height))
        parts.append(tube([base, mid, end], lambda t: height * 0.02 * (1 - 0.8 * t), mat=trunk, sides=6))
        tips.append(end)
    if not dead:
        c = Clay_(height * 0.035)
        for t in tips:
            c.ball(t + V((0, 0, height * 0.06)), height * r.uniform(0.13, 0.19), blend=height * 0.05)
        parts.append(c.mesh("leaves", _mat(leaves), tris=2500))
    o = join(parts, "tree")
    o.location = at
    return o


def Clay_(voxel):
    from .clay import Clay
    return Clay(voxel)


def stairs(steps=8, width=1.5, rise=0.18, run=0.28, at=(0, 0, 0), mat=None):
    """Escalera maciza que sube hacia +Y."""
    o = join([box((width, run * (steps - i), rise), (0, run * (steps + i) / 2, rise * (i + 0.5)), mat, bevel=min(rise, run) * 0.06) for i in range(steps)], "stairs")
    o.location = at
    return o


def column(height=3.0, radius=0.25, at=(0, 0, 0), mat=None, flutes=0):
    r, h = radius, height
    o = lathe([(0, 0), (r * 1.5, 0), (r * 1.5, h * 0.04), (r * 1.2, h * 0.07), (r, h * 0.1), (r * 0.88, h * 0.9), (r * 1.15, h * 0.93), (r * 1.45, h * 0.96), (r * 1.45, h), (0, h)], mat=mat, sides=max(24, flutes * 2), name="column")
    o.location = at
    return o


def arch(width=2.0, height=3.0, depth=0.5, thickness=0.35, at=(0, 0, 0), mat=None, pointed=False, segments=12):
    """Arco de medio punto, o gótico con pointed=True. Apoya en el suelo."""
    def curve(w, top):
        spring = height - width / 2 if not pointed else height - width * 0.8
        out = [(-w, 0), (-w, spring)]
        for i in range(1, segments):
            t = i / segments
            if pointed:
                x = -w + 2 * w * t
                out.append((x, spring + (top - spring) * (1 - abs(x / w) ** 1.7)))
            else:
                a = math.pi * (1 - t)
                out.append((w * math.cos(a), spring + (top - spring) * math.sin(a)))
        return out + [(w, spring), (w, 0)]
    a, b = curve(width / 2 + thickness, height + thickness), curve(width / 2, height)
    n, vs, fs = len(a), [], []
    for y in (-depth / 2, depth / 2):
        vs += [(x, y, z) for x, z in a] + [(x, y, z) for x, z in b]
    for i in range(n - 1):
        fs += [(i, i + 1, n + i + 1, n + i), (2 * n + i, 3 * n + i, 3 * n + i + 1, 2 * n + i + 1), (i, 2 * n + i, 2 * n + i + 1, i + 1), (n + i, n + i + 1, 3 * n + i + 1, 3 * n + i)]
    fs += [(0, n, 3 * n, 2 * n), (n - 1, 3 * n - 1, 4 * n - 1, 2 * n - 1)]
    o = _clean(make_mesh("arch", vs, fs, _mat(mat)))
    o.location = at
    return smooth(o)
