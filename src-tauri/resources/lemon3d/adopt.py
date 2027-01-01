"""Usar un modelo humano ya hecho como cuerpo de un Character: su malla y su pintura tal cual, con esqueleto y ropa que se ajusta a él."""
import hashlib
import math
import os
import bmesh
import bpy
import numpy as np
from mathutils.kdtree import KDTree
from . import core
from .core import V, ModelError, activate, bounds, link, make_mesh, triangles
from .clay import Clay, quads
from .mat import image_material, toon
from .shapes import join

HALF = 14  # vóxeles de distancia válida a cada lado de la piel


def coords(o):
    a = np.empty(len(o.data.vertices) * 3, np.float32)
    o.data.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)


def _tris(o):
    o.data.calc_loop_triangles()
    a = np.empty(len(o.data.loop_triangles) * 3, np.int32)
    o.data.loop_triangles.foreach_get("vertices", a)
    return a.reshape(-1, 3)


class Field:
    """Distancia a una malla cerrada en una rejilla: lo que necesita Clay para engordarla, cortarla o fundirla."""

    def __init__(self, co, tris, voxel):
        import openvdb as vdb
        self.h = voxel
        g = vdb.FloatGrid.createLevelSetFromPolygons(np.asarray(co, np.float64) / voxel, triangles=np.asarray(tris, np.uint32), halfWidth=float(HALF))
        lo = np.floor(co.min(0) / voxel).astype(int) - HALF - 1
        hi = np.ceil(co.max(0) / voxel).astype(int) + HALF + 2
        self.d = np.full(hi - lo, HALF, np.float32)
        g.copyToArray(self.d, ijk=tuple(int(i) for i in lo))
        self.d *= voxel
        self.lo = lo.astype(np.float32) * voxel

    @property
    def hi(self):
        return self.lo + self.h * np.array(self.d.shape, np.float32)

    def __call__(self, P):
        q = (np.asarray(P, np.float32) - self.lo) / self.h
        top = np.array(self.d.shape) - 1.001
        c = np.clip(q, 0, top)
        i = c.astype(np.int32)
        f = c - i
        r = 0
        for a in (0, 1):
            for b in (0, 1):
                for e in (0, 1):
                    w = (f[..., 0] if a else 1 - f[..., 0]) * (f[..., 1] if b else 1 - f[..., 1]) * (f[..., 2] if e else 1 - f[..., 2])
                    r = r + w * self.d[i[..., 0] + a, i[..., 1] + b, i[..., 2] + e]
        return r + np.linalg.norm(q - c, axis=-1) * self.h

    def closed(self, r):
        """Tela tensa: rellena los huecos más estrechos que 2r (escote, bajo el pecho, entre las nalgas)."""
        import openvdb as vdb
        g = vdb.FloatGrid(float(HALF))
        g.copyFromArray(self.d)
        p, t, q = g.convertToPolygons(min(r, (HALF - 2) * self.h))
        t = np.concatenate([t, q[:, [0, 1, 2]], q[:, [0, 2, 3]]]) if len(t) else np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
        f = Field(p.astype(np.float32) * self.h + self.lo, t, self.h)
        f.d += min(r, (HALF - 2) * self.h)
        return f

    def flipped(self):
        o = object.__new__(Field)
        o.h, o.d = self.h, self.d[::-1].copy()
        o.lo = np.array([-(self.lo[0] + self.h * (self.d.shape[0] - 1)), self.lo[1], self.lo[2]], np.float32)
        return o


def _snap(v, t, d, f):
    """Lleva a la línea de corte los vértices que casi la tocan: así el borde no deja astillas."""
    e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1)
    e = np.unique(e, axis=0)
    e = e[(d[e[:, 0]] > 0) != (d[e[:, 1]] > 0)]
    if not len(e):
        return v, d
    a, b = d[e[:, 0]], d[e[:, 1]]
    k = a / (a - b)  # dónde cruza cada arista
    v, d = v.copy(), d.copy()
    vert, k2 = np.concatenate([e[:, 0], e[:, 1]]), np.concatenate([k, 1 - k])
    other = np.concatenate([e[:, 1], e[:, 0]])
    order = np.argsort(k2)
    _, first = np.unique(vert[order], return_index=True)
    pick = order[first]
    pick = pick[k2[pick] < 0.35]
    old = v.copy()
    i, j = vert[pick], other[pick]
    v[i] = old[i] + (old[j] - old[i]) * k2[pick][:, None]
    d[i] = 1e-7  # justo encima: se queda
    return v, d


