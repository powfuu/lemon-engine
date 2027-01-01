"""Partir de un asset que ya existe: se carga tal cual (malla, texturas, esqueleto y animaciones) y se modifica."""
import math
import os
import re
import bpy
import numpy as np
from mathutils import Euler, Matrix
from . import core
from .core import V, ModelError, activate, bounds, hex_rgb, linear, link
from .mat import _light_group

FILES_3D = (".glb", ".gltf", ".fbx", ".obj", ".blend")
IMAGES = (".png", ".jpg", ".jpeg", ".webp", ".bmp")
FPS = 30


def find(path):
    """Busca en la carpeta del modelo y en el proyecto (acepta rutas res://)."""
    rel = str(path).replace("res://", "").replace("\\", "/")
    root = os.path.realpath(core.PROJECT or ".")
    for d in (core.FOLDER or ".", root):
        f = os.path.realpath(os.path.join(d, rel))
        if f.startswith(root + os.sep) and os.path.isfile(f):
            return f
    raise ModelError(f"No existe '{path}' en el proyecto")


def base(path, height=1.0, depth=None, region=None, original=False):
    """Carga un asset para modificarlo. height, depth y region=(x, y, ancho, alto en píxeles) solo valen para imágenes. original=True deja sus materiales sin adaptar (para mirarlo)."""
    f = find(path)
    ext = os.path.splitext(f)[1].lower()
    if ext in IMAGES:
        b = Base(os.path.basename(f), [_cutout(f, height, depth, region)])
        b.figures = figures(path)
        return b
    if ext not in FILES_3D:
        raise ModelError(f"No sé abrir '{ext}'. Vale: {', '.join(FILES_3D + IMAGES)}")
    before, acts = set(bpy.data.objects), set(bpy.data.actions)
    bpy.context.scene.render.fps = FPS  # antes de importar: fija en qué fotograma cae cada clave
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=f, disable_bone_shape=True)
    elif ext == ".fbx":
        bpy.ops.wm.fbx_import(filepath=f)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=f)
    else:
        with bpy.data.libraries.load(f) as (src, dst):
            dst.objects, dst.actions = src.objects, src.actions
        shown = any(o and o.type == "MESH" and not o.hide_render for o in dst.objects)
        for o in list(dst.objects):
            if o and o.type == "MESH" and o.hide_render and shown:  # lo que su autor dejó oculto no es parte del modelo
                bpy.data.objects.remove(o)
            elif o and not o.users_scene:
                link(o)
    new = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    rigs = [o for o in new if o.type == "ARMATURE"]
    rig = max(rigs, key=lambda a: sum(1 for o in new if _rig_of(o) == a), default=None)
    objs = [o for o in new if o.type == "MESH"]
    if not objs:
        raise ModelError(f"'{path}' no contiene ninguna malla")
    for o in objs + ([rig] if rig else []):
        o.hide_render = o.hide_viewport = False
        if o == rig or _rig_of(o) != rig or not rig:  # lo rígido queda suelto, en su sitio
            bone = o.parent_bone if o.parent == rig and rig else ""
            m = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = m
            if o != rig:
                if o.data.users > 1:
                    o.data = o.data.copy()
                _apply(o)
                if bone:
                    _bind(o, rig, bone)
    for o in new:
        if o not in objs and o != rig:
            bpy.data.objects.remove(o)
    for m in {s.material for o in objs for s in o.material_slots if s.material} if not original else ():
        _shade(m)
    if original is True:
        _bake_heavy(objs)
        _freeze(objs)
    b = Base(os.path.basename(f), objs, rig)
    if rig:
        b._clips([a for a in bpy.data.actions if a not in acts])
    return b


def _rig_of(o):
    if o.type != "MESH":
        return None
    return next((m.object for m in o.modifiers if m.type == "ARMATURE" and m.object), None)


def _apply(o):
    m = o.matrix_world.copy()
    if o.data.shape_keys:
        o.data.transform(m, shape_keys=True)
    else:
        o.data.transform(m)
    if m.determinant() < 0:
        o.data.flip_normals()
    o.matrix_world = Matrix.Identity(4)


