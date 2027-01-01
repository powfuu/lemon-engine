"""Piezas detalladas de vestuario y armadura para Character: con volumen propio, no pintadas sobre el cuerpo."""
import math
import random
import bpy
import numpy as np
from mathutils import Matrix
from mathutils.bvhtree import BVHTree
from .core import V, ModelError, apply_mod, lerp, make_mesh, mix
from .clay import Clay
from .mat import glow, shade_of, toon
from .shapes import _bake, catmull, box, join, lathe, sphere, torus, tube


def _orient(o, at, up):
    """Lleva una pieza hecha sobre el eje Z a `at`, con su Z mirando a `up`."""
    _bake(o)
    o.data.transform(Matrix.Translation(V(at)) @ V(up).normalized().to_track_quat("Z", "Y").to_matrix().to_4x4())
    return o


def _metal(color):
    return toon(color, mix(color, "#3b4054", 0.50), cut=0.10, highlight=mix(color, "#ffffff", 0.75)) if isinstance(color, str) else color


class Outfit:
    """Métodos de Character. Medidas en unidades del cuerpo (c.U) salvo que se diga otra cosa."""

    def surface(self, u, z, view=0, parts=None):
        """Punto exterior y normal del personaje visto desde `view` grados (0 frente, 90 su izquierda, 180 espalda). u: desplazamiento lateral y z: altura, en metros."""
        a = math.radians(view)
        out, side = V((math.sin(a), -math.cos(a), 0)), V((math.cos(a), math.sin(a), 0))
        dg, best = bpy.context.evaluated_depsgraph_get(), None
        for o in parts or [o for o in self.objects if not o.get("l3_flat")]:
            key = (o.name, len(o.data.vertices))
            tree = self._trees.get(key) or self._trees.setdefault(key, BVHTree.FromObject(o, dg))
            p, n, _, d = tree.ray_cast(side * u + V((0, 0, z)) + out * self.height * 2, -out)
            if p and (best is None or d < best[2]):
                best = (p, n, d)
        return best and best[:2]

    def stroke(self, part, points, width=0.03, color=None, view=0, name="Trazo"):
        """Costura, arruga o pliegue pegado a una pieza. points: [(u, z), …] en metros vistos desde `view`; width: número o (inicio, fin) en c.U. Sin color usa la sombra de la pieza."""
        o = self.part(part) if isinstance(part, str) else part
        base = next((m.get("l3_color") for m in o.data.materials if m and m.get("l3_color")), "#888888")
        w0, w1 = (width if hasattr(width, "__len__") else (width, width))
        pts = [V((p[0], 0, p[1])) for p in points]
        pts = catmull(pts, 6) if len(pts) > 2 else [pts[0].lerp(pts[1], i / 14) for i in range(15)]
        a, nx = math.radians(view), 6
        out, vs, fs, ok = V((math.sin(a), -math.cos(a), 0)), [], [], []
        for i, p in enumerate(pts):
            t = i / (len(pts) - 1)
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            n = V((-d.z, 0, d.x))
            w = lerp(w0, w1, t) * self.U * 0.5
            if not hasattr(width, "__len__"):
                w *= max(0.12, math.sin(math.pi * min(1, max(0, t))) ** 0.5)
            for j in range(nx + 1):
                q = p + n * w * (j / nx * 2 - 1)
                hit = self.surface(q.x, q.z, view, [o])
                ok.append(bool(hit))
                vs.append(hit[0] + (hit[1] * 0.6 + out * 0.4) * 0.0016 * self.height if hit else V((0, 0, 0)))
        for i in range(len(pts) - 1):
            for j in range(nx):
                q = [i * (nx + 1) + j, i * (nx + 1) + j + 1, (i + 1) * (nx + 1) + j + 1, (i + 1) * (nx + 1) + j]
                if all(ok[k] for k in q) and max((vs[k] - vs[q[0]]).length for k in q) < 0.35 * self.U:
                    fs.append(q)
        if not fs:
            raise ModelError(f"El trazo no toca «{o.name}» desde view={view}: revisa los puntos (u, z) en metros")
        used = sorted({k for f in fs for k in f})
        ix = {k: i for i, k in enumerate(used)}
        s = make_mesh(name, [tuple(vs[k]) for k in used], [[ix[k] for k in f] for f in fs], glow(color or shade_of(base, 0.72)))
        f0 = s.data.polygons[0]
        if sum(p.normal.dot(out) * p.area for p in s.data.polygons) < 0 or f0 is None:
            s.data.flip_normals()
        s["l3_flat"] = True
        if o.get("l3_cloth"):
            s["l3_cloth"] = True
        self._keep(s, self.rigid.get(o.name))
        return self

    def folds(self, part="Falda", count=12, top=0.75, width=0.16, color=None, seed=1):
        """Pliegues de sombra en cuña que nacen arriba y se abren hasta el bajo, a distintas alturas."""
        o, r = self.part(part), random.Random(seed)
        zs = [v.co.z for v in o.data.vertices]
        lo, hi = min(zs), max(zs)
        real = o.get("l3_folds")
        if real:  # la falda ya los tiene esculpidos: la sombra va al fondo de cada valle
            for i in range(0, len(real), 4):
                a, born, k, drift = real[i:i + 4]
                self.stroke(o, [(0, lerp(hi, lo, min(0.85, born + 0.22))), (0, lo + 0.0025 * self.height)], (0.004, width * 0.55 * k), color, view=math.degrees(a + drift * 0.7), name=f"Pliegue{i // 4}")
            return self
        for i in range(count):
            z = lo + (hi - lo) * top * r.uniform(0.45, 1.0)
            hem = lo + 0.0025 * self.height
            self.stroke(o, [(0, z), (r.uniform(-0.05, 0.05) * self.U, hem)], (0.004, width * r.uniform(0.6, 1.25)), color, view=360 * (i + r.uniform(-0.22, 0.22)) / count, name=f"Pliegue{i}")
        return self

    def pauldrons(self, color="#c3c5cc", size=1.0, rim=None, tilt=30, name="Hombrera"):
        """Hombreras de metal: cúpula con reborde. tilt: grados hacia arriba."""
        self._need("skin_obj", "body()", "pauldrons()")
        U, r = self.U, 0.36 * self.U * size
        for side, m in (("Left", 1), ("Right", -1)):
            arc = [(r * math.cos(a), r * 0.72 * math.sin(a)) for a in (math.radians(x) for x in range(0, 91, 10))]
            dome = lathe([(r * 0.90, -0.05 * r)] + arc[:-1] + [(0.0, arc[-1][1])], mat=_metal(color), sides=36)
            ring = torus(r * 1.03, 0.11 * r, mat=_metal(rim or color), sides=36)
            o = join([dome, ring], f"{name}_{side}")
            o.data.transform(Matrix.Diagonal((1.0, 1.12, 1, 1)))
            t = math.radians(tilt)
            up = V((m * math.cos(t), -0.10, math.sin(t)))
            _orient(o, self.J[side + "arm"] + V((m * 0.08 * U, -0.01 * U, 0.02 * U)), up)
            self.attach(o, side + "Shoulder")
        return self

    def bracers(self, color="#c3c5cc", start=0.30, end=0.94, loose=0.05, rim=None, name="Brazalete"):
        """Brazaletes en el antebrazo, con banda arriba y abajo. start/end: fracción codo→muñeca."""
        self._need("skin_obj", "body()", "bracers()")
        U, k = self.U, self.U * self.k["arms"] * (1.0 if self.sex == "f" else 1.28)
        for side in ("Left", "Right"):
            a, b = self.J[side + "elbow"], self.J[side + "wrist"]
            L = (b - a).length
            rad = lambda t: float(np.interp(t, [0, 0.35, 1], [0.130, 0.140, 0.090])) * k + loose * U
            z0, z1 = start * L, end * L
            r0, r1, w, e = rad(start) + 0.02 * U, rad(end), 0.10 * U, 0.028 * U
            tube_ = lathe([(r0 - 0.03 * U, z0), (r0, z0), (r1, z1), (r1 - 0.03 * U, z1)], mat=_metal(color), sides=28)
            bands = [lathe([(ra, z), (ra + e, z + 0.02 * U), (rb + e, z + w - 0.02 * U), (rb, z + w)], mat=_metal(rim or color), sides=28)
                     for z, ra, rb in ((z0 - 0.02 * U, r0, r0 - 0.005 * U), (z1 - w + 0.02 * U, r1 + 0.005 * U, r1))]
            self.attach(_orient(join([tube_, *bands], f"{name}_{side}"), a, b - a), side + "LowerArm")
        return self

    def capelet(self, color="#8d7f66", length=0.45, point=0.0, collar=0.30, opening=0.16, name="Esclavina", tris=2600, **mat):
        """Capa corta sobre los hombros con cuello alzado y abertura en V delante. length: caída desde el cuello (c.U); point: cuánto sube el bajo delantero hacia el centro (0 recto, 0.5 deja ver el escote)."""
        U, J = self.U, self.J
        g = (0.018 if self.fields else 0.034) * self.height / 1.65
        c = self._neck(self._torso(Clay(), g), g * 0.6)
        n = J["neck"]
        low = n.z - length * U
        if self.fields:  # el cuello lo hace la pieza de abajo
            c.box((0, 0, n.z + 3.04 * U), (6 * U, 6 * U, 6 * U), 0, 0.004, cut=True)
        c.box((0, 0, low - 2 * U), (6 * U, 6 * U, 4 * U), 0, 0.01, cut=True)
        if point:  # bajo delantero en chevrón: dos planos que se cruzan en el centro
            t = math.atan2(point, 0.62)
            for m in (1, -1):
                nx, nz = math.sin(t), math.cos(t)  # normal del corte
                p = V((0, -1.0 * U, low + point * U))
                q = p + V((m * math.cos(t) * 1.0 * U, 0, -math.sin(t) * 1.0 * U)) - V((m * nx, 0, nz)) * 1.0 * U
                c.box(q, (2.0 * U, 1.9 * U, 2.0 * U), 0, 0.004, rot=(0, m * math.degrees(t), 0), cut=True)
        c.box((J["Leftarm"].x * 0.90 + 1.5 * U, 0, n.z - 0.5 * U), (3 * U, 4 * U, 4 * U), 0, 0.01, cut=True, mirror=True)  # deja libre el hombro
        r = (0.165 if self.sex == "f" else 0.235) * U * self.k["neck"]
        c.limb(n + V((0, 0, 0.12 * U)), J["chin"] + V((0, 0, 0.5 * self.H)), r + 0.05 * U, r + 0.05 * U, 0.01, cut=True)
        c.box((0, -1.0 * U, n.z + 0.10 * U), (opening * U, 1.9 * U, 0.8 * U), 0, 0.004, cut=True)
        self._garment(name, c, color, tris, **mat)
        if collar:
            rows, cols, vs, fs = 6, 36, [], []
            z0, h = n.z + 0.02 * U, collar * U
            for i in range(rows + 1):
                t = i / rows
                rr = r + lerp(0.11, 0.075, t) * U + 0.05 * U * max(0, t - 0.6)
                gap = lerp(0.30, 0.62, t)
                for j in range(cols + 1):
                    a = lerp(gap, math.tau - gap, j / cols)
                    front = max(0, math.cos(a)) ** 3
                    vs.append((rr * math.sin(a), lerp(0.09, 0.055, t) * U - rr * 1.05 * math.cos(a), z0 + h * t * (1 - 0.10 * front) - 0.05 * U * front))
            for i in range(rows):
                fs += [(i * (cols + 1) + j, i * (cols + 1) + j + 1, (i + 1) * (cols + 1) + j + 1, (i + 1) * (cols + 1) + j) for j in range(cols)]
            o = make_mesh(name + "_cuello", vs, fs, toon(color, **mat) if isinstance(color, str) else color)
            s = o.modifiers.new("t", "SOLIDIFY")
            s.thickness, s.offset = 0.035 * U, 0
            apply_mod(o, s)
            self._keep(o, "Neck")
        return self

    def shoes(self, color="#5a1f2b", straps=0, opening=0.55, sole="#1d1520", loose=0.01, name="Zapatos", tris=3400, **mat):
        """Zapato bajo, con tiras sobre el empeine (straps) si se piden. opening 0..1: cuánto empeine deja ver."""
        U, f, J = self.U, self.k["feet"], self.J
        g = 0.006 * self.height / 1.65 + loose * 0.4
        c = self._feet(Clay(), g)
        c.box((0, 0, -U), (4 * U, 4 * U, 2 * U), 0, 0.003, cut=True)
        an, ba = J["Leftankle"], J["Leftball"]
        y1 = lerp(-0.05 * U, ba.y * 1.08, opening)
        c.limb(V((an.x, 0.06 * U, 0.46 * U)), V((an.x, y1, 0.33 * U * f)), 0.21 * U, 0.145 * U, 0.02 * U, cut=True, mirror=True)
        c.box((0, 0, 0.32 * U * f + U), (4 * U, 4 * U, 2 * U), 0, 0.004, cut=True)
        self._garment(name, c, color, tris, hide=False, voxel=self.height / 380, **mat)
        for i in range(straps):
            y = lerp(0.02 * U, y1 + 0.02 * U, (i + 0.5) / straps)
            s = self._feet(Clay(), g * 1.3)
            s.box((0, y + U + 0.032 * U, 0), (4 * U, 2 * U, 4 * U), 0, 0.002, cut=True)
            s.box((0, y - U - 0.032 * U, 0), (4 * U, 2 * U, 4 * U), 0, 0.002, cut=True)
            s.box((0, 0, 0.10 * U - U), (4 * U, 4 * U, 2 * U), 0, 0.002, cut=True)
            if self.fields:  # la tira cruza el empeine, no sube por la pierna
                s.box((0, 0, J["Leftankle"].z * 0.92 + U), (4 * U, 4 * U, 2 * U), 0, 0.002, cut=True)
            self._garment(f"{name}_tira{i + 1}", s, color, 900, hide=False, voxel=self.height / 420, **mat)
        s = self._feet(Clay(), g * 1.6)
        s.box((0, 0, U + 0.045 * U), (4 * U, 4 * U, 2 * U), 0, 0.002, cut=True)
        s.box((0, 0, -U), (4 * U, 4 * U, 2 * U), 0, 0.002, cut=True)
        self._garment(name + "_suela", s, sole, 700, hide=False)
        return self

    def buttons(self, rows=2, columns=2, color="#c9ccd4", gap=(0.30, 0.16), z=None, size=0.045, view=0, name="Botones"):
        """Botones con relieve sobre la ropa. gap: separación (horizontal, vertical) en c.U; z: altura del centro en metros (por defecto, sobre la cintura)."""
        U, out = self.U, []
        z = self.J["waist"].z + 0.16 * U if z is None else z
        for i in range(columns):
            for j in range(rows):
                hit = self.surface((i - (columns - 1) / 2) * gap[0] * U, z + (j - (rows - 1) / 2) * gap[1] * U, view)
                if hit:
                    r = size * U
                    out.append(_orient(lathe([(r, -0.3 * r), (r, 0.18 * r), (r * 0.95, 0.36 * r), (r * 0.80, 0.54 * r), (r * 0.55, 0.67 * r), (r * 0.28, 0.73 * r), (0, 0.75 * r)], mat=_metal(color), sides=18), hit[0], hit[1]))
        if not out:
            raise ModelError("Los botones no caen sobre ninguna pieza: revisa z y view")
        return self.attach(join(out, name), "Spine")

    def _buckle(self, y, z, color, w, h):
        """Hebilla de verdad: marco hueco y púa."""
        U, t = self.U, 0.035 * self.U
        m = _metal(color)
        P = [box((w * U, t, t), (0, y, z + s * (h * U - t) / 2), m, bevel=t * 0.25) for s in (1, -1)]
        P += [box((t, t, h * U), (s * (w * U - t) / 2, y, z), m, bevel=t * 0.25) for s in (1, -1)]
        P.append(box((w * U * 0.55, t * 0.8, t * 0.7), (-w * U * 0.20, y - t * 0.3, z), m, bevel=t * 0.2))
        return join(P, "Hebilla")

    def _layered_hair(self, m, color, length, bangs, volume, locks, seed):
        """Melena por capas: mechones anchos, curvos y en punta, con volumen y nuca en pico."""
        H, r = self.H, random.Random(seed)
        c, R, parts, rad = self.head["c"], self.head["r"], [], math.radians
        S = lambda th, ph, g: c + V(((R.x + g * H) * math.sin(th) * math.sin(ph), -(R.y + g * H) * math.sin(th) * math.cos(ph), (R.z + g * H) * math.cos(th)))
        g0 = 0.075 * volume
        self._glints = []

        shine = toon(mix(color, "#ffffff", 0.24), mix(color, "#ffffff", 0.10), cut=0.0)

        def glint(th, ph, g, width, flat):
            """Brillo del anime: trazo fino y en punta que sigue al mechón."""
            a, L = rad(th + r.uniform(-3, 3)), rad(r.uniform(9, 20))
            up = g + width * flat * 0.96
            q = [S(a - L * 0.5, ph, up - 0.012), S(a, ph, up), S(a + L * 0.7, ph, up - 0.004), S(a + L * 1.5, ph, up - 0.022)]
            w = width * r.uniform(0.22, 0.42) * H
            self._glints.append(tube(q, lambda t: w * max(0.02, math.sin(math.pi * min(1, t * 1.05)) ** 0.8), mat=shine, sides=5, detail=4, flat=0.25, side=V((math.cos(ph), math.sin(ph), 0))))

        dark, light = glow(mix(color, "#000000", 0.45)), glow(mix(color, "#ffffff", 0.09))

        def strands(pts, width, flat, n=3):
            """Líneas finas a lo largo del mechón: separan el pelo en hebras."""
            for _ in range(n):
                k, u = r.uniform(-0.62, 0.62), r.uniform(0.0, 0.12)
                q = [V(p) for p in pts]
                out = [(p - c).normalized() for p in q]
                side = V((0, 0, 1)).cross(V((q[len(q) // 2] - c).xy.to_3d()))
                side = side.normalized() if side.length > 1e-5 else V((1, 0, 0))
                lift = width * flat * math.sqrt(max(0.05, 1 - k * k))
                q = [p + o * lift * H * (1.03 if 0 < i < len(q) - 2 else 0.6) + side * k * width * H * (1 if i < len(q) - 2 else 0.5) for i, (p, o) in enumerate(zip(q, out))]
                w = H * r.uniform(0.004, 0.008)
                self._glints.append(tube(q[1:-1], lambda t: w * max(0.05, math.sin(math.pi * min(1, t + u)) ** 0.6), mat=dark if r.random() < 0.7 else light, sides=3, detail=4, flat=0.5))

        def lock(pts, width, flat=0.34, detail=4, sides=7, swell=0.35):
            """Mechón: nace fino, engorda en `swell` y acaba en punta afilada."""
            prof = lambda t: H * width * max(0.004, (0.55 + 0.45 * min(1, t / swell)) * (1 - max(0, (t - swell) / (1 - swell)) ** 1.35))
            q = V(pts[len(pts) // 2]) - c
            side = V((0, 0, 1)).cross(V((q.x, q.y, 0)))
            parts.append(tube(pts, prof, mat=m, sides=sides, detail=detail, flat=flat, side=side if side.length > 1e-5 else None))

        cap = Clay()
        cap.ball(c, R + V((0.045 * H * volume,) * 3), 0.02 * H)
        cap.ball(c + V((0, 0.02 * H, 0.10 * H)), (R.x + (g0 + 0.055) * H, R.y + (g0 + 0.05) * H, R.z - 0.10 * H + (g0 + 0.062) * H), 0.03 * H)
        cap.ball(c + V((0, -0.52 * H, -0.24 * H)), (0.35 * H, 0.42 * H, 0.42 * H), 0.03 * H, cut=True)
        cap.box(c + V((0, 0, -0.74 * H)), (H, H, 0.62 * H), blend=0.03 * H, cut=True)
        parts.append(cap.mesh("cap", m, voxel=H / 45, smooth=2, tris=1200))
        # tres capas: interior larga, media y corona corta; cada una tapa el arranque de la anterior
        for layer, (n, drop, wide, grow, start) in enumerate(((locks, 1.0, 0.105, 0.0, 30), (int(locks * 0.8), 0.82, 0.118, 0.030, 14), (int(locks * 0.55), 0.60, 0.125, 0.050, 4))):
            for i in range(n):
                ph = lerp(rad(62), rad(298), (i + (0.5 if layer % 2 else 0.0)) / (n - 0.5)) + r.uniform(-0.05, 0.05)
                back = max(0.0, -math.cos(ph)) ** 3  # la nuca acaba en pico
                L = (0.30 + length * 0.62) * drop * r.uniform(0.93, 1.04) * (1 + 0.16 * back)
                g, out = g0 + grow, V((math.sin(ph), -math.cos(ph), 0))
                turn = V((math.cos(ph), math.sin(ph), 0)) * r.uniform(-0.05, 0.05) * H
                e = S(rad(92), ph, g + 0.022)
                belly = (0.055 * volume + 0.015 * layer) * min(1, L)
                pts = [S(rad(start), ph, g), S(rad(48), ph, g + 0.015), S(rad(72), ph, g + 0.022), e + out * belly * 0.30 * H + V((0, 0, -0.12 * L * H)),
                       e + out * belly * H + V((0, 0, -0.42 * L * H)), e + out * (belly * 0.55 - 0.02) * H + V((0, 0, -0.76 * L * H)) + turn * 0.5,
                       e + out * (belly * 0.2 - 0.10 * L + 0.05 * r.random()) * H + V((0, 0, -L * H)) + turn]
                w = wide * (22 / max(10, locks)) ** 0.6 * r.uniform(0.88, 1.12)
                lock(pts, w)
                if layer:
                    strands(pts, w, 0.34)
                if layer == 2:
                    for k in range(r.choice((1, 2, 2))):
                        glint(52, ph + r.uniform(-0.10, 0.10), g + 0.015, w, 0.34)
        if bangs != "none":
            zc = self.J["chin"].z - 0.045 * H
            # (ángulo de arranque, x final, z final, ancho) en cabezas desde la barbilla
            F = {"v": [(0, 0.0, 0.385, 0.125), (15, 0.115, 0.545, 0.075), (32, 0.235, 0.440, 0.105), (50, 0.325, 0.250, 0.090)],
                 "straight": [(0, 0.0, 0.50, 0.08), (14, 0.09, 0.49, 0.08), (28, 0.18, 0.49, 0.08), (42, 0.26, 0.47, 0.08), (56, 0.33, 0.38, 0.07)],
                 "center": [(10, 0.15, 0.55, 0.075), (24, 0.24, 0.46, 0.085), (40, 0.31, 0.36, 0.080), (56, 0.345, 0.24, 0.070)],
                 "side": [(0, 0.10, 0.50, 0.09), (16, 0.20, 0.48, 0.085), (34, 0.28, 0.42, 0.08), (54, 0.34, 0.30, 0.07)],
                 "spiky": [(0, 0.03, 0.44, 0.07), (12, 0.12, 0.52, 0.065), (26, 0.17, 0.45, 0.07), (40, 0.28, 0.50, 0.07), (55, 0.34, 0.36, 0.065)]}.get(bangs)
            for i, (deg, x, z, w) in enumerate(F):
                for s in ((1, -1) if deg else (1,)):
                    j, g = r.uniform(-0.010, 0.010), g0 + 0.040 + 0.008 * (i % 2)
                    yy = -(R.y + (g - 0.005) * H) * math.sqrt(max(0.05, 1 - min(0.95, abs(x) / 0.42) ** 2))
                    low = V((s * (x + j) * H, c.y + yy + 0.015 * H, zc + (z + j) * H))
                    mid = S(rad(56), s * rad(deg * 0.95), g + 0.012)
                    q = [S(rad(4), s * rad(deg), g), S(rad(30), s * rad(deg), g + 0.018), mid, mid.lerp(low, 0.55) + V((s * 0.012 * H, -0.014 * H, 0)), low]
                    lock(q, w * 1.12, 0.30, swell=0.40)
                    strands(q, w * 1.12, 0.30, 4)
                    glint(50, s * rad(deg * 0.95) + r.uniform(-0.06, 0.06), g + 0.014, w * 1.12, 0.30)
            for s in (1, -1):  # mechones largos que enmarcan la cara
                for deg, L, w in ((64, 0.36 + 0.62 * length, 0.070), (76, 0.30 + 0.50 * length, 0.080)):
                    a = S(rad(86), s * rad(deg), g0 + 0.035)
                    lock([S(rad(20), s * rad(deg - 8), g0 + 0.03), S(rad(56), s * rad(deg - 4), g0 + 0.045), a, a + V((s * 0.012 * H, -0.02 * H, -L * 0.5 * H)), a + V((-s * 0.035 * H, -0.035 * H, -L * H))], w, 0.42)
        return parts
