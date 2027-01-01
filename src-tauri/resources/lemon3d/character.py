"""Personajes humanoides estilizados: cuerpo, cara, pelo, ropa, esqueleto y animaciones."""
import math
import random
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
from .core import V, ModelError, activate, apply_mod, lerp, link, make_mesh, mix
from .clay import Clay
from .mat import glow, outline, toon
from .shapes import _bake, _clean, catmull, join, tube
from .head import head_mesh
from .cloth import band, fold_columns, fold_depth, fold_plan, limb_creases, pull_creases
from .outfit import Outfit
from .adopt import Adopt, coords, shell
from . import anim

#: Huesos con los nombres de SkeletonProfileHumanoid de Godot: (nombre, padre, articulación, punta)
BONES = [("Hips", None, "hips", "waist"), ("Spine", "Hips", "waist", "chest"), ("Chest", "Spine", "chest", "neck"),
         ("Neck", "Chest", "neck", "chin"), ("Head", "Neck", "chin", "crown")]
for _s in ("Left", "Right"):
    BONES += [(_s + "Shoulder", "Chest", _s + "clav", _s + "arm"), (_s + "UpperArm", _s + "Shoulder", _s + "arm", _s + "elbow"),
              (_s + "LowerArm", _s + "UpperArm", _s + "elbow", _s + "wrist"), (_s + "Hand", _s + "LowerArm", _s + "wrist", _s + "fingers"),
              (_s + "UpperLeg", "Hips", _s + "hip", _s + "knee"), (_s + "LowerLeg", _s + "UpperLeg", _s + "knee", _s + "ankle"),
              (_s + "Foot", _s + "LowerLeg", _s + "ankle", _s + "ball"), (_s + "Toes", _s + "Foot", _s + "ball", _s + "toe")]
BONE_NAMES = [b[0] for b in BONES]

SHAPE = {"shoulders": 1.0, "chest": 1.0, "bust": 1.0, "waist": 1.0, "hips": 1.0, "arms": 1.0, "legs": 1.0, "muscle": 1.0,
         "hands": 1.0, "feet": 1.0, "neck": 1.0, "head": 1.0, "arm_length": 1.0, "leg_length": 1.0, "stance": 1.0}


