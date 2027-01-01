"""Relieve de la ropa: pliegues y arrugas con geometría, y bandas lisas alrededor del cuerpo."""
import math
import random
import numpy as np
from mathutils import Matrix
from mathutils.bvhtree import BVHTree
import bpy
from .core import V, lerp, make_mesh


def _hits(o, rays):
    """Puntos y normales donde cada rayo (origen, dirección) toca la pieza; None si ninguno la toca."""
    tree = BVHTree.FromObject(o, bpy.context.evaluated_depsgraph_get())
    got = [h[:2] for h in (tree.ray_cast(a, d) for a, d in rays) if h[0]]
    return got if len(got) > 2 else None


def crease(o, line, width, depth):
    """Hunde un surco a lo largo de line [(punto, normal), …] y levanta sus labios. Medidas en metros."""
    me = o.data
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    P, N = np.array([p for p, _ in line], np.float32), np.array([n for _, n in line], np.float32)
    near = np.nonzero(((co > P.min(0) - 3 * width) & (co < P.max(0) + 3 * width)).all(1))[0]
    if not len(near):
        return
    best, where = np.full(len(near), 1e9, np.float32), np.zeros(len(near), np.float32)
    for i in range(len(P) - 1):
        ab = P[i + 1] - P[i]
        t = np.clip((co[near] - P[i]) @ ab / max(1e-12, float(ab @ ab)), 0, 1)
        d = np.linalg.norm(co[near] - P[i] - t[:, None] * ab, axis=1)
        m = d < best
        best[m], where[m] = d[m], (i + t[m])
    s = where / (len(P) - 1)
    q = best / width
    k = depth * np.sin(np.pi * s.clip(0.02, 0.98)) ** 0.7 * (0.55 * np.exp(-((q - 1.5) / 0.6) ** 2) - np.exp(-q * q))
    i = where.astype(int).clip(0, len(P) - 2)
    f = (where - i)[:, None]
    n = N[i] * (1 - f) + N[i + 1] * f
    co[near] += (n / np.linalg.norm(n, axis=1, keepdims=True).clip(1e-6)) * k[:, None]
    me.vertices.foreach_set("co", co.ravel())
    me.update()


def limb_creases(o, at, axis, face, U, count=3, gap=0.13, arc=75, depth=0.022, width=0.05, seed=1):
    """Arrugas en arco alrededor de una articulación, por el lado hacia el que dobla (face)."""
    r, axis = random.Random(seed), V(axis).normalized()
    face = V(face) - axis * V(face).dot(axis)
    face.normalize()
    for i in range(count):
        c = V(at) + axis * (i - (count - 1) / 2 + r.uniform(-0.15, 0.15)) * gap * U
        tilt, mid, half = r.uniform(-0.10, 0.10) * U, r.uniform(-18, 18), arc * r.uniform(0.7, 1.0)
        rays = []
        for j in range(11):
            t = j / 5 - 1
            d = Matrix.Rotation(math.radians(mid + half * t), 3, axis) @ face
            rays.append((c + d * 0.5 * U + axis * (tilt * t + 0.05 * U * t * t), -d))
        line = _hits(o, rays)
        if line:
            crease(o, line, width * U, depth * U * r.uniform(0.75, 1.2))


def pull_creases(o, points, view, U, depth=0.018, width=0.05):
    """Arrugas de tensión: points [((u, z), (u, z)), …] en metros vistos desde view."""
    a = math.radians(view)
    out, side = V((math.sin(a), -math.cos(a), 0)), V((math.cos(a), math.sin(a), 0))
    for (u0, z0), (u1, z1) in points:
        bow = 0.05 * U
        rays = [(side * lerp(u0, u1, t) + V((0, 0, lerp(z0, z1, t) - bow * math.sin(math.pi * t))) + out * 5 * U, -out) for t in (i / 10 for i in range(11))]
        line = _hits(o, rays)
        if line:
            crease(o, line, width * U, depth * U)


def _hull(co, z, h, n=96):
    """Contorno convexo y suave de los puntos alrededor de la altura z: (centro y, radio por ángulo)."""
    q = co[np.abs(co[:, 2] - z) < h]
    if len(q) < 8:
        return None
    y = float((q[:, 1].min() + q[:, 1].max()) / 2)
    a = np.arange(n) * math.tau / n
    D = np.stack([np.sin(a), -np.cos(a)], 1)
    sup = ((q[:, :2] - [0, y]) @ D.T).max(0)  # función soporte: la envolvente convexa
    c = np.clip(D @ D.T, 1e-3, None)
    r = np.where(D @ D.T > 0.02, sup[None] / c, 1e9).min(1)
    for _ in range(6):
        r = np.maximum(r, (np.roll(r, 1) + np.roll(r, -1)) / 2) * 0.5 + (np.roll(r, 1) + np.roll(r, -1)) * 0.25
    return y, r


def band(objs, z, height, thick, name, material, gap=0.002):
    """Banda lisa de sección redondeada que rodea las piezas a la altura z."""
    co = np.array([v.co[:] for o in objs for v in o.data.vertices])
    top, low = _hull(co, z + height * 0.4, height * 0.35), _hull(co, z - height * 0.4, height * 0.35)
    if not top or not low:
        return None
    n, e = len(top[1]), min(thick, height) * 0.35
    prof = [(0, -0.5 * height), (thick - e, -0.5 * height), (thick, -0.5 * height + e), (thick, 0), (thick, 0.5 * height - e), (thick - e, 0.5 * height), (0, 0.5 * height), (0, 0)]
    vs = []
    for d, h in prof:
        t = h / height + 0.5
        for j in range(n):
            a, r = j * math.tau / n, lerp(low[1][j], top[1][j], t) + gap + d
            vs.append((r * math.sin(a), lerp(low[0], top[0], t) - r * math.cos(a), z + h))
    m = len(prof)
    return make_mesh(name, vs, [(i * n + j, i * n + (j + 1) % n, (i + 1) % m * n + (j + 1) % n, (i + 1) % m * n + j) for i in range(m) for j in range(n)], material)


def fold_plan(count, seed):
    """Pliegues de una falda: (ángulo, altura a la que nacen 0..1, fuerza, deriva)."""
    r = random.Random(seed)
    return [(math.tau * (i + r.uniform(-0.24, 0.24)) / count, r.uniform(0.04, 0.42), r.uniform(0.6, 1.15), r.uniform(-0.07, 0.07)) for i in range(count)]


def fold_columns(plan, n):
    """Ángulos de las columnas de la falda, más juntas en los valles para que el pliegue salga nítido."""
    a = np.linspace(0, math.tau, 4001)
    w = np.ones_like(a)
    for p in plan:
        d = (a - p[0] + math.pi) % math.tau - math.pi
        w += 2.4 * np.exp(-(d / 0.075) ** 2)
    c = np.concatenate([[0], np.cumsum((w[1:] + w[:-1]) / 2)])
    return np.interp(np.arange(n) / n * c[-1], c, a)


def fold_depth(plan, a, t):
    """Desplazamiento radial (-1 valle … +0.28 cresta) en los ángulos a, a la altura t (0 cintura, 1 bajo)."""
    out, gap = np.zeros_like(a), math.tau / max(1, len(plan))
    for p0, top, k, _ in plan:
        g = min(1.0, max(0.0, (t - top) / (1 - top))) ** 0.8 * k
        d = np.abs((a - p0 + math.pi) % math.tau - math.pi) / gap
        out += g * (0.28 * np.exp(-((d - 0.36) / 0.17) ** 2) - np.exp(-(d / 0.15) ** 1.4))
    return out