def _bind(o, rig, bone):
    o.vertex_groups.clear()
    o.vertex_groups.new(name=bone).add(range(len(o.data.vertices)), 1.0, "REPLACE")
    o.parent = rig
    o.matrix_parent_inverse = rig.matrix_world.inverted()
    o.modifiers.new("Esqueleto", "ARMATURE").object = rig


def _shade(m):
    """Vista previa con luz por tonos, sin tocar el material original (que es el que se exporta)."""
    if m.node_tree is None:
        m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes.new, nt.links.new
    pbr = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if not pbr:  # materiales sin luz (unlit) y otros: se rehacen con su textura o su color
        tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image), None)
        em = next((n for n in nt.nodes if n.type == "EMISSION"), None)
        pbr = N("ShaderNodeBsdfPrincipled")
        pbr.inputs["Base Color"].default_value = em.inputs[0].default_value if em and not em.inputs[0].is_linked else m.diffuse_color
        pbr.inputs["Roughness"].default_value = 1
        if tex:
            L(tex.outputs["Color"], pbr.inputs["Base Color"])
            L(tex.outputs["Alpha"], pbr.inputs["Alpha"])
    pbr.name = "pbr"
    m["l3_kind"] = "base"
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None) or N("ShaderNodeOutputMaterial")
    geo, grp, dot, step, lit, mul, emit, clear, mix = (N(f"ShaderNode{n}") for n in ("NewGeometry", "Group", "VectorMath", "Math", "Math", "VectorMath", "Emission", "BsdfTransparent", "MixShader"))
    grp.node_tree = _light_group()
    dot.operation, step.operation, lit.operation, mul.operation = "DOT_PRODUCT", "GREATER_THAN", "MULTIPLY_ADD", "SCALE"
    L(geo.outputs["Normal"], dot.inputs[0])
    L(grp.outputs[0], dot.inputs[1])
    L(dot.outputs["Value"], step.inputs[0])
    step.inputs[1].default_value = 0.05
    L(step.outputs[0], lit.inputs[0])
    lit.inputs[1].default_value, lit.inputs[2].default_value = 0.6, 0.4
    col, alpha = pbr.inputs["Base Color"], pbr.inputs["Alpha"]
    if col.links:
        L(col.links[0].from_socket, mul.inputs[0])
    else:
        mul.inputs[0].default_value = col.default_value[:3]
    L(lit.outputs[0], mul.inputs["Scale"])
    L(mul.outputs[0], emit.inputs[0])
    if alpha.links:
        L(alpha.links[0].from_socket, mix.inputs[0])
    else:
        mix.inputs[0].default_value = alpha.default_value
    L(clear.outputs[0], mix.inputs[1])
    L(emit.outputs[0], mix.inputs[2])
    L(mix.outputs[0], out.inputs[0])


def _freeze(objs):
    """Calcula los modificadores una sola vez: si no, cada foto los repite enteros."""
    dg = bpy.context.evaluated_depsgraph_get()
    done = [(o, bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)) for o in objs if o.modifiers and not _rig_of(o)]
    for o, me in done:
        o.modifiers.clear()
        o.data = me


def _bake_heavy(objs):
    """Eevee pinta de magenta los materiales que leen demasiados atributos: su color se pasa a los vértices."""
    reads = lambda m: {getattr(n, "attribute_name", "") or getattr(n, "layer_name", "") for n in m.node_tree.nodes if n.type in ("ATTRIBUTE", "VERTEX_COLOR")} if m and m.node_tree else set()
    sc = bpy.context.scene
    for o in objs:
        if not any(len(reads(s.material)) > 8 for s in o.material_slots):
            continue
        me, engine = o.data, sc.render.engine
        c = me.color_attributes.new("l3_bake", "BYTE_COLOR", "CORNER")
        me.color_attributes.active_color = c
        mods = [(m, m.show_render) for m in o.modifiers]
        for m, _ in mods:
            m.show_render = False
        sc.render.engine, sc.cycles.samples = "CYCLES", 1
        activate(o)
        bpy.ops.object.bake(type="EMIT", target="VERTEX_COLORS")
        sc.render.engine = engine
        for m, on in mods:
            m.show_render = on
        for s in o.material_slots:
            if len(reads(s.material)) <= 8:
                continue
            m = bpy.data.materials.new("Colores")
            m.use_nodes = True
            nt = m.node_tree
            nt.nodes.clear()
            a, e, out = (nt.nodes.new(f"ShaderNode{n}") for n in ("VertexColor", "Emission", "OutputMaterial"))
            a.layer_name = "l3_bake"
            nt.links.new(a.outputs["Color"], e.inputs[0])
            nt.links.new(e.outputs[0], out.inputs[0])
            s.material = m