class Character(Outfit, Adopt):
    """c = Character("Eva", height=1.63, heads=6.6, sex="f", shoulders=0.95, hips=1.05)

    Orden: proporciones → body() → face() → hair() → ropa → attach() → rig() → animate().
    """

    def __init__(self, name="Personaje", height=1.65, heads=6.6, sex="f", skin="#f2c9ad", ink=0.0035, **shape):
        if not 0.3 <= height <= 6:
            raise ModelError(f"height va en metros (0.3 a 6); recibí {height}. ¿Querías {height / 100:.2f}?")
        if not 2 <= heads <= 9:
            raise ModelError("heads (alto del cuerpo en cabezas) va de 2 (chibi) a 9 (heroico)")
        self.name, self.height, self.heads, self.sex, self.skin_color, self.ink = name, height, heads, sex, skin, ink
        self.k = dict(SHAPE)
        self.set(**shape)
        self.objects, self.rigid, self.clips = [], {}, []
        self.armature = self.skin_obj = self.head_obj = None
        self._garments, self._trees, self.fields = [], {}, None

    # ---- Proporciones --------------------------------------------------------------------------

    def set(self, **shape):
        """Multiplicadores (1 = normal): shoulders, chest, bust, waist, hips, arms, legs, muscle, hands, feet, neck, head, arm_length, leg_length (sube la cintura), stance (separación de los pies)."""
        for k, v in shape.items():
            if k not in SHAPE:
                raise ModelError(f"Proporción desconocida '{k}'. Existen: {', '.join(SHAPE)}")
            if not 0 <= v <= 3:
                raise ModelError(f"{k}={v} está fuera de rango (0 a 3, 1 es normal)")
            self.k[k] = float(v)
        if getattr(self, "skin_obj", None):
            raise ModelError("Cambia las proporciones antes de llamar a body()")
        h, k, f = self.height, self.k, self.sex == "f"
        H = self.H = h / self.heads * k["head"]
        chin = h - H
        hip = chin * min(0.70, (0.585 if self.heads > 5 else 0.52) * k["leg_length"])
        T = chin - hip
        U = self.U = T / 2.55
        z = {"crown": h, "chin": chin + 0.02 * H, "neck": chin - 0.10 * T, "chest": chin - 0.40 * T, "waist": chin - 0.70 * T, "hips": hip + 0.10 * T}
        J = self.J = {n: V((0, 0.02 * U, v)) for n, v in z.items()}
        J["neck"].y = 0.10 * U
        J["chin"].y = 0.04 * U
        sx = (0.66 if f else 0.86) * U * k["shoulders"]
        hx = (0.37 if f else 0.36) * U * k["hips"]
        sz = chin - 0.185 * T
        L = k["arm_length"] * U
        d = self.arm_dir = V((math.sin(math.radians(45)), 0, -math.cos(math.radians(45))))
        knee, ank = hip * 0.53, max(0.045 * h * k["feet"], 0.36 * U * 0.6)
        for s, m in (("Left", 1), ("Right", -1)):
            q = lambda x, y, zz: V((x * m, y, zz))
            a = V((sx, 0.05 * U, sz))
            e = a + d * 1.24 * L
            w = e + d * 1.05 * L + V((0, -0.04 * U, 0))
            for n, p in {"clav": V((0.14 * U, 0.05 * U, sz + 0.02 * U)), "arm": a, "elbow": e, "wrist": w, "fingers": w + d * 0.42 * U,
                         "hip": V((hx, 0.02 * U, hip)), "knee": V((hx * 0.94 * (1 + k["stance"]) / 2, -0.03 * U, knee)), "ankle": V((hx * 0.88 * k["stance"], 0.07 * U, ank)),
                         "ball": V((hx * (0.88 * k["stance"] + 0.07), -0.42 * U * k["feet"], 0.10 * U)), "toe": V((hx * (0.88 * k["stance"] + 0.09), -0.72 * U * k["feet"], 0.08 * U))}.items():
                J[s + n] = q(p.x, p.y, p.z)
        return self

    # ---- Volúmenes del cuerpo (los reutiliza la ropa) ---------------------------------------------

    def _torso(self, c, g=0.0):
        if self.fields:
            return self._fit_torso(c, g)
        U, k, J, f = self.U, self.k, self.J, self.sex == "f"
        b = 0.16 * U
        w = lambda a, m: a if f else m
        c.ball(J["chest"] + V((0, 0.03 * U, 0.10 * U)), (w(0.52, 0.66) * U * k["chest"] + g, w(0.37, 0.45) * U * k["chest"] + g, 0.66 * U + g), b)
        c.ball(J["waist"] + V((0, 0.0, 0.02 * U)), (w(0.42, 0.52) * U * k["waist"] + g, w(0.31, 0.37) * U * k["waist"] + g, 0.48 * U + g), b)
        c.ball(J["hips"] + V((0, 0.04 * U, -0.06 * U)), (w(0.63, 0.57) * U * k["hips"] + g, w(0.44, 0.40) * U * k["hips"] + g, 0.46 * U + g), b * 1.4)
        c.limb(J["Leftclav"] + V((0, 0, 0.02 * U)), J["Leftarm"], w(0.17, 0.23) * U * k["muscle"] + g, w(0.17, 0.25) * U * k["muscle"] + g, b, mirror=True)
        c.ball(V((0.25 * U * k["hips"], 0.24 * U, J["hips"].z - 0.20 * U)), 0.30 * U * k["hips"] + g, b, mirror=True)
        if f and k["bust"] > 0.05:
            r = 0.235 * U * k["bust"] ** 0.6
            y, z = -0.17 * U - 0.09 * U * k["bust"], J["chest"].z - 0.03 * U
            c.limb(V((0.21 * U, -0.10 * U, z + 0.42 * U)), V((0.225 * U, y + 0.10 * U, z + 0.04 * U)), 0.10 * U + g, r * 0.86 + g, 0.12 * U, mirror=True)  # nace del pecho, no es una bola pegada
            c.ball(V((0.225 * U, y, z)), (r * 0.97 + g, r * 0.95 + g, r * 1.02 + g), 0.09 * U, rot=(-12, 0, 6), mirror=True)
        elif not f:
            c.ball(V((0.27 * U, -0.20 * U, J["chest"].z + 0.16 * U)), (0.32 * U * k["chest"] + g, 0.20 * U * k["muscle"] + g, 0.24 * U + g), 0.10 * U, mirror=True)
        return c

    def _neck(self, c, g=0.0):
        if self.fields:  # el cuello va en la misma malla que el torso
            return c
        r = (0.165 if self.sex == "f" else 0.235) * self.U * self.k["neck"] + g
        c.limb(self.J["neck"] - V((0, -0.02 * self.U, 0.18 * self.U)), self.J["chin"] + V((0, 0.10 * self.H, 0.18 * self.H)), r * 1.12, r, 0.12 * self.U)
        return c

    def _path(self, c, a, b, cc, radii, frm, to, g, blend, flat):
        """Extremidad a→b→cc con radios por tramo; frm/to la recortan (0..1)."""
        L1, L2 = (b - a).length, (cc - b).length
        total = L1 + L2
        ts = [0.0, L1 / total * 0.45, L1 / total, L1 / total + L2 / total * 0.35, 1.0]
        pt = lambda t: a.lerp(b, t * total / L1) if t * total <= L1 else b.lerp(cc, (t * total - L1) / L2)
        rad = lambda t: float(np.interp(t, ts, radii))
        cuts = sorted({frm, to, *(t for t in ts if frm < t < to)})
        for i, (u, v) in enumerate(zip(cuts, cuts[1:])):
            end = flat and (i == 0 and frm > 0 or v == to)
            c.limb(pt(u), pt(v), rad(u) + g, rad(v) + g, blend if i == 0 else 0.02 * self.U, flat=end, mirror=True)
        return c

    def _arms(self, c, to=1.0, frm=0.0, g=0.0, flat=False, blend=None):
        if self.fields:
            return self._fit_arms(c, to, frm, g, flat)
        k = self.U * self.k["arms"]
        m = self.k["muscle"]
        t = 1.0 if self.sex == "f" else 1.28
        r = [0.175 * k * t * m, 0.165 * k * t * m, 0.130 * k * t, 0.140 * k * t * m, 0.090 * k * t]
        return self._path(c, self.J["Leftarm"], self.J["Leftelbow"], self.J["Leftwrist"], r, frm, to, g, blend or 0.10 * self.U, flat)

    def _legs(self, c, to=1.0, frm=0.0, g=0.0, flat=False, blend=None):
        if self.fields:
            return self._fit_legs(c, to, frm, g, flat)
        k = self.U * self.k["legs"]
        m = self.k["muscle"]
        t = 1.0 if self.sex == "f" else 1.04
        r = [0.36 * k * t, 0.315 * k * t * m, 0.215 * k * t, 0.225 * k * t * m, 0.125 * k * t]
        return self._path(c, self.J["Lefthip"], self.J["Leftknee"], self.J["Leftankle"], r, frm, to, g, blend or 0.10 * self.U, flat)

    def _feet(self, c, g=0.0, sole=0.0):
        if self.fields:
            return self._fit_feet(c, g)
        U, f, J = self.U, self.k["feet"], self.J
        an, ba, to = J["Leftankle"], J["Leftball"], J["Lefttoe"]
        r = 0.12 * U * f
        c.limb(an, V((an.x, 0.15 * U * f, r + sole)), r + g, r * 1.05 + g, 0.08 * U, mirror=True)
        c.limb(V((an.x, 0.12 * U * f, r + sole)), V((ba.x, ba.y, r * 0.9 + sole)), r * 1.05 + g, r * 1.18 + g, 0.08 * U, mirror=True)
        c.limb(V((an.x, -0.02 * U, an.z * 0.9)), V((ba.x, ba.y, r + sole)), r + g, r * 0.95 + g, 0.10 * U, mirror=True)
        c.limb(V((ba.x, ba.y, r * 0.8 + sole)), V((to.x, to.y, r * 0.72 + sole)), r * 1.12 + g, r * 0.75 + g, 0.06 * U, mirror=True)
        return c

    def _hand(self, c, g=0.0):
        """Mano izquierda: palma hacia el cuerpo, pulgar al frente."""
        if self.fields:
            return self._fit_hand(c, g)
        u = self.U * self.k["hands"]
        w, d = self.J["Leftwrist"], self.arm_dir
        n = V((-d.z, 0, d.x)) * -1 if d.x > 0 else V((0, 0, -1))
        y = V((0, 1, 0))
        P = lambda a, s, h=0.0: w + d * (a * u) + y * (s * u) + n * (h * u)
        for s in (-0.09, 0.0, 0.09):
            c.limb(P(0.02, s * 0.6), P(0.34, s), 0.072 * u + g, 0.066 * u + g, 0.05 * u)
        for s, L in ((-0.125, 0.30), (-0.043, 0.345), (0.041, 0.32), (0.12, 0.25)):
            m = P(0.36 + L * 0.5, s * 1.08, 0.015)
            c.limb(P(0.34, s), m, 0.045 * u + g, 0.040 * u + g, 0.02 * u)
            c.limb(m, P(0.36 + L, s * 1.1, 0.055), 0.040 * u + g, 0.030 * u + g, 0.012 * u)
        c.limb(P(0.08, -0.10), P(0.25, -0.215, 0.05), 0.062 * u + g, 0.048 * u + g, 0.04 * u)
        c.limb(P(0.25, -0.215, 0.05), P(0.42, -0.235, 0.085), 0.046 * u + g, 0.033 * u + g, 0.012 * u)
        return c

    # ---- Cuerpo y cara ---------------------------------------------------------------------------

    def body(self, color=None, tris=9000):
        """Piel completa. Llama antes a set(...) si quieres cambiar proporciones."""
        self.skin_color = color or self.skin_color
        self.skin = toon(self.skin_color, mix(self.skin_color, "#a8505a", 0.42), cut=-0.05)
        h = self.height
        c = self._feet(self._legs(self._arms(self._neck(self._torso(Clay())))))
        c.box((0, 0, -self.U), (6 * self.U, 6 * self.U, 2 * self.U), 0, 0.002, cut=True)
        main = c.mesh("Cuerpo", self.skin, voxel=h / 210, smooth=3, tris=int(tris * 0.6))
        hand = self._hand(Clay()).mesh("mano", self.skin, voxel=0.017 * self.U * self.k["hands"], smooth=1, tris=int(tris * 0.2))
        other = hand.copy()
        other.data = hand.data.copy()
        link(other)
        for v in other.data.vertices:
            v.co.x *= -1
        other.data.flip_normals()
        self.skin_obj = self._keep(join([main, hand, other], "Cuerpo"))
        return self

    def face(self, eyes="#4a7fd0", brows=None, mouth="#8a3b45", expression="neutral", eye_size=1.0, eye_tilt=0.0, jaw=1.0, lashes=None, blush=0.0, eye_open=0.72):
        """Cabeza con cara anime. eye_open: 0.55 adulta y serena, 0.72 normal, 1 muy redondos. expression: neutral, soft (sonrisa leve), happy, sad, angry, serious. eye_tilt>0: mirada afilada. jaw<1: cara más fina."""
        self._need("skin_obj", "body()", "face()")
        H, z0, k = self.H, self.J["chin"].z - 0.02 * self.H, self.skin
        P = lambda x, y, z: V((x * H, y * H, z0 + z * H))
        s = self.head = {"c": P(0, 0.05, 0.60), "r": V((0.350 * H, 0.405 * H, 0.400 * H))}
        self.head_obj = self._keep(head_mesh(H, z0, jaw, self.sex, k), "Head")
        tree = BVHTree.FromObject(self.head_obj, bpy.context.evaluated_depsgraph_get())
        ink = lashes or "#1d1722"
        brow = brows or mix(getattr(self, "hair_color", "#2a2430"), "#1d1722", 0.35)
        E = {"neutral": (1.0, 0, 0, 0.0), "soft": (0.96, 0.03, 0.004, 0.010), "happy": (0.92, 0.02, 0.0, 0.024), "sad": (0.92, 0.10, -0.02, -0.022), "angry": (0.84, -0.17, -0.025, -0.018), "serious": (0.80, -0.08, -0.015, -0.004)}
        if expression not in E:
            raise ModelError(f"expression debe ser una de: {', '.join(E)}")
        openness, brow_tilt, brow_y, smile = E[expression]
        w, h, cx, cz = 0.092 * eye_size, 0.092 * eye_size * openness * eye_open, 0.148, 0.372
        layers = []

        def strip(name, x0, x1, lo, hi, mat, layer, nx=18, nz=5, mirror=True, blink=None):
            """Cinta pegada a la cara entre las curvas lo(x) y hi(x), en cabezas desde la barbilla."""
            for m in ((1, -1) if mirror else (1,)):
                vs, closed, fs = [], [], []
                for i in range(nx + 1):
                    x = lerp(x0, x1, i / nx)
                    a, b = lo(x), max(lo(x), hi(x))
                    for j in range(nz + 1):
                        for out, zz in ((vs, lerp(a, b, j / nz)), (closed, blink(x, lerp(a, b, j / nz)) if blink else 0)):
                            if out is closed and not blink:
                                continue
                            p = P(x * m, 0, zz)
                            hit = tree.ray_cast(V((p.x, -5 * H, p.z)), V((0, 1, 0)))[0] or V((p.x, -0.3 * H, p.z))
                            out.append(hit + V((0, -(0.0035 + 0.0030 * layer) * H, 0)))
                for i in range(nx):
                    for j in range(nz):
                        q = [i * (nz + 1) + j, (i + 1) * (nz + 1) + j, (i + 1) * (nz + 1) + j + 1, i * (nz + 1) + j + 1]
                        fs.append(q if m > 0 else q[::-1])
                me = bpy.data.meshes.new(name)
                me.from_pydata([tuple(v) for v in vs], [], fs)
                me.materials.append(mat)
                layers.append((link(bpy.data.objects.new(name, me)), closed))

        tilt = lambda x: (x - cx) * (0.16 + eye_tilt)
        ell = lambda x, c0, r: math.sqrt(max(0.0, 1 - ((x - c0) / r) ** 2))
        top = lambda x: cz + tilt(x) + h * ell(x, cx, w * 1.001) ** 0.75
        bot = lambda x: cz + tilt(x) - h * 0.92 * ell(x, cx, w * 1.001) ** 0.9
        shut = lambda x, z: bot(x) + 0.018 + (z - bot(x)) * 0.02
        ix, ir, iz = cx - 0.006, 0.050 * eye_size, max(0.052, 0.080 * eye_open) * eye_size
        icz = cz - 0.002
        clip = lambda x, z: min(top(x), max(bot(x), z))
        disc = lambda c0, c1, rx, rz, a=-1, b=1: (c0 - rx, c0 + rx, lambda x: clip(x, c1 + a * rz * ell(x, c0, rx)), lambda x: clip(x, c1 + b * rz * ell(x, c0, rx)))
        strip("blanco", cx - w, cx + w, bot, top, glow("#fbf7f6"), 0, blink=shut)
        strip("sombra", cx - w, cx + w, lambda x: max(bot(x), top(x) - 0.030 * eye_size), top, glow("#cfc3d4"), 0.4, blink=shut)
        strip("iris", *disc(ix, icz, ir, iz), glow(eyes), 1, blink=shut)
        a0, a1, lo_, hi_ = disc(ix, icz, ir, iz)
        strip("iris2", a0, a1, lambda x: min(hi_(x), max(lo_(x), icz + 0.004)), hi_, glow(mix(eyes, "#120c22", 0.60)), 1.4, blink=shut)
        strip("pupila", *disc(ix, icz, ir * 0.42, iz * 0.50), glow(mix(eyes, "#0b0714", 0.88)), 1.8, blink=shut)
        strip("brillo", *disc(ix - 0.026 * eye_size, icz + 0.040 * eye_size, 0.021 * eye_size, 0.024 * eye_size), glow("#ffffff"), 2.4, nx=10, blink=shut)
        strip("brillo2", *disc(ix + 0.026 * eye_size, icz - 0.040 * eye_size, 0.012 * eye_size, 0.013 * eye_size), glow(mix(eyes, "#ffffff", 0.65)), 2.4, nx=8, blink=shut)
        thick = lambda x: (0.012 + 0.022 * max(0, (x - cx + w) / (2 * w)) ** 1.3) * (1 - 0.75 * abs((x - cx) / (w * 1.16)) ** 5)
        lx = lambda x: min(cx + w, max(cx - w, x))
        wing = lambda x: max(0.0, x - cx - w) * (0.9 if self.sex == "f" else 0.2)
        lid = lambda x: top(lx(x)) + wing(x) - 0.004
        strip("pestana", cx - w * 1.05, cx + w * (1.20 if self.sex == "f" else 1.08), lid, lambda x: lid(x) + max(0.003, thick(x)), glow(ink), 3, nx=24, nz=2,
              blink=lambda x, z: bot(lx(x)) + 0.014 + (z - lid(x)) * 0.8)
        strip("linea", cx - w * 0.35, cx + w * 0.95, lambda x: bot(x) - 0.007, bot, glow(mix(ink, self.skin_color, 0.25)), 2.6, nz=1, blink=lambda x, z: z)
        bz = cz + 0.092 * eye_size + 0.068 + brow_y
        arc = lambda x: bz + (x - cx) * (0.10 - brow_tilt * 2.2) + 0.022 * (1 - ((x - cx) / 0.115) ** 2)
        bw = 0.017 if self.sex == "f" else 0.027
        strip("ceja", cx - 0.100, cx + 0.115, lambda x: arc(x) - bw * 0.5 * (1.1 - max(0, (x - cx) / 0.115)) ** 0.7, lambda x: arc(x) + bw * 0.5 * (1.1 - max(0, (x - cx) / 0.115)) ** 0.7, glow(brow), 1, nz=1)
        mw, mz = 0.052, 0.150
        curve = lambda x: mz + smile * ((x / mw) ** 2 * 2 - 1)
        strip("boca", -mw, mw, lambda x: curve(x) - 0.0065 * (1.05 - (x / mw) ** 2) ** 0.5, lambda x: curve(x) + 0.0065 * (1.05 - (x / mw) ** 2) ** 0.5, glow(mouth), 1, nz=1, mirror=False)
        if self.sex == "f":
            strip("labio", -0.030, 0.030, lambda x: 0.122 - 0.004 * (1 - (x / 0.03) ** 2), lambda x: 0.122, glow(mix(self.skin_color, mouth, 0.30)), 1, nz=1, mirror=False)
        strip("nariz", -0.012, 0.012, lambda x: 0.250, lambda x: 0.250 + 0.007 * (1 - (x / 0.012) ** 2), glow(mix(self.skin_color, "#7a3a44", 0.55)), 1, nx=6, nz=1, mirror=False)
        if blush:
            strip("rubor", *(lambda q: (q[0], q[1], lambda x: 0.245 - 0.022 * ell(x, 0.175, 0.058), lambda x: 0.245 + 0.022 * ell(x, 0.175, 0.058)))((0.117, 0.233)), glow(mix(self.skin_color, "#f0788a", 0.55 * min(1, blush))), 0.2)
        self._join_face(layers)
        return self

    def _join_face(self, layers):
        """Une los rasgos en un objeto con la shape key 'blink' para parpadear."""
        base, closed = [], []
        for o, shut in layers:
            v = [x.co.copy() for x in o.data.vertices]
            base += v
            closed += shut if shut else v
        activate(layers[0][0])
        for o, _ in layers:
            o.select_set(True)
        bpy.ops.object.join()
        o = bpy.context.view_layer.objects.active
        o.name = "Rasgos"
        o["l3_flat"] = True
        o.shape_key_add(name="Basis")
        key = o.shape_key_add(name="blink", from_mix=False)
        key.value = 0.0
        # join() conserva el orden: primero el activo y luego el resto según se seleccionaron por nombre de escena
        kd = KDTree(len(base))
        for i, p in enumerate(base):
            kd.insert(p, i)
        kd.balance()
        for i, v in enumerate(o.data.vertices):
            key.data[i].co = closed[kd.find(v.co)[1]]
        self._keep(o, "Head")
        self.face_obj = o

    # ---- Pelo ------------------------------------------------------------------------------------

    def hair(self, style="bob", color="#2a2430", length=0.55, bangs="straight", volume=1.0, locks=22, tips=None, seed=1):
        """style: layered (melena por capas, la más detallada), bob, long, short, spiky, ponytail, twintails, bun. bangs: straight, side, spiky, center, none. length en cabezas bajo la barbilla."""
        self._need("head_obj", "face()", "hair()")
        styles, fringes = ("layered", "bob", "long", "short", "spiky", "ponytail", "twintails", "bun"), ("straight", "side", "spiky", "center", "v", "none")
        if style not in styles or bangs not in fringes:
            raise ModelError(f"hair(): style {styles}; bangs {fringes}")
        self.hair_color = color
        H, r = self.H, random.Random(seed)
        m = toon(color, mix(color, "#0b0714", 0.45), cut=0.0, highlight=mix(color, "#ffffff", 0.30))
        c, R = self.head["c"], self.head["r"]
        grow = 0.050 * volume
        S = lambda th, ph, g=grow: c + V(((R.x + g * H) * math.sin(th) * math.sin(ph), -(R.y + g * H) * math.sin(th) * math.cos(ph), (R.z + g * H) * math.cos(th)))
        rad = math.radians
        parts = []
        if style == "layered":
            m = toon(color, mix(color, "#0b0714", 0.55), cut=0.05)
            self.hair_obj = self._keep(join(self._layered_hair(m, color, length, bangs, volume, locks, seed), "Pelo"), "Head")
            shine = join(self._glints, "Brillo")
            shine["l3_flat"] = True
            self._keep(shine, "Head")
            if tips:
                self._tint_tips(self.hair_obj, tips)
            return self
        cap = Clay()
        cap.ball(c, R + V((0.026 * H,) * 3), 0.02 * H)
        cap.ball(c + V((0, -0.50 * H, -0.24 * H)), (0.36 * H, 0.42 * H, 0.42 * H), 0.03 * H, cut=True)
        cap.box(c + V((0, 0, -0.72 * H)), (H, H, 0.62 * H), blend=0.03 * H, cut=True)
        parts.append(cap.mesh("cap", m, voxel=H / 45, smooth=2, tris=1600))

        def lock(pts, width, thick=0.32, tip=0.04, sides=5, detail=3, taper=3.6):
            prof = lambda t: max(tip * width, width * (0.55 + 0.45 * math.sin(math.pi * min(1, t * 1.25 + 0.18))) * (1 - max(0, (t - 0.35) / 0.65) ** taper)) * H
            q = V(pts[len(pts) // 2]) - c
            side = V((0, 0, 1)).cross(V((q.x, q.y, 0)))
            parts.append(tube(pts, prof, mat=m, sides=sides, detail=detail, flat=thick, side=side if side.length > 1e-5 else None))

        short = style in ("short", "spiky")
        tied = style in ("ponytail", "twintails", "bun")
        drop = {"bob": 0.22, "long": length + 1.0, "short": 0.0, "spiky": 0.0}.get(style, 0.0)
        if style == "bob":
            drop = 0.12 + length * 0.55
        n = locks
        for layer in range(1 if tied else 2):
            for i in range(n):
                ph = lerp(rad(58), rad(302), (i + 0.5 * layer) / (n - 1)) + r.uniform(-0.03, 0.03)
                if ph > rad(302):
                    continue
                back = -math.cos(ph)
                g = grow + 0.022 * (1 - layer) + r.uniform(0, 0.012)
                path = [S(rad(t), ph, g) for t in (4, 40, 72, 98)]
                e = path[-1]
                out = V((math.sin(ph), -math.cos(ph), 0))
                if tied:
                    path[-1] = S(rad(lerp(88, 124, max(0, back))), ph, grow * 0.5)
                    lock(path, 0.100, 0.30, taper=6)
                    continue
                if short:
                    L = (0.16 + 0.10 * back) * (0.8 + length) * r.uniform(0.85, 1.2)
                    kick = (0.16 if style == "spiky" else 0.03) * r.uniform(0.7, 1.4)
                    path += [e + V((0, 0, -L * 0.55 * H)) + out * kick * 0.4 * H, e + V((0, 0, -L * H)) + out * kick * H]
                else:
                    L = drop * r.uniform(0.94, 1.05) + 0.18
                    flare = 0.05 * volume + 0.03 * min(1.5, L)
                    for t in (0.33, 0.66, 1.0):
                        curl = -0.09 * t ** 3 if style == "bob" else 0.02 * math.sin(t * 5 + i)
                        path.append(e + V((0, 0, -L * t * H)) + out * ((flare * math.sin(t * math.pi * 0.75) + curl) * H))
                lock(path, (0.120 if not short else 0.105) * (22 / max(8, n)) ** 0.7, 0.34)
        if style == "spiky":
            for i in range(14):
                ph, th = r.uniform(0, math.tau), rad(r.uniform(8, 60))
                a, b = S(th, ph, 0.0), S(th + 0.30, ph + r.uniform(-0.3, 0.3), 0.18 * volume + r.uniform(0, 0.10))
                lock([a, a.lerp(b, 0.5) + (a - c).normalized() * 0.07 * H, b], 0.10, 0.55)
        if style == "ponytail":
            self._tail(lock, S(rad(72), math.pi, grow), V((0, 1, 0)), length + 0.9, r)
        if style == "twintails":
            for s in (1, -1):
                self._tail(lock, S(rad(66), rad(180 - 62 * s), grow), V((s * 0.95, 0.35, 0)), length + 0.8, r)
        if style == "bun":
            b = Clay().ball(S(rad(62), math.pi, 0.17), (0.19 * H, 0.17 * H, 0.18 * H))
            parts.append(b.mesh("bun", m, voxel=H / 40, tris=700))
        if bangs != "none":
            k = {"straight": 11, "side": 10, "spiky": 8, "center": 10, "v": 10}[bangs]
            for i in range(k):
                u = i / (k - 1) * 2 - 1
                ph = u * rad(60)
                z_end = {"straight": 0.475 + 0.055 * r.random(), "side": 0.50 - 0.09 * (u + 1) / 2, "spiky": 0.47 + 0.07 * r.random(), "center": 0.60 - 0.24 * abs(u) ** 0.8, "v": 0.42 + 0.16 * min(1, abs(u) * 3) - 0.16 * abs(u)}[bangs]
                x_jit = r.uniform(-0.018, 0.018)
                sway = x_jit + {"side": 0.10, "center": 0.13 * (1 if u > 0 else -1)}.get(bangs, 0.02 * u)
                if bangs == "center" and abs(u) < 0.2:
                    z_end = 0.62
                g = grow + 0.030 + r.uniform(0, 0.010)
                top, mid = S(rad(6), ph * 0.8, g), S(rad(52), ph, g + 0.012)
                zc = self.J["chin"].z - 0.02 * H
                x = (R.x + g * H) * math.sin(ph) * 0.98 + sway * H
                low = V((x, -(R.y + (g + 0.012) * H) * math.cos(min(1.35, abs(ph) * 1.02)) + 0.008 * H, zc + z_end * H))
                lock([top, mid, mid.lerp(low, 0.55) + V((0, -0.020 * H, 0)), low], 0.118 * (9 / k) ** 0.6, 0.24, tip=0.03, detail=5, taper=2.1)
            for s in (1, -1):
                L = 0.30 if short else 0.62
                a = S(rad(60), s * rad(66), grow + 0.03)
                b = S(rad(92), s * rad(70), grow + 0.02)
                lock([S(rad(28), s * rad(56), grow + 0.03), a, b, b + V((-s * 0.012 * H, -0.02 * H, -L * 0.6 * H)), b + V((-s * 0.05 * H, -0.03 * H, -L * H))], 0.082, 0.36)
        self.hair_obj = self._keep(join(parts, "Pelo"), "Head")
        if tips:
            self._tint_tips(self.hair_obj, tips)
        return self

    def _tail(self, lock, base, out, length, r):
        H = self.H
        for i in range(9):
            j = V((r.uniform(-1, 1), r.uniform(-1, 1), 0)) * 0.055 * H
            L = length * r.uniform(0.88, 1.05) * H
            lock([base - out * 0.05 * H, base + out * 0.13 * H + V((0, 0, 0.05 * H)) + j * 0.4, base + out * 0.24 * H + V((0, 0, -0.30 * L)) + j,
                  base + out * 0.20 * H + V((0, 0, -0.68 * L)) + j * 1.2, base + out * 0.12 * H + V((0, 0, -L)) + j * 0.6], 0.115, 0.60, detail=5)

    def _tint_tips(self, o, color):
        o.data.materials.append(toon(color, mix(color, "#0b0714", 0.45)))
        zs = sorted(v.co.z for v in o.data.vertices)
        cut = lerp(zs[0], zs[-1], 0.28)
        for p in o.data.polygons:
            if p.center.z < cut:
                p.material_index = len(o.data.materials) - 1

    # ---- Ropa: se construye engordando el propio cuerpo ---------------------------------------------

    def _garment(self, name, clay, color, tris, shade=None, voxel=None, hide=True, cover=None, **mat):
        self._need("skin_obj", "body()", f"{name}")
        m = toon(color, shade, **mat) if isinstance(color, str) else color
        if self.fields:
            o = shell(clay, name, m, min(voxel or 1, self.height / 400), tris=int(tris * 1.4), thick=0.0025 * self.height)
        else:
            o = clay.mesh(name, m, voxel=voxel or self.height / 220, smooth=2, tris=tris)
        self._garments.append((o, cover or clay, hide))
        self._keep(o)
        return o

    def top(self, color="#e8e6ec", sleeves=0.45, hem=0.15, neck=0.35, loose=0.02, name="Camiseta", tris=7000, wrinkles=1.0, **mat):
        """Camiseta, camisa o jersey. sleeves 0..1 (largo de manga); hem: bajo la cintura en torsos; neck: 0 cuello alto, 1 escote."""
        g = (0.005 if self.fields else 0.010) * self.height / 1.65 + loose * 0.5
        U, J = self.U, self.J
        c = self._fit_torso(Clay(), g, 0.018) if self.fields else self._torso(Clay(), g)  # la tela salva el escote, no se mete en él
        self._neck(c, g * 0.8)
        z = J["waist"].z - (J["waist"].z - J["hips"].z) * (hem * 2.4)
        c.box((0, 0, z - 2 * U), (2.6 * U * max(1, self.k["hips"]), 3 * U, 4 * U), 0, 0.006, cut=True)
        if sleeves > 0.02:  # después del bajo: con los brazos caídos, las mangas pasan de la cintura
            self._arms(c, min(1, sleeves), g=g, flat=True)
        n = J["neck"]
        if neck <= 0.05:  # cuello alto
            c.box((0, 0, n.z + 1.16 * U), (1.2 * U, 2 * U, 2 * U), 0, 0.006, cut=True)
        else:
            r = max(lerp(0.27, 0.50, min(1, neck)) * U, ((0.165 if self.sex == "f" else 0.235) * 1.2 * self.k["neck"]) * U + g * 1.5)
            c.limb(n + V((0, -0.02 * U, (0.10 - 0.16 * neck) * U)), J["chin"] + V((0, 0, 0.6 * self.H)), r, max(r, 0.4 * self.H), 0.03 * U, cut=True)
            c.ball(n + V((0, -0.40 * U, 0.06 * U)), (r * 0.95, (0.95 if self.fields else 0.42) * U, (0.12 + 0.62 * neck) * U), 0.05 * U, cut=True)
        o = self._garment(name, c, color, tris, **mat)
        if wrinkles:
            for s, m in (("Left", 1), ("Right", -1)):
                arm, el, wr = J[s + "arm"], J[s + "elbow"], J[s + "wrist"]
                if sleeves > 0.55:
                    limb_creases(o, el, wr - arm, (0, -1, 0), U, 3, depth=0.030 * wrinkles, seed=m + 5)
                if sleeves > 0.2:
                    limb_creases(o, arm.lerp(el, 0.42), el - arm, (-m, -0.7, 0), U, 2, arc=60, depth=0.022 * wrinkles, seed=m + 9)
                w, x = J["waist"].z, m * U
                pull_creases(o, [((0.40 * x, w + 0.26 * U), (0.08 * x, w + 0.10 * U)), ((0.42 * x, w + 0.10 * U), (0.14 * x, w - 0.02 * U))], 0, U, 0.022 * wrinkles)
                pull_creases(o, [((-0.40 * x, w + 0.30 * U), (-0.06 * x, w + 0.16 * U)), ((-0.42 * x, w + 0.12 * U), (-0.10 * x, w + 0.02 * U))], 180, U, 0.022 * wrinkles)
        return self

    def pants(self, color="#3a3f55", length=1.0, loose=0.015, name="Pantalones", tris=7000, wrinkles=1.0, **mat):
        """length 0.15 (short) a 1 (hasta el tobillo)."""
        g = 0.007 * self.height / 1.65 + loose * 0.5
        c = self._legs(self._torso(Clay(), g), min(0.97, length), g=g, flat=True)
        z = self.J["waist"].z - 0.10 * self.U
        c.box((0, 0, z + 2 * self.U), (3 * self.U, 3 * self.U, 4 * self.U), 0, 0.006, cut=True)
        cover = Clay().include(c)
        self._part_legs(c)
        o = self._garment(name, c, color, tris, cover=cover, **mat)
        if wrinkles:
            U, J = self.U, self.J
            for s, m in (("Left", 1), ("Right", -1)):
                hip, kn, an = J[s + "hip"], J[s + "knee"], J[s + "ankle"]
                limb_creases(o, hip.lerp(kn, 0.12), kn - hip, (-0.5 * m, -1, 0), U, 3, arc=50, depth=0.026 * wrinkles, seed=m + 3)
                if length > 0.6:
                    limb_creases(o, kn, an - hip, (0, 1, 0), U, 3, depth=0.030 * wrinkles, seed=m + 5)
                if length > 0.9:
                    limb_creases(o, kn.lerp(an, 0.86), an - kn, (0, -1, 0), U, 3, gap=0.11, arc=110, depth=0.028 * wrinkles, seed=m + 7)
        return self

    def _part_legs(self, c):
        """Separa las perneras para que no se fundan entre sí."""
        if self.fields:
            return
        U, z = self.U, self.J["Lefthip"].z - 0.42 * self.U
        c.box((0, 0, z / 2 - 0.1 * U), (0.07 * U, 3 * U, z + 0.2 * U), 0, 0.02 * U, cut=True)

    def boots(self, color="#33303a", height=0.45, loose=0.01, sole="#1d1b22", heel=0.0, name="Botas", tris=4400, **mat):
        """height 0.05 (zapato) a 0.95 (muslo), en fracción de la pierna."""
        g = 0.008 * self.height / 1.65 + loose * 0.4
        c = self._feet(Clay(), g)
        self._legs(c, 1.0, 1 - height, g=g, flat=True, blend=0.03)
        c.box((0, 0, -self.U), (4 * self.U, 4 * self.U, 2 * self.U), 0, 0.003, cut=True)
        cover = Clay().include(c)
        self._part_legs(c)
        self._garment(name, c, color, tris, cover=cover, **mat)
        s = self._feet(Clay(), g * 1.5)
        s.box((0, 0, self.U + 0.055 * self.U), (4 * self.U, 4 * self.U, 2 * self.U), 0, 0.002, cut=True)
        s.box((0, 0, -self.U), (4 * self.U, 4 * self.U, 2 * self.U), 0, 0.002, cut=True)
        self._garment(name + "_suela", s, sole, 700, hide=True)
        return self

    def gloves(self, color="#33303a", length=0.25, loose=0.004, name="Guantes", tris=3200, **mat):
        """length: cuánto sube por el brazo (0..1)."""
        g = 0.004 * self.height / 1.65 + loose * 0.4
        self._arms(c := Clay(), 1.0, 1 - max(0.04, length), g=g * 1.4, flat=True, blend=0.02)
        a = c.mesh("g", None, voxel=self.height / 260, tris=int(tris * 0.4))
        h = self._hand(Clay(), g).mesh("h", None, voxel=0.018 * self.U, smooth=1, tris=int(tris * 0.3))
        n = h.copy()
        n.data = h.data.copy()
        link(n)
        for v in n.data.vertices:
            v.co.x *= -1
        n.data.flip_normals()
        o = join([a, h, n], name)
        o.data.materials.clear()
        o.data.materials.append(toon(color, **mat) if isinstance(color, str) else color)
        full = self._arms(Clay(), 1.0, 1 - max(0.04, length), g=g * 1.4, flat=True)
        self._hand(full, g)
        full.ops += [_flip(op) for op in self._hand(Clay(), g).ops]
        self._garments.append((o, full, True))
        self._keep(o)
        return self

    def skirt(self, color="#3a3f55", length=0.35, flare=0.5, pleats=16, name="Falda", waist=0.0, back=0.10, folds=15, depth=1.0, **mat):
        """length 0..1 (hasta el tobillo). pleats: tablas regulares; con pleats=0 cae en `folds` pliegues naturales de hondura `depth` (folds=0: lisa). back: cuánto se ahueca por detrás (c.U)."""
        self._need("skin_obj", "body()", "skirt()")
        U, J, k = self.U, self.J, self.k
        z0 = J["waist"].z - 0.05 * U + waist * U
        z1 = lerp(J["Lefthip"].z, J["Leftankle"].z, length)
        hipz = J["Lefthip"].z - 0.10 * U
        w0 = (0.44 * U * k["waist"] + 0.012, 0.335 * U * k["waist"] + 0.012)
        w1 = (0.66 * U * k["hips"] + 0.016, 0.56 * U * k["hips"] + 0.016)
        y0 = y1 = 0.03 * U
        if self.fields:
            (a, b, y0), (d, e, y1) = self.girth
            w0, w1, back = (a + 0.012, b + 0.012), (d + 0.012, e + 0.012), 0.0
        plan = fold_plan(folds, len(name)) if folds and not pleats else []
        n, rows = (max(84, folds * 7), 20) if plan else (max(72, pleats * 6), 20)
        cols = fold_columns(plan, n) if plan else np.arange(n) * math.tau / n
        deep = 0.10 * U * depth * min(1.0, 0.35 + length)
        vs, fs = [], []
        for i in range(rows + 1):
            z = lerp(z0, z1, i / rows)
            t = min(1, (z0 - z) / max(1e-6, z0 - hipz))
            b = max(0.0, (z0 - z) / U - 0.25) ** 2 / (max(0.0, (z0 - z) / U - 0.25) + 0.5) * 0.8
            s = math.sin(t * math.pi / 2) ** 0.85
            low = (i / rows) ** 6 * (0.0 if pleats else 0.012) * U  # el bajo ondula
            rx, ry = lerp(w0[0], w1[0], s) + b * flare * 0.55 * U, lerp(w0[1], w1[1], s) + b * flare * 0.55 * U
            fold = fold_depth(plan, cols, i / rows) * deep if plan else np.zeros(n)
            for j in range(n):
                a = cols[j] + sum(q[3] * (i / rows) * math.exp(-(((cols[j] - q[0] + math.pi) % math.tau - math.pi) / 0.2) ** 2) for q in plan)
                p = 1 + fold[j] / max(rx, 1e-6) + (0.055 * s * (abs(((j / n * pleats) % 1) * 2 - 1) - 0.5) * 2 if pleats else 0)
                vs.append((rx * p * math.sin(a), lerp(y0, y1, s) + back * s * U - ry * p * math.cos(a) * (1 - 0.5 * back * max(0, math.cos(a))), z + low * math.sin(a * 7 + 0.6)))
        for i in range(rows):
            fs += [(i * n + j, (i + 1) * n + j, (i + 1) * n + (j + 1) % n, i * n + (j + 1) % n) for j in range(n)]
        o = make_mesh(name, vs, fs, toon(color, **mat) if isinstance(color, str) else color)
        m = o.modifiers.new("t", "SOLIDIFY")
        m.thickness, m.offset = 0.004, -1
        apply_mod(o, m)
        o["l3_cloth"] = True
        if plan:
            o["l3_folds"] = [float(x) for q in plan for x in q]
        under = self._legs(self._torso(Clay(), 0.02), max(0.05, length - 0.12), g=0.02, flat=True)
        under.box((0, 0, z0 - 0.01 * U + 2 * U), (6 * U, 3 * U, 4 * U), 0, 0.004, cut=True)
        self._garments.append((o, under, True))
        self._keep(o)
        return self

    def cape(self, color="#5a2230", length=0.75, width=1.0, name="Capa", **mat):
        """Capa por la espalda. length en fracción de la altura de los hombros."""
        U, J = self.U, self.J
        top_z, sx = J["Leftarm"].z + 0.17 * U, J["Leftarm"].x * 0.95
        bot = top_z * (1 - length)
        nx, nz, vs, fs = 24, 18, [], []
        for i in range(nz + 1):
            t = i / nz
            for j in range(nx + 1):
                u = j / nx * 2 - 1
                w = sx * (1 + 0.55 * t * width)
                y = 0.30 * U + 0.30 * U * min(1, t * 4) + 0.38 * U * t - 0.34 * U * abs(u) ** 2.4 + 0.045 * U * math.sin(u * 11) * t
                vs.append((u * w, y, lerp(top_z - 0.06 * U * abs(u), bot, t)))
        for i in range(nz):
            fs += [(i * (nx + 1) + j, i * (nx + 1) + j + 1, (i + 1) * (nx + 1) + j + 1, (i + 1) * (nx + 1) + j) for j in range(nx)]
        o = make_mesh(name, vs, fs, toon(color, **mat) if isinstance(color, str) else color)
        m = o.modifiers.new("t", "SOLIDIFY")
        m.thickness, m.offset = 0.005, 0
        apply_mod(o, m)
        o["l3_cloth"] = True
        self._keep(o, "Chest")
        return self

    def belt(self, color="#4b382c", buckle="#c9a45c", height=0.0, width=0.11, buckle_size=(0.24, 0.20), name="Cinturon"):
        U, z = self.U, self.J["waist"].z - 0.08 * self.U + height * self.U
        c = self._torso(Clay(), (0.021 if self.fields else 0.032) * self.height / 1.65)
        c.box((0, 0, z + U + width / 2 * U), (3 * U, 3 * U, 2 * U), 0, 0.003, cut=True)
        c.box((0, 0, z - U - width / 2 * U), (3 * U, 3 * U, 2 * U), 0, 0.003, cut=True)
        o = None
        cloth = [x for x in self.objects if x.get("l3_cloth") and max(v.co.z for v in x.data.vertices) > z - width * U]
        around = c.mesh("cintura", None, voxel=self.height / 200, smooth=1)
        try:
            o = band([around, *cloth], z, width * U, 0.030 * U, name, toon(color) if isinstance(color, str) else color)
        finally:
            bpy.data.objects.remove(around, do_unlink=True)
        if not o:
            raise ModelError("El cinturón no rodea nada a esa altura: revisa height")
        self._keep(o, "Hips")  # rígido: un cinturón no se estira
        if buckle:
            y = min(v.co.y for v in o.data.vertices if abs(v.co.x) < 0.05 * U)
            self.attach(self._buckle(y, z, buckle, *buckle_size), "Hips")
        return self

    # ---- Piezas y esqueleto ------------------------------------------------------------------------

    def attach(self, obj, bone):
        """Fija un objeto rígido a un hueso: espada, hombrera, casco, joya… Colócalo ya en su sitio."""
        if bone not in BONE_NAMES:
            raise ModelError(f"Hueso desconocido '{bone}'. Existen: {', '.join(BONE_NAMES)}")
        self._keep(_bake(obj), bone)
        return self

    def wear(self, obj):
        """Ropa hecha a mano: se deforma con el cuerpo copiando sus pesos."""
        self._keep(_bake(obj))
        return self

    def part(self, name):
        """Objeto de una pieza por su nombre (Cuerpo, Cabeza, Pelo, Camiseta, Falda…) para retocarlo con bpy."""
        for o in self.objects:
            if o.name == name:
                return o
        raise ModelError(f"No existe la pieza '{name}'. Hay: {', '.join(o.name for o in self.objects)}")

    def at(self, joint):
        """Posición de una articulación: crown, chin, neck, chest, waist, hips, Left/Right + arm, elbow, wrist, fingers, hip, knee, ankle, toe."""
        if joint not in self.J:
            raise ModelError(f"Articulación desconocida '{joint}'. Existen: {', '.join(self.J)}")
        return self.J[joint].copy()

    def grip(self, side="Right"):
        """Punto y dirección para poner un arma en la mano: (posición, dirección del brazo)."""
        m = 1 if side == "Left" else -1
        d = V((self.arm_dir.x * m, 0, self.arm_dir.z))
        return self.J[side + "wrist"] + d * 0.38 * self.U * self.k["hands"], d

    def _keep(self, o, bone=None):
        self.objects.append(o)
        if bone:
            self.rigid[o.name] = bone
        return o

    def _need(self, attr, first, then):
        if not getattr(self, attr, None):
            raise ModelError(f"Llama a {first} antes que a {then}")

    def _hide_covered(self):
        """Quita la piel que queda bajo la ropa: ahorra polígonos y evita que asome al moverse."""
        for o in [self.skin_obj, getattr(self, "marks_obj", None)]:
            if o:
                self._hide_under(o)

    def _hide_under(self, o):
        import bmesh
        co = np.empty(len(o.data.vertices) * 3, np.float32)
        o.data.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        hidden = np.zeros(len(co), bool)
        for g, clay, hide in self._garments:
            if hide:
                hidden |= clay.inside(co) < -0.004 * self.height / 1.65
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.verts.ensure_lookup_table()
        for _ in range(2):  # deja un margen bajo los bordes de la ropa
            edge = {v.index for v in bm.verts if hidden[v.index] and any(not hidden[e.other_vert(v).index] for e in v.link_edges)}
            for i in edge:
                hidden[i] = False
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if hidden[v.index]], context="VERTS")
        bm.to_mesh(o.data)
        bm.free()

    def rig(self):
        """Esqueleto humanoide compatible con Godot y pesos en cuerpo y ropa."""
        self._need("skin_obj", "body()", "rig()")
        if self.armature:
            return self
        arm = bpy.data.armatures.new(self.name)
        ao = self.armature = link(bpy.data.objects.new("Esqueleto", arm))
        activate(ao)
        bpy.ops.object.mode_set(mode="EDIT")
        for n, parent, a, b in BONES:
            e = arm.edit_bones.new(n)
            e.head, e.tail = self.J[a], self.J[b]
            if n == "Head":
                e.tail = V((e.head.x, e.head.y, self.J["crown"].z))
            e.align_roll(V((0, -1, 0)) if abs((e.tail - e.head).normalized().y) < 0.8 else V((0, 0, 1)))
            if parent:
                e.parent = arm.edit_bones[parent]
        bpy.ops.object.mode_set(mode="OBJECT")
        full = self.skin_obj.copy()  # los pesos se calculan con la piel entera, antes de recortarla
        full.data = self.skin_obj.data.copy()
        link(full)
        weights = self._skin_weights(full)
        pts = coords(full)
        limb = self._is_arm(pts) if self.fields else np.zeros(len(pts), bool)  # la manga copia del brazo, nunca del costado que roza
        trees = [KDTree(len(pts)), KDTree(len(pts))]
        for i, p in enumerate(pts):
            trees[int(limb[i])].insert(p, i)
        for t in trees:
            t.balance()
        bpy.data.objects.remove(full, do_unlink=True)
        self._hide_covered()
        for o in self.objects:
            o.vertex_groups.clear()
            bone = self.rigid.get(o.name)
            if bone:
                o.vertex_groups.new(name=bone).add(range(len(o.data.vertices)), 1.0, "REPLACE")
            else:
                W = np.zeros((len(o.data.vertices), len(BONES)), np.float32)
                side = self._is_arm(coords(o)) if self.fields else np.zeros(len(W), bool)
                for v in o.data.vertices:
                    for _, i, d in trees[int(side[v.index])].find_n(v.co, 6):
                        W[v.index] += weights[i] / (d + 0.002) ** 2
                if self.fields:
                    W = _spread(o, W / W.sum(1, keepdims=True).clip(1e-9), 24)
                if o.get("l3_cloth"):
                    self._soften_cloth(o, W)
                else:
                    self._own_leg(o, W)
                _write_weights(o, W)
            m = o.modifiers.new("Esqueleto", "ARMATURE")
            m.object = ao
            o.parent = ao
        return self

    def _own_leg(self, o, W):
        """Bajo la entrepierna cada pernera sigue solo a su pierna."""
        z = self.J["Lefthip"].z - 0.40 * self.U
        for side, m in (("Left", 1), ("Right", -1)):
            col = [j for j, n in enumerate(BONE_NAMES) if n.startswith(side) and n.endswith(("Leg", "Foot", "Toes"))]
            idx = [v.index for v in o.data.vertices if v.co.z < z and v.co.x * m < 0]
            if idx:
                W[np.ix_(idx, col)] = 0

    def _soften_cloth(self, o, W):
        """Falda: reparte entre las dos piernas y las caderas para que no se parta al andar."""
        i = {n: j for j, n in enumerate(BONE_NAMES)}
        z0, U = self.J["hips"].z, self.U
        for v in o.data.vertices:
            t = min(1, max(0, (z0 - v.co.z) / (1.2 * U)))
            side = 0.5 + 0.5 * math.tanh(v.co.x / (0.30 * U))
            W[v.index] = 0
            W[v.index, i["Hips"]] = 1 - 0.72 * t
            W[v.index, i["LeftUpperLeg"]] = 0.72 * t * side
            W[v.index, i["RightUpperLeg"]] = 0.72 * t * (1 - side)

    def _skin_weights(self, o):
        """Pesos por distancia a cada hueso, suavizados sobre la malla. Determinista: nunca deja vértices sueltos."""
        co = np.array([v.co for v in o.data.vertices], np.float32)
        U = self.U
        W = np.zeros((len(co), len(BONES)), np.float32)
        for j, (n, _, a, b) in enumerate(BONES):
            p, q = np.array(self.J[a], np.float32), np.array(self.J[b], np.float32)
            if n.endswith("Hand"):
                q = q + (q - p) * 0.8
            d = q - p
            t = np.clip((co - p) @ d / max(1e-9, d @ d), 0, 1)
            dist = np.linalg.norm(co - p - t[:, None] * d, axis=1)
            r = {"Hips": 0.50, "Spine": 0.40, "Chest": 0.48, "Neck": 0.22, "Head": 0.32}.get(n, 0.34 if "UpperLeg" in n else 0.22 if "Leg" in n else 0.14 if "Shoulder" in n else 0.18) * U
            w = 1 / np.maximum(dist / r, 0.25) ** 5
            side = 1 if n.startswith("Left") else -1 if n.startswith("Right") else 0
            if side:
                w *= np.clip(0.5 + co[:, 0] * side / ((0.02 if n.endswith(("Leg", "Foot", "Toes")) else 0.10) * U), 0, 1)
            if "Arm" in n or "Hand" in n:
                w *= np.clip((np.abs(co[:, 0]) - self.J["Leftarm"].x + 0.22 * U) / (0.30 * U), 0, 1)
            if n == "Head":
                w *= co[:, 2] > self.J["chin"].z - 0.05 * U
            W[:, j] = w
        if self.fields:  # brazos caídos: el costado y la cadera quedan junto al antebrazo, pero no son suyos
            limb = self._is_arm(co)
            for j, n in enumerate(BONE_NAMES):
                if n.endswith(("LowerArm", "Hand")):
                    W[~limb, j] = 0
                elif n.endswith("UpperArm"):
                    W[~limb, j] *= np.clip((co[~limb, 2] - self.J["Leftarm"].z + 0.35 * U) / (0.35 * U), 0, 1) * 0.6
                elif n.endswith(("Leg", "Foot", "Toes")) or n in ("Hips", "Spine", "Neck", "Head"):
                    W[limb, j] = 0
                elif n == "Chest":
                    W[limb, j] *= np.clip((co[limb, 2] - self.J["Leftarm"].z + 0.30 * U) / (0.30 * U), 0, 1)
        W /= W.sum(1, keepdims=True)
        return _spread(o, W, 12)

    # ---- Animación ---------------------------------------------------------------------------------

    def animate(self, *names, **speed):
        """Animaciones listas: idle, walk, run, jump, attack, cast, hurt, death, victory."""
        self.rig()
        for n in names or ("idle", "walk"):
            if n not in anim.PRESETS:
                raise ModelError(f"Animación desconocida '{n}'. Existen: {', '.join(anim.PRESETS)}. Para otras usa clip()")
            fn, secs, loop = anim.PRESETS[n]
            anim.bake(self, n, lambda t, f=fn: f(self, t), secs / speed.get("speed", 1.0), loop)
        return self

    def clip(self, name, seconds, pose, loop=True):
        """Animación propia. pose(t) con t de 0 a 1 devuelve {hueso: (adelante, afuera, giro) en grados}, más 'root': (x, y, z) en metros."""
        self.rig()
        anim.bake(self, name, pose, seconds, loop)
        return self

    def finish(self):
        """Contornos y limpieza final. Lo llama Lemon Studio al terminar build()."""
        for o in self.objects:
            if not o.get("l3_flat"):
                outline(o, self.ink * self.height / 1.65 * (0.75 if o.name.startswith(("Cabeza", "Pelo")) else 1.0))
        return self


