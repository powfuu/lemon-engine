"""Imágenes para revisar el modelo (las mira la IA) y spritesheets para el juego."""
import json
import math
import os
import tempfile
import bpy
import numpy as np
from . import mat
from .core import V, ModelError, bounds, linear, link, meshes

VIEWS = {"front": 0, "three": 35, "side": 90, "back": 180, "three_back": 145, "side_r": -90}


def _points():
    """Vértices evaluados (muestreados): el encuadre se ajusta a lo que se ve, no a la caja."""
    dg, out = bpy.context.evaluated_depsgraph_get(), []
    for o in meshes():
        e = o.evaluated_get(dg)
        n = len(e.data.vertices)
        a = np.empty(n * 3, np.float32)
        e.data.vertices.foreach_get("co", a)
        a = a.reshape(-1, 3)[:: max(1, n // 3000)]
        out.append(a @ np.array(e.matrix_world.to_3x3(), np.float32).T + np.array(e.matrix_world.translation, np.float32))
    return np.concatenate(out)


def camera(angle=0.0, tilt=0.0, size=(640, 640), frame=None, pad=1.08, scale=None):
    """Cámara ortográfica encuadrada. angle: 0 frente, 90 su lado izquierdo, 180 espalda."""
    sc = bpy.context.scene
    cam = bpy.data.objects.get("L3Cam") or link(bpy.data.objects.new("L3Cam", bpy.data.cameras.new("L3Cam")))
    lo, hi = frame or bounds(meshes())
    c, a, e = (lo + hi) / 2, math.radians(angle), math.radians(tilt)
    d = V((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
    dist = (hi - lo).length * 2 + 1
    cam.location = c + d * dist
    cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    right, up = cam.rotation_euler.to_matrix() @ V((1, 0, 0)), cam.rotation_euler.to_matrix() @ V((0, 1, 0))
    if frame:
        pts = np.array([[x, y, z] for x in (lo.x, hi.x) for y in (lo.y, hi.y) for z in (lo.z, hi.z)], np.float32)
    else:
        pts = _points()
    u, v = (pts - np.array(c)) @ np.array(right), (pts - np.array(c)) @ np.array(up)
    if not frame:  # centra lo que se ve
        cam.location += right * float((u.max() + u.min()) / 2) + up * float((v.max() + v.min()) / 2)
        w, h = float(np.ptp(u)), float(np.ptp(v))
    else:
        w, h = 2 * float(np.abs(u).max()), 2 * float(np.abs(v).max())
    cam.data.type, cam.data.sensor_fit = "ORTHO", "HORIZONTAL"
    cam.data.ortho_scale = scale or max(w, h * size[0] / size[1]) * pad
    cam.data.clip_end = dist * 3
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = size[0], size[1], 100
    mat.set_light(right * -0.45 + d * 0.75 + up * 0.60)
    return cam


def shot(transparent=True, samples=16, engine="BLENDER_EEVEE"):
    """Renderiza y devuelve RGBA (alto, ancho, 4) de arriba abajo, 0..1 en sRGB."""
    sc = bpy.context.scene
    sc.render.engine = engine
    sc.eevee.taa_render_samples = samples
    sc.render.film_transparent = transparent
    sc.render.image_settings.file_format, sc.render.image_settings.color_mode = "PNG", "RGBA"
    f = os.path.join(tempfile.mkdtemp(prefix="l3d"), "s.png")
    sc.render.filepath = f
    bpy.ops.render.render(write_still=True)
    a = load(f)
    os.remove(f)
    os.rmdir(os.path.dirname(f))
    return a


def load(path):
    img = bpy.data.images.load(str(path))
    img.colorspace_settings.name = "Non-Color"
    a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(a)
    a = a.reshape(img.size[1], img.size[0], 4)[::-1].copy()
    bpy.data.images.remove(img)
    return a


def save(a, path):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    img = bpy.data.images.new("o", a.shape[1], a.shape[0], alpha=True)
    img.colorspace_settings.name = "Non-Color"
    img.alpha_mode = "STRAIGHT"
    img.pixels.foreach_set(np.ascontiguousarray(a[::-1], np.float32).ravel())
    img.filepath_raw, img.file_format = str(path), "PNG"
    img.save()
    bpy.data.images.remove(img)
    return str(path)


def over(a, bg):
    """Compone sobre un color liso."""
    c = np.array([x for x in bg] + [1.0], np.float32)
    return np.concatenate([a[..., :3] * a[..., 3:] + c[:3] * (1 - a[..., 3:]), np.ones_like(a[..., 3:])], -1)


BG = (0.80, 0.81, 0.84)


def views(path, names=("front", "three", "side", "back"), cell=560, character=None):
    """Una sola imagen con las vistas en fila."""
    lo, hi = bounds(meshes())
    s = hi - lo
    ratio = max(0.45, min(1.6, max(s.x, s.y) / max(1e-6, s.z)))
    size = (max(260, int(cell * ratio)), cell) if ratio < 1 else (cell, max(260, int(cell / ratio)))
    out, tilt = [], 0 if character else 12
    k = max(camera(VIEWS[n], tilt, size).data.ortho_scale for n in names)  # misma escala en todas
    for n in names:
        camera(VIEWS[n], tilt, size, scale=k)
        out.append(over(shot(), BG))
    gap = np.full((size[1], 6, 4), 1.0, np.float32)
    row = [out[0]]
    for o in out[1:]:
        row += [gap, o]
    return save(np.concatenate(row, 1), path)


def face(c, path, size=520):
    """Primer plano de la cabeza: frente y tres cuartos."""
    H, z = c.H, c.J["chin"].z
    box = (V((-0.52 * H, -0.5 * H, z - 0.12 * H)), V((0.52 * H, 0.5 * H, z + 1.10 * H)))
    out = []
    for a in (0, 35):
        camera(a, 0, (size, size), box, 1.0)
        out.append(over(shot(), BG))
    return save(np.concatenate(out, 1), path)


def mesh(path, character=None, size=760):
    """La malla sin maquillaje: volumen en gris y alambre, sin color, contorno ni trazos pintados."""
    objs = [o for o in meshes() if not o.get("l3_flat") and not o.hide_render]
    sc, sh = bpy.context.scene, bpy.context.scene.display.shading
    hidden, off, made = [o for o in meshes() if o not in objs and not o.hide_render], [], []
    for o in hidden:
        o.hide_render = True
    for o in objs:
        m = o.modifiers.get("l3_outline")
        if m and m.show_render:
            m.show_render = False
            off.append(m)
    lo, hi = bounds(objs)
    box = None
    if character and character.head_obj:  # de cadera a coronilla: donde se juzga un personaje
        a, b = character.J["hips"].z, character.J["crown"].z
        r = (b - a) * 0.56
        box = (V((-r, -r, (a + b) / 2 - r)), V((r, r, (a + b) / 2 + r)))
    sh.light, sh.color_type, sh.show_cavity, sh.cavity_type = "STUDIO", "OBJECT", True, "BOTH"
    old = [tuple(o.color) for o in objs]
    for o in objs:
        o.color = (0.74, 0.74, 0.77, 1)
    out = []
    try:
        for i, (angle, frame) in enumerate(((30, None if box else (lo, hi)), (30, box or (lo, hi)))):
            if i:
                for o in objs:
                    c = o.copy()
                    c.data = o.data.copy()
                    made.append(link(c))
                    c.color = (0.03, 0.03, 0.05, 1)
                    w = c.modifiers.new("w", "WIREFRAME")
                    w.thickness = max(hi - lo) * 0.0005
            camera(angle, 0 if character else 15, (size, size), frame, 1.04)
            out.append(over(shot(engine="BLENDER_WORKBENCH"), (0.10, 0.11, 0.13)))
    finally:
        for c in made:
            d = c.data
            bpy.data.objects.remove(c, do_unlink=True)
            bpy.data.meshes.remove(d)
        for o, c in zip(objs, old):
            o.color = c
        for o in hidden:
            o.hide_render = False
        for m in off:
            m.show_render = True
    return save(np.concatenate(out, 1), path)


def _frame(c, clip):
    from .core import activate
    ao = c.armature
    if not ao:
        return
    ao.animation_data.action = bpy.data.actions[clip["name"]]
    if hasattr(ao.animation_data, "action_slot") and ao.animation_data.action_suitable_slots:
        ao.animation_data.action_slot = ao.animation_data.action_suitable_slots[0]


def rest(c):
    from .anim import apply_pose
    if c.armature and c.armature.animation_data:
        c.armature.animation_data.action = None
        c.reset() if hasattr(c, "reset") else apply_pose(c, {})
        bpy.context.view_layer.update()


def clip_bounds(c, clips):
    """Encuadre común a todas las animaciones, para que el personaje no salte de tamaño."""
    lo, hi = V((1e9,) * 3), V((-1e9,) * 3)
    sc = bpy.context.scene
    for k in clips:
        _frame(c, k)
        for i in range(5):
            sc.frame_set(round(k["frames"] * i / 4))
            dg = bpy.context.evaluated_depsgraph_get()
            for o in c.objects:
                e = o.evaluated_get(dg)
                me = e.to_mesh()
                a = np.empty(len(me.vertices) * 3, np.float32)
                me.vertices.foreach_get("co", a)
                e.to_mesh_clear()
                if not len(a):
                    continue
                a = a.reshape(-1, 3) @ np.array(e.matrix_world.to_3x3(), np.float32).T + np.array(e.matrix_world.translation, np.float32)
                lo, hi = V(map(min, lo, a.min(0))), V(map(max, hi, a.max(0)))
    return lo, hi


def poses(c, path, cell=300, angle=55):
    """Hoja de revisión: 6 instantes de cada animación."""
    sc, rows = bpy.context.scene, []
    for k in c.clips:
        box = clip_bounds(c, [k])
        _frame(c, k)
        row = []
        for i in range(6):
            sc.frame_set(round(k["frames"] * i / (6 if k["loop"] else 5)))
            camera(angle, 0, (cell, cell), box)
            row.append(over(shot(samples=8), BG))
        rows.append(np.concatenate(row, 1))
    rest(c)
    return save(np.concatenate(rows, 0), path)


class Static:
    """Modelo sin animaciones, para sacarle sprites fijos."""
    armature = None
    clips = [{"name": "default", "frames": 1, "seconds": 1.0, "loop": False}]

    @property
    def objects(self):
        return meshes()


def sheet(c, out, clips=None, size=128, frames=8, directions=("side",), pixel=False, outline_scale=1.6):
    """Spritesheet con fondo transparente. Una fila por animación y dirección, y su JSON."""
    names = [k["name"] for k in c.clips]
    pick = [k for k in c.clips if not clips or k["name"] in clips]
    if not pick:
        raise ModelError(f"No hay animaciones para la hoja. Disponibles: {', '.join(names) or 'ninguna: usa animate()'}")
    bad = [d for d in directions if d not in VIEWS]
    if bad:
        raise ModelError(f"Direcciones desconocidas {bad}. Existen: {', '.join(VIEWS)}")
    if outline_scale != 1:
        for o in c.objects:
            m = o.modifiers.get("l3_outline")
            if m:
                m.thickness *= outline_scale
    box, sc = clip_bounds(c, pick), bpy.context.scene
    r = max(abs(v) for v in (box[0].x, box[1].x, box[0].y, box[1].y))
    box = (V((-r, -r, box[0].z)), V((r, r, box[1].z)))  # el pivote queda centrado en todas las direcciones
    rows, meta = [], []
    for d in directions:
        for k in pick:
            _frame(c, k)
            n = max(1, min(frames, k["frames"]))
            row = []
            for i in range(n):
                sc.frame_set(round(k["frames"] * i / (n if k["loop"] else max(1, n - 1))))
                camera(VIEWS[d], 0, (size, size), box, 1.04)
                a = shot(samples=1 if pixel else 16)
                if pixel:
                    a[..., 3] = (a[..., 3] > 0.5).astype(np.float32)
                row.append(a)
            row += [np.zeros((size, size, 4), np.float32)] * (frames - n)
            rows.append(np.concatenate(row, 1))
            meta.append({"name": k["name"] + ("" if len(directions) == 1 else "_" + d), "row": len(meta), "frames": n, "fps": round(n / k["seconds"], 2), "loop": k["loop"]})
    rest(c)
    a = np.concatenate(rows, 0)
    a[..., :3] *= a[..., 3:] > 0
    save(a, os.path.join(out, "sheet.png"))
    info = {"size": size, "columns": frames, "pixel": pixel, "foot": round((size / 2 + (box[0].z + box[1].z) / 2 / sc.camera.data.ortho_scale * size), 2), "animations": meta}
    with open(os.path.join(out, "sheet.json"), "w") as f:
        json.dump(info, f, indent=1)
    return info


def silhouette(a):
    """Máscara del sujeto: por transparencia, o por diferencia con el color de las esquinas."""
    if a[..., 3].min() < 0.5:
        return a[..., 3] > 0.5
    k = np.stack([a[0, 0, :3], a[0, -1, :3], a[-1, 0, :3], a[-1, -1, :3]])
    return np.abs(a[..., None, :3] - k).max(-1).min(-1) > 0.10


def _fit(mask, img, size=(640, 640)):
    ys, xs = np.nonzero(mask)
    if len(ys) < 50:
        return None
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    k = (size[1] - 20) / (y1 - y0)
    cx = (x0 + x1) / 2
    yy = ((np.arange(size[1]) - 10) / k + y0).astype(int)
    xx = ((np.arange(size[0]) - size[0] / 2) / k + cx).astype(int)
    ok = (yy[:, None] >= y0) & (yy[:, None] < y1) & (xx[None] >= 0) & (xx[None] < mask.shape[1])
    Y, X = np.clip(yy, 0, mask.shape[0] - 1), np.clip(xx, 0, mask.shape[1] - 1)
    return mask[Y][:, X] & ok, np.where(ok[..., None], img[Y][:, X], 1.0)


ZONES = (("cabeza", 0, .16), ("hombros", .16, .28), ("torso", .28, .45), ("cadera", .45, .56), ("piernas", .56, .88), ("pies", .88, 1))


def _tone(img, mask, t0, t1):
    n = mask.shape[0]
    px = img[int(t0 * n):int(t1 * n)][mask[int(t0 * n):int(t1 * n)]]
    return np.median(px[:, :3], 0) if len(px) > 50 else None


def _facing(mask):
    """Hacia dónde mira la figura: los pies sobresalen de los tobillos hacia delante."""
    n, x = mask.shape[0], np.arange(mask.shape[1])
    at = lambda t0, t1: float((mask[int(t0 * n):int(t1 * n)].sum(0) * x).sum() / max(1, mask[int(t0 * n):int(t1 * n)].sum()))
    return (at(0.955, 0.985) - at(0.89, 0.92)) / n


def compare(refs, path, character=None):
    """En personajes baja los brazos, que es como posan las ilustraciones. Compara silueta y color con cada vista: referencia | modelo | diferencia.

    refs: [(vista, archivo o imagen RGBA)]. En perfil y tres cuartos admite que el dibujo mire al otro lado."""
    rows, res = [], []
    if character and character.armature:
        from .anim import apply_pose, arms
        apply_pose(character, arms(32, 0, 8))
        bpy.context.view_layer.update()
    for name, f in refs:
        r = load(f) if isinstance(f, (str, os.PathLike)) else f
        a = _fit(silhouette(r), over(r, BG))
        camera(VIEWS[name], 0, (1000, 1000))
        m = shot()
        b = _fit(m[..., 3] > 0.5, over(m, BG))
        if a is None or b is None:
            res.append({"view": name, "error": "No se distingue el sujeto del fondo: usa un PNG transparente o con fondo liso"})
            continue
        iou = lambda x: float((x & b[0]).sum() / max(1, (x | b[0]).sum()))
        if name not in ("front", "back"):
            g = _fit(silhouette(r[:, ::-1]), over(r[:, ::-1], BG))
            fa, fb = _facing(a[0]), _facing(b[0])
            a = g if (fa * fb < 0 if min(abs(fa), abs(fb)) > 0.012 else iou(g[0]) > iou(a[0])) else a
        A, B = a[0], b[0]
        d = np.ones((*A.shape, 4), np.float32) * 0.95
        d[A & B] = (0.55, 0.58, 0.62, 1)
        d[A & ~B] = (0.90, 0.20, 0.25, 1)  # rojo: falta en el modelo
        d[B & ~A] = (0.20, 0.45, 0.95, 1)  # azul: sobra
        rows.append(np.concatenate([a[1], b[1], d], 1))
        zones, colors, n = [], [], A.shape[0]
        for label, t0, t1 in ZONES:
            wa, wb = (x[int(t0 * n):int(t1 * n)].sum(1).mean() for x in (A, B))
            if wa > 3 and abs(wb / wa - 1) > 0.12:
                zones.append(f"{label}: {'ancha' if wb > wa else 'estrecha'} un {abs(round((wb / wa - 1) * 100))}%")
            ca, cb = _tone(a[1], A, t0, t1), _tone(b[1], B, t0, t1)
            if ca is not None and cb is not None and np.abs(ca - cb).max() > 0.12:
                hx = lambda c: "#" + "".join(f"{round(float(v) * 255):02x}" for v in c)
                colors.append(f"{label}: {hx(cb)} y en la referencia {hx(ca)}")
        res.append({"view": name, "match": round(iou(A), 3), "zones": zones, "colors": colors})
    rest(character) if character else None
    if rows:
        save(np.concatenate(rows, 0).astype(np.float32), path)
    return res