def _curves(act):
    for layer in act.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                yield from bag.fcurves


class Base:
    """Asset cargado. Lo que no toques se queda exactamente como estaba."""

    def __init__(self, name, objects, armature=None):
        self.name, self.armature, self.clips = name, armature, []
        self._objects = objects
        self.head_obj, self.figures = None, []

    @property
    def objects(self):
        live = set(bpy.context.scene.objects)
        self._objects = [o for o in self._objects if o in live]
        return self._objects

    @property
    def names(self):
        """Nombres de sus piezas."""
        return [o.name for o in self.objects]

    @property
    def bones(self):
        return [b.name for b in self.armature.data.bones] if self.armature else []

    @property
    def size(self):
        lo, hi = bounds(self.objects)
        return hi - lo

    def part(self, name):
        for o in self.objects:
            if o.name == name:
                return o
        raise ModelError(f"No existe la pieza '{name}'. Hay: {', '.join(self.names)}")

    def remove(self, *names):
        for n in names:
            bpy.data.objects.remove(self.part(n))
        return self

    def add(self, obj, bone=None):
        """Añade una pieza nueva. Con esqueleto, bone dice a qué hueso va fija."""
        if self.armature:
            if bone not in self.bones:
                raise ModelError(f"Indica bone= con uno de sus huesos: {', '.join(self.bones)}")
            _apply(obj)
            _bind(obj, self.armature, bone)
        self._objects.append(obj)
        return self

    def object(self, name=None):
        """Todo en un solo objeto, para usarlo como pieza de otro modelo (p. ej. c.attach(arma, 'RightHand'))."""
        objs = self.objects
        for o in objs:
            for m in [m for m in o.modifiers if m.type == "ARMATURE"]:
                o.modifiers.remove(m)
            w = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = w
            _apply(o)
            if o.data.shape_keys:
                o.shape_key_clear()
            o.vertex_groups.clear()
        activate(objs[0])
        for o in objs:
            o.select_set(True)
        if len(objs) > 1:
            bpy.ops.object.join()
        if self.armature:
            bpy.data.objects.remove(self.armature)
            self.armature, self.clips = None, []
        o = bpy.context.view_layer.objects.active
        o.name = name or os.path.splitext(self.name)[0]
        self._objects = [o]
        return o

    def scale(self, k):
        """Escala el conjunto (también esqueleto y animaciones) respecto al origen."""
        if k == 1:
            return self
        roots = [self.armature] if self.armature else []
        roots += [o for o in self.objects if o.parent != self.armature or not self.armature]
        for o in roots:
            o.matrix_world = Matrix.Scale(k, 4) @ o.matrix_world
        bpy.context.view_layer.update()
        if not self.armature:
            for o in self.objects:
                _apply(o)
        return self

    def fit(self, height):
        """Lo escala para que mida height metros de alto."""
        return self.scale(height / max(1e-6, self.size.z))

    def ground(self):
        """Lo centra en el origen y lo apoya en z=0."""
        lo, hi = bounds(self.objects)
        t = Matrix.Translation(V((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z)))
        for o in ([self.armature] if self.armature else []) + [o for o in self.objects if o.parent is None]:
            o.matrix_world = t @ o.matrix_world
        bpy.context.view_layer.update()
        return self

    def recolor(self, old, new, tolerance=0.22, parts=None):
        """Cambia un color por otro en materiales y texturas, conservando luces y sombras."""
        a, b, hits, seen = np.array(hex_rgb(old), np.float32), np.array(hex_rgb(new), np.float32), 0, set()
        for m in {s.material for o in self.objects if not parts or o.name in parts for s in o.material_slots if s.material}:
            pbr = m.node_tree.nodes.get("pbr")
            col = pbr and pbr.inputs["Base Color"]
            if not col:
                continue
            if not col.links:
                c = np.array([_srgb(x) for x in col.default_value[:3]], np.float32)
                if _near(c[None], a, tolerance)[0] > 0:
                    hits += 1
                    col.default_value = linear(new)
                    for n in m.node_tree.nodes:
                        if n.type == "VECT_MATH" and n.operation == "SCALE" and not n.inputs[0].links:
                            n.inputs[0].default_value = linear(new)[:3]
                continue
            for n in m.node_tree.nodes:
                if n.type == "TEX_IMAGE" and n.image and n.image.colorspace_settings.name == "sRGB" and n.image.name not in seen:
                    seen.add(n.image.name)
                    hits += _recolor_image(n.image, a, b, tolerance)
        if not hits:
            raise ModelError(f"Ningún material ni textura tiene un color parecido a {old}. Prueba con más tolerance= o mira views.png")
        return self

    def clip(self, name, seconds, pose, loop=True):
        """Animación nueva. pose(t) devuelve {hueso: (x, y, z) en grados}, en los ejes propios del hueso y sobre su reposo."""
        if not self.armature:
            raise ModelError("Este asset no tiene esqueleto: no se puede animar por huesos")
        ao = self.armature
        ao.animation_data_create()
        act = ao.animation_data.action = bpy.data.actions.new(name)
        act.use_fake_user = True
        n = max(2, round(seconds * FPS))
        self.reset()
        used = set()
        for f in range(n + 1):
            for bone, deg in pose(0.0 if loop and f == n else f / n).items():
                if bone not in ao.pose.bones:
                    raise ModelError(f"Animación '{name}': no existe el hueso '{bone}'. Hay: {', '.join(self.bones)}")
                pb = ao.pose.bones[bone]
                pb.rotation_mode = "QUATERNION"
                pb.rotation_quaternion = Euler([math.radians(d) for d in deg]).to_quaternion()
                pb.keyframe_insert("rotation_quaternion", frame=f)
                used.add(bone)
        self.clips.append({"name": name, "frames": n, "seconds": round(n / FPS, 3), "loop": loop})
        ao.animation_data.action = None
        self.reset()
        return self

    def reset(self):
        """Pose de reposo."""
        for b in self.armature.pose.bones if self.armature else []:
            b.matrix_basis = Matrix.Identity(4)

    def _clips(self, actions):
        ao = self.armature
        ao.animation_data_create()
        for t in list(ao.animation_data.nla_tracks):
            ao.animation_data.nla_tracks.remove(t)
        bones = [f'"{b}"' for b in self.bones]
        for act in actions:
            cs = list(_curves(act))
            if not any(b in c.data_path for c in cs for b in bones):
                bpy.data.actions.remove(act)
                continue
            start, end = act.frame_range
            for c in cs:
                for k in c.keyframe_points:
                    for p in (k.co, k.handle_left, k.handle_right):
                        p.x -= start
            act.name = re.sub(r"[^\w\- ]", "_", act.name.split("|")[-1]) or "animacion"
            act.use_fake_user = True
            n = max(1, round(end - start))
            loop = bool(re.search(r"idle|walk|run|loop|fly|swim|reposo|andar|correr", act.name, re.I))
            self.clips.append({"name": act.name, "frames": n, "seconds": round(n / FPS, 3), "loop": loop})
        ao.animation_data.action = None
        self.reset()