def _clip(v, t, f):
    """Recorta triángulos por donde f cambia de signo (queda f>0), con el borde justo encima de la línea."""
    d = f(v)
    d[np.abs(d) < 1e-7] = 1e-7
    s = d > 0
    n = s[t].sum(1)
    if not (n < 3).any():
        return v, t
    v, d = _snap(v, t, d, f)
    s = d > 0
    n = s[t].sum(1)
    keep, cross = t[n == 3], t[(n == 1) | (n == 2)]
    if len(cross):
        k = np.array([[int(np.nonzero(s[r] == (s[r].sum() == 1))[0][0])] for r in cross])  # el vértice que está solo
        r = np.take_along_axis(cross, (k + np.arange(3)) % 3, 1)
        e = np.concatenate([r[:, [0, 1]], r[:, [0, 2]]])
        key, inv = np.unique(np.sort(e, 1), axis=0, return_inverse=True)
        inv = inv.reshape(-1)
        a, b = v[key[:, 0]].copy(), v[key[:, 1]].copy()
        da = d[key[:, 0]]
        for _ in range(12):
            m = (a + b) / 2
            same = (f(m) > 0) == (da > 0)
            a[same], b[~same] = m[same], m[~same]
        x, y = len(v) + inv[:len(r)], len(v) + inv[len(r):]
        v = np.concatenate([v, (a + b) / 2])
        lone = s[r[:, 0]]
        keep = np.concatenate([keep, np.stack([r[:, 0], x, y], 1)[lone], np.stack([x, r[:, 1], r[:, 2]], 1)[~lone], np.stack([x, r[:, 2], y], 1)[~lone]])
    used, ix = np.unique(keep, return_inverse=True)
    return v[used], ix.reshape(-1, 3)


def shell(clay, name, material, voxel, smooth=4, tris=6000, thick=0.003, again=True):
    """Prenda como tela fina: la forma sale de los volúmenes y cada corte deja un borde limpio."""
    from .clay import _DIST
    solid = Clay()
    solid.ops = [o for o in clay.ops if not o[5]]
    o = solid.mesh(name, material, voxel=voxel, smooth=smooth, tris=tris)
    v, t = coords(o).copy(), _tris(o).copy()
    near = lambda ops, p: np.min([_DIST[k](p, *a) for k, _, _, a, _, _ in ops], 0) if ops else np.full(len(p), 1e3, np.float32)
    for i, (kind, _, _, a, _, cut) in enumerate(clay.ops):
        if cut:  # un corte no afecta a lo que se añade después (las mangas no pierden lo que quita el bajo)
            old, new = [x for x in clay.ops[:i] if not x[5]], [x for x in clay.ops[i:] if not x[5]]
            v, t = _clip(v, t, lambda p, k=kind, a=a: np.maximum(_DIST[k](p, *a), near(old, p) - near(new, p) if new else -1e3))
    for f in getattr(clay, "caps", ()):
        v, t = _clip(v, t, f)
    bpy.data.objects.remove(o)
    if not len(t):
        raise ModelError(f"'{name}' se queda sin tela: los cortes se la llevan entera")
    o = make_mesh(name, v.tolist(), t.tolist(), material)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=voxel * 0.08)
    todo, islands = set(bm.verts), []  # virutas sueltas que deja un corte
    while todo:
        st, isl = [todo.pop()], []
        while st:
            x = st.pop()
            isl.append(x)
            for e in x.link_edges:
                y = e.other_vert(x)
                if y in todo:
                    todo.discard(y)
                    st.append(y)
        islands.append(isl)
    big = max(map(len, islands))
    bmesh.ops.delete(bm, geom=[x for i in islands if len(i) < big * 0.03 for x in i], context="VERTS")
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=voxel * 0.05)
    bmesh.ops.join_triangles(bm, faces=bm.faces, angle_face_threshold=0.7, angle_shape_threshold=1.2)
    bm.to_mesh(o.data)
    bm.free()
    got = triangles(o)
    if again and got < tris * 0.4:  # los cortes se llevan casi todo: se repite con más detalle en lo que queda
        bpy.data.objects.remove(o)
        return shell(clay, name, material, voxel, smooth, int(tris * min(7, 0.55 * tris / max(1, got))), thick, False)
    m = o.modifiers.new("t", "SOLIDIFY")
    m.thickness, m.offset = thick, -1
    core.apply_mod(o, m)
    return o


# ---- Leer el modelo ------------------------------------------------------------------------------------