def _spread(o, W, times):
    """Suaviza los pesos sobre la malla."""
    e = np.array([x.vertices[:] for x in o.data.edges])
    deg = np.bincount(e.ravel(), minlength=len(W))[:, None].clip(1)
    for _ in range(times):
        acc = np.zeros_like(W)
        np.add.at(acc, e[:, 0], W[e[:, 1]])
        np.add.at(acc, e[:, 1], W[e[:, 0]])
        W = 0.5 * W + 0.5 * acc / deg
    return W


def _flip(op):
    kind, lo, hi, a, k, cut = op
    if kind == "field":
        m = np.array([-1, 1, 1], np.float32)
        return (kind, np.minimum(lo * m, hi * m), np.maximum(lo * m, hi * m), (a[0].flipped(), a[1], tuple((n * m, d) for n, d in a[2])), k, cut)
    f = np.array([-1, 1, 1], np.float32)
    l, h = lo * f, hi * f
    return (kind, np.minimum(l, h), np.maximum(l, h), (a[0] * f, a[1] * f, *a[2:]) if kind == "limb" else (a[0] * f, *a[1:]), k, cut)


def _write_weights(o, W):
    """Máximo 4 huesos por vértice (límite de Godot), normalizados."""
    keep = np.argsort(-W, 1)[:, :4]
    M = np.zeros_like(W)
    np.put_along_axis(M, keep, np.take_along_axis(W, keep, 1), 1)
    M[M < 0.02 * M.max(1, keepdims=True)] = 0
    M /= M.sum(1, keepdims=True).clip(1e-9)
    for j, n in enumerate(BONE_NAMES):
        idx = np.nonzero(M[:, j])[0]
        if len(idx):
            g = o.vertex_groups.new(name=n)
            for i in idx:
                g.add([int(i)], float(M[i, j]), "REPLACE")