def _srgb(x):
    return x * 12.92 if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055


def _near(px, a, tol):
    """Parecido 0..1 al color `a`, admitiendo que esté más claro o más oscuro."""
    lum = lambda c: c.max(-1, keepdims=True)
    chroma = np.linalg.norm(px / np.maximum(lum(px), 1e-3) - a / max(float(a.max()), 1e-3), axis=-1)
    d = chroma + np.abs(lum(px)[..., 0] - a.max()) * 0.45
    return np.clip((tol - d) / (tol * 0.35), 0, 1)


def _recolor_image(img, a, b, tol):
    p = np.empty(len(img.pixels), np.float32)
    img.pixels.foreach_get(p)
    p = p.reshape(-1, 4)
    w = _near(p[:, :3], a, tol) * (p[:, 3] > 0)
    if w.max() <= 0:
        return 0
    k = p[:, :3].max(-1, keepdims=True) / max(float(a.max()), 1e-3)
    p[:, :3] = p[:, :3] * (1 - w[:, None]) + np.clip(b * k, 0, 1) * w[:, None]
    img.pixels.foreach_set(p.ravel())
    img.update()
    img.pack()
    return 1


def _cutout(f, height, depth, region):
    """La propia imagen como pieza con grosor: sus píxeles por delante y por detrás, recortada por la transparencia."""
    from .render import load
    a = _keyed(load(f))
    if region:
        x, y, w, h = (int(v) for v in region)
        a = a[max(0, y):y + h, max(0, x):x + w]
        if not a.size:
            raise ModelError(f"region={region} queda fuera de la imagen")
    solid = a[..., 3] > 0.35
    if not solid.any():
        raise ModelError("La imagen (o esa region) es transparente")
    ys, xs = np.nonzero(solid)
    a, solid = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1], solid[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    H, W = solid.shape
    step = max(1, math.ceil(max(H, W) / 160))
    rows, cols = math.ceil(H / step), math.ceil(W / step)
    pad = np.zeros((rows * step, cols * step), bool)
    pad[:H, :W] = solid
    cell = pad.reshape(rows, step, cols, step).mean((1, 3)) >= 0.5
    if not cell.any():
        cell[:] = True
    rgb = _extend(a[..., :3], solid)
    u = height / H
    d = (depth if depth is not None else 0.08 * min(height, W * u)) / 2
    verts, faces, uvs = [], [], []

    def quad(pts, uv):
        faces.append(tuple(range(len(verts), len(verts) + 4)))
        verts.extend(pts)
        uvs.extend(uv)

    X, Z = (lambda c: (min(c * step, W) - W / 2) * u), (lambda r: (H - min(r * step, H)) * u)
    U, T = (lambda c: min(c * step, W) / W), (lambda r: 1 - min(r * step, H) / H)

    def runs(line):
        e = np.flatnonzero(np.diff(np.concatenate([[0], line.astype(np.int8), [0]])))
        return zip(e[::2], e[1::2])

    for r in range(rows):
        z1, z0, t1, t0 = Z(r), Z(r + 1), T(r), T(r + 1)
        for c0, c1 in runs(cell[r]):
            x0, x1, u0, u1 = X(c0), X(c1), U(c0), U(c1)
            quad([(x0, -d, z0), (x1, -d, z0), (x1, -d, z1), (x0, -d, z1)], [(u0, t0), (u1, t0), (u1, t1), (u0, t1)])
            quad([(x1, d, z0), (x0, d, z0), (x0, d, z1), (x1, d, z1)], [(u1, t0), (u0, t0), (u0, t1), (u1, t1)])
            tm = (t0 + t1) / 2
            quad([(x0, d, z0), (x0, -d, z0), (x0, -d, z1), (x0, d, z1)], [(U(c0 + 0.5), tm)] * 4)
            quad([(x1, -d, z0), (x1, d, z0), (x1, d, z1), (x1, -d, z1)], [(U(c1 - 0.5), tm)] * 4)
        up = cell[r] & ~(cell[r - 1] if r else np.zeros(cols, bool))
        down = cell[r] & ~(cell[r + 1] if r + 1 < rows else np.zeros(cols, bool))
        for c0, c1 in runs(up):
            quad([(X(c0), -d, z1), (X(c1), -d, z1), (X(c1), d, z1), (X(c0), d, z1)], [(U(c0), T(r + 0.5)), (U(c1), T(r + 0.5))] + [(U(c1), T(r + 0.5)), (U(c0), T(r + 0.5))])
        for c0, c1 in runs(down):
            quad([(X(c0), d, z0), (X(c1), d, z0), (X(c1), -d, z0), (X(c0), -d, z0)], [(U(c0), T(r + 0.5)), (U(c1), T(r + 0.5))] + [(U(c1), T(r + 0.5)), (U(c0), T(r + 0.5))])
    m = _image_mat("Imagen", rgb)
    o = core.make_mesh("Imagen", verts, faces, m, smooth=False)
    layer = o.data.uv_layers.new(name="UVMap")
    order = np.empty(len(o.data.loops), np.int32)
    o.data.loops.foreach_get("vertex_index", order)
    layer.data.foreach_set("uv", np.array(uvs, np.float32)[order].ravel())
    o["l3_flat"] = True
    return o


def _keyed(a):
    """Lámina sin transparencia: el fondo liso que toca el borde pasa a transparente (los blancos de dentro no)."""
    if a[..., 3].min() < 0.9:
        return a
    edge = np.concatenate([a[0, :, :3], a[-1, :, :3], a[:, 0, :3], a[:, -1, :3]])
    bg = np.median(edge, 0)
    if (np.abs(edge - bg).max(-1) < 0.08).mean() < 0.8:
        return a  # no hay un fondo liso
    near = np.abs(a[..., :3] - bg).max(-1) < 0.08
    k = max(1, max(near.shape) // 250)
    small = near[::k, ::k]
    out = np.zeros_like(small)
    out[0], out[-1], out[:, 0], out[:, -1] = small[0], small[-1], small[:, 0], small[:, -1]
    while True:
        n = out.copy()
        n[1:] |= out[:-1]
        n[:-1] |= out[1:]
        n[:, 1:] |= out[:, :-1]
        n[:, :-1] |= out[:, 1:]
        n &= small
        if (n == out).all():
            break
        out = n
    for ax in (0, 1):  # margen de una celda: el borde fino lo decide `near`, a resolución completa
        out = out | np.roll(out, 1, ax) | np.roll(out, -1, ax)
    big = np.repeat(np.repeat(out, k, 0), k, 1)[:near.shape[0], :near.shape[1]]
    a = a.copy()
    a[..., 3] = np.where(near & big, 0, 1)
    return a


def _extend(rgb, solid):
    """Extiende el color hacia lo transparente (pirámide): fuera del dibujo nunca se ve negro ni fondo."""
    if solid.all() or min(solid.shape) < 2:
        return np.where(solid[..., None], rgb, rgb[solid].mean(0) if solid.any() else rgb).astype(np.float32)
    H, W = solid.shape
    h, w = (H + 1) // 2, (W + 1) // 2
    p, m = np.zeros((h * 2, w * 2, 3), np.float32), np.zeros((h * 2, w * 2), np.float32)
    p[:H, :W], m[:H, :W] = rgb * solid[..., None], solid
    m2 = m.reshape(h, 2, w, 2).sum((1, 3))
    p2 = p.reshape(h, 2, w, 2, 3).sum((1, 3)) / np.maximum(m2, 1)[..., None]
    low = _extend(p2, m2 > 0)
    up = np.repeat(np.repeat(low, 2, 0), 2, 1)[:H, :W]
    return np.where(solid[..., None], rgb, up).astype(np.float32)


def _image_mat(name, rgb):
    H, W = rgb.shape[:2]
    img = bpy.data.images.new(name, W, H, alpha=True)
    img.pixels.foreach_set(np.concatenate([rgb, np.ones((H, W, 1), np.float32)], -1)[::-1].astype(np.float32).ravel())
    img.update()
    img.pack()
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    tex, pbr = nt.nodes.new("ShaderNodeTexImage"), next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex.image = img
    if max(H, W) <= 256:
        tex.interpolation = "Closest"  # pixel art nítido
    pbr.inputs["Roughness"].default_value = 1
    pbr.inputs["Specular IOR Level"].default_value = 0
    nt.links.new(tex.outputs["Color"], pbr.inputs["Base Color"])
    _shade(m)
    return m


def _spans(line, gap):
    e = np.flatnonzero(np.diff(np.concatenate([[0], line.astype(np.int8), [0]])))
    out = []
    for a, b in zip(e[::2], e[1::2]):
        if out and a - out[-1][1] < gap:
            out[-1][1] = int(b)
        else:
            out.append([int(a), int(b)])
    return out


def figures(path):
    """Dibujos separados de una lámina, como regiones (x, y, ancho, alto) en píxeles, de arriba abajo y de izquierda a derecha."""
    from .render import load
    solid = _keyed(load(find(path)))[..., 3] > 0.35
    H, W = solid.shape
    out = []
    for y0, y1 in _spans(solid.sum(1) > 0, max(2, H // 200)):
        for x0, x1 in _spans(solid[y0:y1].sum(0) > 0, max(2, W // 200)):
            ys = np.flatnonzero(solid[y0:y1, x0:x1].any(1))
            box = (x0, y0 + int(ys[0]), x1 - x0, int(ys[-1] - ys[0]) + 1)
            if box[2] * box[3] > 0.002 * H * W:
                out.append(box)
    return out[:24]


def project(objs, path, front=None, side=None, side_r=None, back=None, within=None):
    """Pinta un modelo 3D con los dibujos de una lámina: cada cara toma el color de la vista que mejor la mira.

    side: perfil que mira a la izquierda del papel; side_r: a la derecha. Con uno basta (el otro lado se refleja).
    within: objetos que forman la figura completa, si objs es solo una parte (así encaja en su sitio del dibujo)."""
    from .render import load
    objs = [objs] if isinstance(objs, bpy.types.Object) else list(objs)
    regions = {k: v for k, v in dict(front=front, side=side, side_r=side_r, back=back).items() if v}
    if not regions:
        raise ModelError(f"Di qué región es cada vista: front=(x, y, ancho, alto)… Dibujos encontrados: {figures(path)}")
    a = _keyed(load(find(path)))
    H, W = a.shape[:2]
    tiles, spots, y = [], {}, 0
    for k, r in regions.items():
        x0, y0, w, h = (int(v) for v in r)
        t = a[max(0, y0):y0 + h, max(0, x0):x0 + w]
        s = t[..., 3] > 0.6 if t.size else np.zeros((1, 1), bool)
        if not s.any():
            raise ModelError(f"{k}={r} está vacío. Dibujos encontrados: {figures(path)}")
        ys, xs = np.flatnonzero(s.any(1)), np.flatnonzero(s.any(0))
        t, s = t[ys[0]:ys[-1] + 1, xs[0]:xs[-1] + 1], s[ys[0]:ys[-1] + 1, xs[0]:xs[-1] + 1]
        inner = s.copy()  # el filo suavizado mezcla el fondo: su color sale de dentro
        for ax in (0, 1):
            inner &= np.roll(s, 1, ax) & np.roll(s, -1, ax)
        tiles.append(_extend(t[..., :3], inner if inner.any() else s))
        spots[k] = (y, *s.shape)
        y += s.shape[0]
    wide = max(t.shape[1] for t in tiles)
    atlas = np.concatenate([np.pad(t, ((0, 0), (0, wide - t.shape[1]), (0, 0)), mode="edge") for t in tiles])
    mat = _image_mat("Lamina", atlas)
    bpy.context.view_layer.update()
    lo, hi = bounds(within or objs)
    size = [max(1e-6, v) for v in hi - lo]
    # Vista → (hacia dónde mira la cara, coordenada horizontal del dibujo, región usada)
    fx, fy = (lambda c: (c[:, 0] - lo.x) / size[0]), (lambda c: (c[:, 1] - lo.y) / size[1])
    looks = {"front": ((0, -1, 0), fx), "back": ((0, 1, 0), lambda c: 1 - fx(c)), "side": ((1, 0, 0), fy), "side_r": ((-1, 0, 0), lambda c: 1 - fy(c))}
    use = {k: (k, looks[k][1]) for k in regions}
    for k, other in (("side", "side_r"), ("side_r", "side")):
        if k not in use and other in regions:
            use[k] = (other, looks[other][1])
    if "back" not in use and "front" in use:
        use["back"] = ("front", fx)
    if "front" not in use and "back" in use:
        use["front"] = ("back", looks["back"][1])
    names = list(use)
    for o in objs:
        _apply(o)
        me = o.data
        n = len(me.polygons)
        nor, co = np.empty(n * 3, np.float32), np.empty(len(me.vertices) * 3, np.float32)
        me.polygons.foreach_get("normal", nor)
        me.vertices.foreach_get("co", co)
        vi, tot = np.empty(len(me.loops), np.int32), np.empty(n, np.int32)
        me.loops.foreach_get("vertex_index", vi)
        me.polygons.foreach_get("loop_total", tot)
        # frente y espalda ganan en las caras en diagonal: son los dibujos con más detalle
        gain = np.array([1.0 if k in ("front", "back") else 0.7 for k in names], np.float32)
        pick = np.repeat(((nor.reshape(-1, 3) @ np.array([looks[k][0] for k in names], np.float32).T) * gain).argmax(1), tot)
        c, uv = co.reshape(-1, 3)[vi], np.empty((len(vi), 2), np.float32)
        for i, k in enumerate(names):
            sel = pick == i
            src, across = use[k]
            top, h, w = spots[src]
            uv[sel, 0] = (0.5 + np.clip(across(c[sel]), 0, 1) * (w - 1)) / atlas.shape[1]
            uv[sel, 1] = 1 - (top + 0.5 + np.clip((hi.z - c[sel, 2]) / size[2], 0, 1) * (h - 1)) / atlas.shape[0]
        for layer in list(me.uv_layers):
            me.uv_layers.remove(layer)
        me.uv_layers.new(name="UVMap").data.foreach_set("uv", uv.ravel())
        me.materials.clear()
        me.materials.append(mat)
        me.polygons.foreach_set("material_index", np.zeros(n, np.int32))
        me.update()
    return objs[0] if len(objs) == 1 else objs


def reference(path, **views):
    """Vistas de una lámina con las que se compara cada construcción: REFERENCE = reference("res://art/lamina.png", front=0, three=1, side=2, back=4).

    Con un modelo 3D (.blend, .glb, .fbx, .obj) basta la ruta: reference("refs/ref1.blend"). En una lámina, cada vista es el número de dibujo (como los da figures(), de izquierda a derecha) o su región (x, y, ancho, alto). Da igual hacia qué lado mire el perfil."""
    from .render import VIEWS, camera, load, shot
    if os.path.splitext(find(path))[1].lower() in FILES_3D:  # un modelo 3D: sus vistas se renderizan
        b, out = base(path, original=True), []
        for k in views or ("front", "three", "side", "back"):
            camera(VIEWS[k], 0, (1000, 1000))
            out.append((k, shot()))
        for o in [*b.objects, *([b.armature] if b.armature else [])]:
            bpy.data.objects.remove(o)
        return out
    bad = [k for k in views if k not in VIEWS]
    if bad or not views:
        raise ModelError(f"Vistas desconocidas {bad}. Existen: {', '.join(VIEWS)}")
    found, a, out = figures(path), _keyed(load(find(path))), []
    for k, v in views.items():
        if isinstance(v, int):
            if not 0 <= v < len(found):
                raise ModelError(f"{k}={v}: la lámina tiene {len(found)} dibujos (0 a {len(found) - 1})")
            v = found[v]
        x, y, w, h = (int(n) for n in v)
        out.append((k, a[max(0, y):y + h, max(0, x):x + w].copy()))
    return out