def _load(path, props, without=()):
    from .base import base
    b = base(path, original="raw")
    for w in without:
        gone = [o for o in b.objects if o.name.startswith(w)]
        if not gone:
            raise ModelError(f"without: no hay ninguna pieza que empiece por '{w}'. Tiene: {', '.join(b.names)}")
        for o in gone:
            bpy.data.objects.remove(o)
    for o in b.objects:
        for k, v in (props or {}).items():
            if k in o.keys():
                o[k] = float(v)
    known = {k for o in b.objects for k in o.keys()}
    lost = [k for k in props or {} if k not in known]
    if lost:
        raise ModelError(f"El modelo no tiene los controles {lost}. Tiene: {', '.join(sorted(k for k in known if not k.startswith('l3_'))) or 'ninguno'}")
    for o in b.objects:
        o.update_tag()
        for m in list(o.modifiers):  # fuera contornos y suavizados de millones de caras: aquí el contorno lo pone finish()
            if m.type == "SUBSURF" and triangles(o) > 20000:
                m.levels = 1  # suficiente para que la pintura salga lisa
            elif m.type == "NODES" or m.type == "SOLIDIFY" and m.use_flip_normals:
                o.modifiers.remove(m)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    done = [(o, bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)) for o in b.objects]
    for o, me in done:
        o.modifiers.clear()
        o.data = me
        o.vertex_groups.clear()
        o.parent = None
    if b.armature:
        bpy.data.objects.remove(b.armature)
    return b.objects


def _face_front(objs):
    """Hay materiales que cambian según desde dónde se miran: se dejan como se ven de frente."""
    seen = set()

    def fix(nt):
        if not nt or nt.name in seen:
            return
        seen.add(nt.name)
        for n in list(nt.nodes):
            if n.type == "GROUP":
                fix(n.node_tree)
            out = {"NEW_GEOMETRY": "Incoming", "TEX_COORD": "Camera", "CAMERA": "View Vector"}.get(n.type)
            for l in list(n.outputs[out].links) if out else []:
                c = nt.nodes.new("ShaderNodeCombineXYZ")
                c.inputs[1].default_value = -1.0
                nt.links.new(c.outputs[0], l.to_socket)
    for m in {s.material for o in objs for s in o.material_slots if s.material}:
        if m.node_tree is None:
            m.use_nodes = True
        nt = m.node_tree
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        src = out and out.inputs[0].links and out.inputs[0].links[0].from_node
        if src and src.type == "BSDF_PRINCIPLED":  # material con luz: se pinta con su color propio
            e, col = nt.nodes.new("ShaderNodeEmission"), src.inputs["Base Color"]
            e.inputs[0].default_value = col.default_value
            if col.links:
                nt.links.new(col.links[0].from_socket, e.inputs[0])
            nt.links.new(e.outputs[0], out.inputs[0])
        fix(nt)


def _drop_clear(o):
    """Quita las caras transparentes: horneadas saldrían negras."""
    mats = [m for m in o.data.materials if m and m.node_tree and any(n.type == "BSDF_TRANSPARENT" for n in m.node_tree.nodes)]
    if not mats:
        return o
    undo = []
    for m in mats:
        for n in m.node_tree.nodes:
            if n.type == "EMISSION":
                undo.append((m.node_tree, n, [l.from_socket for l in n.inputs[0].links], tuple(n.inputs[0].default_value)))
                for l in list(n.inputs[0].links):
                    m.node_tree.links.remove(l)
                n.inputs[0].default_value = (1, 1, 1, 1)
    me, sc = o.data, bpy.context.scene
    prev = me.color_attributes.active_color
    c = me.color_attributes.new("l3_alpha", "FLOAT_COLOR", "CORNER")
    me.color_attributes.active_color = c
    sc.render.engine, sc.cycles.samples = "CYCLES", 1
    activate(o)
    bpy.ops.object.bake(type="EMIT", target="VERTEX_COLORS")
    a = np.empty(len(me.loops) * 4, np.float32)
    me.color_attributes["l3_alpha"].data.foreach_get("color", a)
    a = a.reshape(-1, 4)[:, :3].max(1)
    clear = {m.name for m in mats}
    bm = bmesh.new()
    bm.from_mesh(me)
    gone = [f for f, p in zip(bm.faces, me.polygons) if me.materials[p.material_index] and me.materials[p.material_index].name in clear and a[p.loop_start:p.loop_start + p.loop_total].mean() < 0.5]
    bmesh.ops.delete(bm, geom=gone, context="FACES")
    bm.to_mesh(me)
    bm.free()
    me.color_attributes.remove(me.color_attributes["l3_alpha"])
    if prev and prev.name in me.color_attributes:
        me.color_attributes.active_color = me.color_attributes[prev.name]
    for nt, n, src, val in undo:
        n.inputs[0].default_value = val
        for s in src:
            nt.links.new(s, n.inputs[0])
    return o


def _open(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    n = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    bm.free()
    return n


def _split(objs):
    """(cuerpo, cabeza, trazos del cuerpo, trazos de la cara, altura)."""
    lo, hi = bounds(objs)
    h = hi.z - lo.z
    if h < 1.6 * (hi.y - lo.y):
        raise ModelError("Para usarlo como cuerpo tiene que ser una persona de pie, mirando a -Y")
    for o in objs:
        o.data.transform(__import__("mathutils").Matrix.Translation((-(lo.x + hi.x) / 2, 0, -lo.z)))
    box = {o: bounds([o]) for o in objs}
    solid = [o for o in objs if not _open(o) or triangles(o) > 0.15 * sum(map(triangles, objs))]
    main = max(solid, key=lambda o: box[o][1].z - box[o][0].z)
    top = [o for o in solid if o is not main and box[o][0].z > 0.80 * h]
    head = max(top, key=lambda o: (box[o][1] - box[o][0]).length, default=None) if top and box[main][1].z < 0.97 * h else None
    chin = box[head][0].z if head else None
    up = lambda o: head is not None and box[o][0].z > chin + 0.02 * h
    return ([o for o in solid if o is not head and not up(o)], [o for o in solid if o is head or up(o)],
            [o for o in objs if o not in solid and not up(o)], [o for o in objs if o not in solid and up(o)], h, chin)


def _paint(low, highs, name, size):
    """Pasa la pintura original (sea cual sea su material) a una textura de la malla ligera."""
    from .base import _apply
    sc = bpy.context.scene
    activate(low)
    while low.data.uv_layers:
        low.data.uv_layers.remove(low.data.uv_layers[0])
    low.data.uv_layers.new(name="UV")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.002)
    bpy.ops.object.mode_set(mode="OBJECT")
    img = bpy.data.images.new(name, size, size)
    sc.render.engine, sc.cycles.samples, sc.cycles.device = "CYCLES", 1, "CPU"
    bk = sc.render.bake
    bk.margin = 6
    own = highs is None
    if not own:
        low.data.materials.clear()
        m = bpy.data.materials.new("tmp")
        m.use_nodes = True
        low.data.materials.append(m)
        low.data.polygons.foreach_set("material_index", [0] * len(low.data.polygons))
    for m in low.data.materials:
        if m and m.node_tree:
            n = m.node_tree.nodes.new("ShaderNodeTexImage")
            n.image = img
            m.node_tree.nodes.active = n
    bpy.ops.object.select_all(action="DESELECT")
    for o in highs or []:
        o.select_set(True)
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    h = bounds([low])[1].z
    bpy.ops.object.bake(type="EMIT", use_selected_to_active=not own, cage_extrusion=0.004 * h / 1.65, max_ray_distance=0.010 * h / 1.65)
    f = os.path.join(bpy.app.tempdir or "/tmp", f"{name}_{os.getpid()}.png")
    img.filepath_raw, img.file_format = f, "PNG"
    img.save()
    bpy.data.images.remove(img)
    mat = image_material(f, name)
    tex = next(n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    tex.image.pack()
    os.remove(f)
    low.data.materials.clear()
    low.data.materials.append(mat)
    low.data.polygons.foreach_set("material_index", [0] * len(low.data.polygons))
    low.data.polygons.foreach_set("use_smooth", [True] * len(low.data.polygons))
    for a in [a.name for a in low.data.attributes if not a.is_internal and not a.is_required and a.name != "UV"]:
        if a in low.data.attributes:
            low.data.attributes.remove(low.data.attributes[a])
    return low


def _copy(o):
    c = o.copy()
    c.data = o.data.copy()
    return link(c)


def _light(objs, tris, name, remesh=False):
    """Copia ligera y unida de varias mallas; remesh la rehace en cuadriláteros."""
    total = sum(map(triangles, objs))
    out = []
    for o in objs:
        c = _copy(o)
        if total > tris and remesh and quads(c, int(tris * triangles(o) / total)):
            out.append(c)
            continue
        if total > tris:
            m = c.modifiers.new("d", "DECIMATE")
            m.ratio = tris / total
            core.apply_mod(c, m)
        out.append(c)
    return join(out, name) if len(out) > 1 else (setattr(out[0], "name", name), out[0])[1]


def _prepare(path, tris, props, without):
    """Mallas ligeras y pintadas. Tarda la primera vez; luego sale de la caché del proyecto."""
    from .base import find
    f = find(path)
    with open(f, "rb") as s:
        key = hashlib.sha256(s.read() + repr((6, tris, sorted((props or {}).items()), sorted(without))).encode()).hexdigest()[:20]
    store = os.path.join(core.PROJECT or ".", ".lemon", "3d", ".cache", key + ".blend")
    names = ("Cuerpo", "Cabeza", "Detalles", "Rasgos", "Volumen")
    if os.path.isfile(store):
        with bpy.data.libraries.load(store) as (src, dst):
            dst.objects = [n for n in names if n in src.objects]
        got = {o.name: link(o) for o in dst.objects}
    else:
        body, head, marks, face, h, chin = _split(_load(path, props, without))
        _face_front(body + head + marks + face)
        got = {}
        vol = _light(body, 60000, "Volumen")  # para medir y ajustar la ropa
        got["Volumen"] = vol
        got["Cuerpo"] = _paint(_light(body, int(tris * 0.55), "Cuerpo", True), body, "Piel", 2048)
        if head:
            got["Cabeza"] = _paint(_light(head, int(tris * 0.25), "Cabeza"), head, "Rostro", 2048)
        if marks:
            got["Detalles"] = _paint(_drop_clear(_light(marks, int(tris * 0.05), "Detalles")), None, "Trazos", 1024)
        if face:
            got["Rasgos"] = _paint(_drop_clear(_light(face, int(tris * 0.25), "Rasgos")), None, "Mirada", 2048)
        for o in body + head + marks + face:
            bpy.data.objects.remove(o)
        for o in got.values():
            o["l3_h"], o["l3_chin"] = h, chin or 0.0
        os.makedirs(os.path.dirname(store), exist_ok=True)
        bpy.data.libraries.write(store, set(got.values()), fake_user=True)
    return got


class Adopt:
    """Método de Character: body_from()."""

    def body_from(self, path, tris=36000, joints=None, props=None, without=()):
        """Usa un modelo humano (.blend, .glb, .fbx, .obj) como cuerpo y cara: conserva su malla y su pintura y le pone esqueleto. Sustituye a body() y face().

        De pie, mirando a -Y, con los brazos bajados o en A. props: controles propios del archivo ({"Sonrisa": 0.6}). without: piezas que no quieres, por el principio de su nombre (tirantes, pelo, ropa que vas a rehacer). joints: corrige una articulación si la medida falla ({"Leftelbow": (x, y, z)}, en metros).
        """
        if self.skin_obj:
            raise ModelError("body_from() sustituye a body(): llama solo a uno")
        got = _prepare(path, tris, props, (without,) if isinstance(without, str) else tuple(without))
        vol = got.pop("Volumen")
        h0, chin = vol["l3_h"], vol["l3_chin"]
        f = self.height / h0
        for o in [vol, *got.values()]:
            o.data.transform(__import__("mathutils").Matrix.Scale(f, 4))
        self.ink = min(self.ink, 0.0024)  # línea fina, como la de una ilustración
        co, tr = coords(vol), _tris(vol)
        arm = self._arm_parts(co, tr)
        self._measure(co, chin * f, joints or {}, coords(got["Cabeza"]) if "Cabeza" in got else None, arm)
        if not arm.any():
            arm = self._arm_near(co)
        vox = self.height / 330
        face_arm = arm[tr].all(1)
        self.fields = {}
        for name, sel in (("torso", ~face_arm), ("arms", face_arm)):
            v, t = _sealed(co, tr[sel])
            self.fields[name] = Field(v, t, vox)
        bpy.data.objects.remove(vol)
        self.skin_obj = self._keep(got["Cuerpo"])
        self.skin = self.skin_obj.data.materials[0]
        if "Cabeza" in got:
            self.head_obj = self._keep(got["Cabeza"], "Head")
        else:
            self.head_obj = self.skin_obj
        if "Rasgos" in got:
            got["Rasgos"]["l3_flat"] = True
            self.face_obj = self._keep(got["Rasgos"], "Head")
        if "Detalles" in got:
            got["Detalles"]["l3_flat"] = True
            self.marks_obj = self._keep(got["Detalles"])
        return self

    # ---- Medidas -----------------------------------------------------------------------------------

    def _measure(self, co, chin, joints, head, arm):
        h = self.height
        x, z = co[:, 0], co[:, 2]
        half = lambda zz, m=None, e=0.006: co[(np.abs(z - zz) < e * h) & (m if m is not None else True)]
        if not chin:  # una sola malla: el cuello es lo más estrecho bajo la cabeza
            zs = np.arange(0.76, 0.93, 0.004) * h
            w = [np.ptp(half(s)[:, 0]) if len(half(s)) else 9 for s in zs]
            chin = zs[int(np.argmin(w))] + 0.03 * h
        mid = np.array([s for s in np.arange(0.30, 0.65, 0.004) * h if (np.abs(half(s)[:, 0]) < 0.0025 * h).any()])
        crotch = float(mid.min()) if len(mid) else 0.5 * h
        hip = crotch + 0.03 * h
        T = chin - hip
        self.H = h - chin
        self.heads = h / self.H
        U = self.U = T / 2.55
        # el brazo: de la articulación del hombro al punto más alejado
        sz = chin - 0.185 * T
        L = co[(x > 0.03 * h) & (z > 0.30 * h) & (z < chin) & (arm if arm.any() else True)]
        top = L[np.abs(L[:, 2] - sz) < 0.01 * h]
        S = np.array([top[:, 0].max() - 0.021 * h, float(np.median(top[top[:, 0] > top[:, 0].max() - 0.03 * h][:, 1])), sz], np.float32)
        out = L[L[:, 0] > L[:, 0].max() - 0.02 * h]
        low = out[np.argmin(out[:, 2])] if len(out) else L[np.argmax(np.linalg.norm(L - S, axis=1))]
        near = L[np.linalg.norm(L - low, axis=1) < 0.075 * h]
        tip = near[np.argmax(np.linalg.norm(near - S, axis=1))]
        d = tip - S
        n = float(np.linalg.norm(d))
        d /= n

        def ring(t, guess, r=0.034):
            """Centro del brazo en la fracción t, siguiendo su curva."""
            q = L[(np.abs((L - S) @ d - t * n) < 0.008 * h) & (np.linalg.norm(L - guess, axis=1) < r * h * 1.6)]
            return (q.min(0) + q.max(0)) / 2 if len(q) else guess
        line, p = {0.0: S}, S
        for t in np.arange(0.08, 0.80, 0.04):
            p = ring(t, p + d * 0.04 * n if t > 0.1 else S + d * t * n)
            line[round(float(t), 2)] = p
        at = lambda t: line[min(line, key=lambda k: abs(k - t))]
        elbow, wrist = at(0.44), at(0.76)
        J = {}
        body = lambda s: (lambda q: V((0, float(q[:, 1].min() + q[:, 1].max()) / 2, s)))(co[(np.abs(z - s) < 0.008 * h) & (np.abs(x) < 0.05 * h)])
        ws = np.arange(hip + 0.10 * h, chin - 0.56 * T, 0.004 * h)
        inner = lambda s: co[(np.abs(z - s) < 0.006 * h) & (~arm if arm.any() else np.abs(x) < S[0] * 0.95)]
        waist = float(ws[int(np.argmin([np.ptp(self._core(inner(s))) for s in ws]))]) if len(ws) else chin - 0.7 * T
        J["crown"], J["chin"] = V((0, 0.02 * U, h)), body(chin - 0.01 * h)
        J["chin"].z = chin
        J["neck"], J["waist"] = body(chin - 0.10 * T), body(waist)
        J["hips"] = V((0, J["waist"].y, hip + 0.10 * T))
        J["chest"] = V((0, J["waist"].y * 0.6 + J["neck"].y * 0.4, chin - 0.40 * T))
        leg = lambda s: co[(np.abs(z - s) < 0.008 * h) & (x > 0) & (x < 0.16 * h)]
        c2 = lambda q: (q.min(0) + q.max(0)) / 2
        hw = float(np.abs(self._core(inner(hip))).max())
        wide = lambda s: (float(np.abs(self._core(inner(s))).max()), *(lambda y: (float(y.max() - y.min()) / 2, float(y.max() + y.min()) / 2))(inner(s)[:, 1]))
        self.girth = wide(waist), wide(hip)  # semiancho, semifondo y centro de cintura y cadera
        knee, ank = c2(leg(0.56 * hip)), c2(leg(0.052 * h))
        foot = co[(z < 0.04 * h) & (x > 0)]
        toe = foot[np.argmin(foot[:, 1])]
        J["Lefthip"] = V((max(0.45 * hw, knee[0] * 0.7), J["waist"].y, hip))
        J["Leftknee"], J["Leftankle"] = V((*knee[:2], 0.56 * hip)), V((*ank[:2], 0.052 * h))
        J["Lefttoe"] = V((toe[0], toe[1] + 0.005 * h, 0.012 * h))
        J["Leftball"] = J["Leftankle"].lerp(J["Lefttoe"], 0.68)
        J["Leftball"].z = 0.014 * h
        J["Leftarm"], J["Leftelbow"], J["Leftwrist"] = V(S), V(elbow), V(wrist)
        J["Leftfingers"] = V(wrist).lerp(V(tip), 0.55)
        J["Leftclav"] = V((0.14 * U, S[1], sz + 0.02 * U))
        for k, p in joints.items():
            if k not in J:
                raise ModelError(f"Articulación desconocida '{k}'. Existen: {', '.join(J)}")
            J[k] = V(p)
        for k in [k for k in J if k.startswith("Left")]:
            r = "Right" + k[4:]
            J[r] = V(joints[r]) if r in joints else V((-J[k].x, J[k].y, J[k].z))
        self.J = J
        a = (J["Leftwrist"] - J["Leftarm"]).normalized()
        self.arm_dir = V((a.x, 0, a.z)).normalized()
        self.arm_tilt = 45 - math.degrees(math.atan2(a.x, -a.z))  # las animaciones cuentan desde 45°
        # las prendas con forma propia (falda, brazaletes) usan proporciones: se calibran con las medidas reales
        fa = (J["Leftelbow"] + (J["Leftwrist"] - J["Leftelbow"]) * 0.3)
        q = L[np.linalg.norm(L - np.array(fa), axis=1) < 0.05 * h]
        q = q[np.abs((q - np.array(fa)) @ np.array(a)) < 0.01 * h]
        self.k.update(waist=float(np.abs(self._core(inner(waist))).max()) / (0.44 * U), hips=hw / (0.62 * U),
                      arms=float(np.linalg.norm(q - np.array(fa), axis=1).mean()) / (0.14 * U) if len(q) else 1.0)
        zc = chin + 0.60 * self.H
        up = head if head is not None else co
        up = up[(up[:, 2] > zc) & (up[:, 2] < zc + 0.12 * self.H)]
        lo, hi = up.min(0), up.max(0)
        rz = 0.40 * self.H
        self.head = {"c": V((0, float(lo[1] + hi[1]) / 2, h - rz)), "r": V((float(hi[0] - lo[0]) / 2, float(hi[1] - lo[1]) / 2, rz))}

    @staticmethod
    def _core(q):
        """x del tronco en una rebanada, sin los brazos que cuelgan al lado."""
        s = np.sort(np.abs(q[:, 0])) if len(q) else np.zeros(1)
        gap = np.nonzero(np.diff(s) > 0.012)[0]
        s = s[:gap[0] + 1] if len(gap) and s[gap[0]] > 0.03 else s
        return np.concatenate([-s, s])

    def _arm_parts(self, co, tr):
        """Brazos que ya vienen como malla aparte (ninguno si el cuerpo es de una pieza)."""
        parent = np.arange(len(co))
        e = np.concatenate([tr[:, [0, 1]], tr[:, [1, 2]]])
        while True:  # componentes conexas
            m = np.minimum(parent[e[:, 0]], parent[e[:, 1]])
            new = parent.copy()
            np.minimum.at(new, e[:, 0], m)
            np.minimum.at(new, e[:, 1], m)
            new = new[new]
            if (new == parent).all():
                break
            parent = new
        arm = np.zeros(len(co), bool)
        for r in np.unique(parent):
            i = parent == r
            c = co[i]
            if (np.ptp(c[:, 2]) > 0.2 * self.height or np.ptp(c[:, 0]) > 0.2 * self.height) and np.abs(c[:, 0]).min() > 0.02 * self.height:
                arm |= i
        return arm

    def _arm_near(self, co):
        """Cuerpo de una pieza: es brazo lo que está cerca de sus huesos."""
        p = np.abs(co[:, 0:1])
        q = np.concatenate([p, co[:, 1:]], 1)
        dist = lambda a, b: (lambda A, D: np.linalg.norm(q - A - np.clip((q - A) @ D / (D @ D), 0, 1)[:, None] * D, axis=1))(np.array(self.J[a], np.float32), np.array(self.J[b] - self.J[a], np.float32))
        d = np.minimum(np.minimum(dist("Leftarm", "Leftelbow"), dist("Leftelbow", "Leftwrist")), dist("Leftwrist", "Leftfingers"))
        return (d < 0.05 * self.height) & (q[:, 0] > self.J["Leftarm"].x - 0.02 * self.height)

    # ---- Volúmenes para la ropa: los mismos nombres que en Character ---------------------------------

    def _skin_op(self, c, part, g, planes=(), blend=0.02, tight=0.0):
        key = (part, tight)
        f = self.fields.get(key) or self.fields.setdefault(key, self.fields[part].closed(tight) if tight else self.fields[part])
        lo, hi = f.lo.copy(), f.hi.copy()
        pl = tuple((np.array(n, np.float32), float(d)) for n, d in planes)
        for n, d in pl:  # acota la caja cuando el plano sigue un eje
            for i in range(3):
                if n[i] == 1:
                    hi[i] = min(hi[i], d)
                elif n[i] == -1:
                    lo[i] = max(lo[i], -d)
        c.ops.append(("field", lo, hi, (f, float(g), pl), max(1e-5, blend), False))
        return c

    def _cap(self, c, part, g, n, d):
        """Abre el extremo plano de una manga o pernera."""
        f, n = self.fields[part], np.array(n, np.float32)
        c.caps = [*getattr(c, "caps", ()), lambda p: -np.minimum(p @ n - d + 0.0015 * self.height, 0.006 * self.height + g - f(p))]

    def _fit_torso(self, c, g, tight=0.007):
        return self._skin_op(c, "torso", g, [((0, 0, -1), -(self.J["Lefthip"].z - 0.10 * self.height))], tight=tight * self.height)

    def _fit_legs(self, c, to, frm, g, flat):
        a, b = self.J["Lefthip"].z, self.J["Leftankle"].z
        pl = []
        if frm > 0:
            pl.append(((0, 0, 1), core.lerp(a, b, frm)))
        else:
            pl.append(((0, 0, 1), a + 0.05 * self.height))
        if to < 1:
            pl.append(((0, 0, -1), -core.lerp(a, b, to)))
        self._skin_op(c, "torso", g, pl)
        if flat:
            for n, d in pl if frm > 0 else pl[1:]:
                self._cap(c, "torso", g, n, d)
        return c

    def _fit_arms(self, c, to, frm, g, flat):
        a, e, w = (np.array(self.J["Left" + k], np.float32) for k in ("arm", "elbow", "wrist"))
        L1, L2 = np.linalg.norm(e - a), np.linalg.norm(w - e)

        def plane(t):
            s = t * (L1 + L2)
            p, d = (a + (e - a) * s / L1, (e - a) / L1) if s <= L1 else (e + (w - e) * (s - L1) / L2, (w - e) / L2)
            return p, d
        for m in (1, -1):
            f = np.array([m, 1, 1], np.float32)
            pl = [((-m, 0, 0), 0.0)]
            for t, sign in ((to, 1), (frm, -1)):
                if t >= 1 and sign > 0:
                    t = 1.02
                if t <= 0:
                    continue
                p, d = plane(t)
                n = d * f * sign
                pl.append((tuple(n), float(n @ (p * f))))
                if flat:
                    self._cap(c, "arms", g, *pl[-1])
            self._skin_op(c, "arms", g, pl, blend=0.006)
        return c

    def _fit_hand(self, c, g):
        w, d = np.array(self.J["Leftwrist"], np.float32), np.array(self.J["Leftwrist"] - self.J["Leftelbow"], np.float32)
        d /= np.linalg.norm(d)
        return self._skin_op(c, "arms", g, [((-1, 0, 0), 0.0), (tuple(-d), float(-d @ w))])

    def _fit_feet(self, c, g):
        return self._skin_op(c, "torso", g, [((0, 0, 1), self.J["Leftankle"].z + 0.03 * self.height)])

    # ---- Pesos -------------------------------------------------------------------------------------

    def _is_arm(self, co):
        return self.fields["arms"](co) < self.fields["torso"](co)


def _sealed(v, t):
    """Parte de una malla, con los agujeros tapados: el campo de distancia necesita volúmenes cerrados."""
    used, ix = np.unique(t, return_inverse=True)
    v, t = v[used], ix.reshape(-1, 3)
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    pairs = {tuple(x) for x in e.tolist()}
    edge = {a: b for b, a in pairs if (a, b) not in pairs}
    extra, pts = [], []
    while edge:
        s, b = edge.popitem()
        loop = [s]
        while b != s and b in edge:
            loop.append(b)
            b = edge.pop(b)
        c = len(v) + len(pts)
        pts.append(v[loop].mean(0))
        extra += [(loop[i], loop[(i + 1) % len(loop)], c) for i in range(len(loop))]
    return (np.concatenate([v, np.array(pts, np.float32)]), np.concatenate([t, np.array(extra)])) if extra else (v, t)
