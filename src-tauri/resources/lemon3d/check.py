"""Validación: detecta errores y dice cómo arreglarlos, para que la IA se corrija sola."""
import math
import bmesh
import bpy
import numpy as np
from .core import V, bounds, meshes, triangles

BUDGET = {"character": 100000, "prop": 12000, "environment": 120000}


def run(kind="prop", character=None, base=False):
    issues = []
    add = lambda level, code, msg, fix="": issues.append({"level": level, "code": code, "message": msg, "fix": fix})
    objs = meshes()
    if not objs:
        add("error", "vacio", "build() no creó ninguna malla", "Crea al menos un objeto dentro de build(p)")
        return issues, {}
    tris = sum(map(triangles, objs))
    lo, hi = bounds(objs)
    size = hi - lo
    if tris > BUDGET.get(kind, 12000):
        add("warning", "poligonos", f"{tris} triángulos supera el objetivo de {BUDGET.get(kind, 12000)} para '{kind}'", "Baja tris= en las piezas más densas o sube voxel=")
    for o in objs:
        _mesh(o, add)
    if max(size) > 200 or max(size) < 0.01:
        add("warning", "escala", f"Mide {max(size):.3f} m: revisa las unidades", "Las medidas van en metros")
    if kind != "environment" and abs(lo.z) > max(0.02, size.z * 0.02) and not character:
        add("warning", "suelo", f"La base está a {lo.z:.3f} m del suelo", "Apóyalo en z=0 para colocarlo bien en Godot")
    if kind != "environment" and not character:
        c = (lo + hi) / 2
        if max(abs(c.x), abs(c.y)) > max(size.x, size.y) * 0.25:
            add("warning", "pivote", f"El centro está desplazado ({c.x:.2f}, {c.y:.2f})", "Céntralo en (0, 0) para que gire sobre sí mismo")
    if character:
        _character(character, add)
    if base:  # lo que ya traía el asset no es un fallo de quien lo modifica
        for i in issues:
            if i["level"] == "warning":
                i["level"] = "info"
    return issues, {"triangles": tris, "objects": len(objs), "heaviest": sorted(([o.name, triangles(o)] for o in objs), key=lambda x: -x[1])[:5], "size": [round(v, 4) for v in size], "materials": len({s.material.name for o in objs for s in o.material_slots if s.material})}


def _mesh(o, add):
    if not o.data.polygons:
        return add("error", "malla_vacia", f"'{o.name}' no tiene caras", "Bórralo o revisa la booleana que lo dejó vacío")
    if not o.data.materials:
        add("warning", "sin_material", f"'{o.name}' no tiene material", "Pásale mat='#color' o toon(...)")
    co = np.empty(len(o.data.vertices) * 3, np.float32)
    o.data.vertices.foreach_get("co", co)
    if not np.isfinite(co).all():
        return add("error", "coordenadas", f"'{o.name}' tiene coordenadas no válidas", "Revisa divisiones entre cero en el código")
    if o.get("l3_flat"):
        return
    bm = bmesh.new()
    bm.from_mesh(o.data)
    thin = sum(1 for f in bm.faces if f.calc_area() < 1e-12)
    bad = sum(1 for e in bm.edges if len(e.link_faces) > 2)
    open_ = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    slim = sum(1 for f in bm.faces if len(f.verts) == 3 and max(e.calc_length() for e in f.edges) ** 2 > 16 * f.calc_area())
    curved = [e.calc_face_angle(0) for e in bm.edges if len(e.link_faces) == 2]
    facets = sum(1 for a in curved if 0.40 < a < 0.95) / max(1, len(curved))
    n, smooth = len(bm.faces), sum(1 for f in bm.faces if f.smooth)
    bm.free()
    if bad > 8:
        add("warning", "no_manifold", f"'{o.name}' tiene {bad} aristas compartidas por más de 2 caras", "Evita caras internas; une piezas con Clay o boolean(op='join')")
    if thin > max(20, 0.02 * len(o.data.polygons)):
        add("warning", "degeneradas", f"'{o.name}' tiene {thin} caras sin área", "Quita puntos repetidos en perfiles y curvas")
    if slim > max(40, 0.12 * n):
        add("warning", "astillas", f"'{o.name}' tiene un {slim / n:.0%} de triángulos alargados: sombrea a manchas y se deforma mal", "Hazla con Clay().mesh(tris=…), que la rehace en cuadriláteros, o con una rejilla from_mesh ordenada")
    if n < 1500 and smooth > 0.9 * n and facets > 0.45:
        add("warning", "facetada", f"'{o.name}' es curva pero tiene tan pocas caras que se ven los planos", "Súbele sides=, detail= o tris=")
    if open_ > 0.25 * len(o.data.edges):
        add("info", "abierta", f"'{o.name}' es una superficie abierta: por detrás no se ve", "Dale grosor si se va a ver por los dos lados")


def _character(c, add):
    lo, hi = bounds([o for o in c.objects if o.name.startswith(("Cuerpo", "Cabeza"))] or c.objects)
    if c.head_obj and abs((hi.z - lo.z) / c.height - 1) > 0.02:
        add("warning", "altura", f"Mide {hi.z:.3f} m y pediste {c.height:.3f}", "Revisa set(head=…) o feet=")
    if not c.head_obj:
        add("warning", "sin_cara", "No tiene cabeza", "Llama a face()")
    J, k = c.J, c.k
    ratio = lambda a, b: a / max(1e-6, b)
    legs = J["Lefthip"].z / c.height
    if not 0.38 <= legs <= 0.60 and c.heads > 5:
        add("warning", "piernas", f"Las piernas son el {legs:.0%} de la altura (normal 45–55 %)", "Ajusta heads")
    wrist = J["Leftarm"].z - (J["Leftelbow"] - J["Leftarm"]).length - (J["Leftwrist"] - J["Leftelbow"]).length
    crotch = J["Lefthip"].z
    if c.heads > 5 and not -0.10 * c.height <= wrist - crotch <= 0.10 * c.height:
        add("warning", "brazos", "Con los brazos caídos, las muñecas no quedan a la altura de la cadera", f"Prueba arm_length={k['arm_length'] * (1 + (wrist - crotch) / c.height * 1.6):.2f}")
    sh, hp = J["Leftarm"].x, J["Lefthip"].x
    if c.sex == "m" and ratio(sh, hp) < 1.7:
        add("info", "silueta", "Hombros estrechos para una silueta masculina", "Sube shoulders")
    if c.skin_obj and c.skin_obj.name in bpy.data.objects:
        co = np.array([v.co for v in c.skin_obj.data.vertices], np.float32)
        l, r = co[co[:, 0] > 1e-3], co[co[:, 0] < -1e-3]
        if len(l) and len(r) and abs(l[:, 0].max() + r[:, 0].min()) > 0.02 * c.height:
            add("warning", "asimetria", "El cuerpo no es simétrico", "Usa mirror=True en las piezas de un solo lado")
    if not c.armature:
        return add("warning", "sin_esqueleto", "No tiene esqueleto: no se podrá animar", "Llama a rig() o animate()")
    for o in c.objects:
        loose = sum(1 for v in o.data.vertices if sum(g.weight for g in v.groups) < 0.5)
        if loose:
            add("error", "sin_pesos", f"'{o.name}' tiene {loose} vértices que no siguen a ningún hueso", "Usa attach(obj, hueso) o wear(obj) antes de rig()")
    if not c.clips:
        add("info", "sin_animaciones", "Tiene esqueleto pero ninguna animación", "Llama a animate('idle', 'walk')")
    _stretch(c, add)


def _stretch(c, add):
    """Dobla mucho las articulaciones y mide cuánto se estira la malla: deformaciones antes de verlas en el juego."""
    from .anim import apply_pose, _merge, arms, legs
    h = c.height
    tests = {"brazos arriba": _merge(arms(-40, 20, 20)), "zancada": _merge(legs(c, "Left", 0.24 * h, 0.03 * h, 0, 0.04 * h), legs(c, "Right", -0.24 * h, 0.10 * h, 0, 0.04 * h), arms(35)), "sentadilla": _merge(legs(c, "Left", 0.05 * h, 0, 0, 0.18 * h), legs(c, "Right", 0.05 * h, 0, 0, 0.18 * h), arms(35, 40, 70))}
    base = {}
    ref = lambda o: base.setdefault(o.name, _edges(o))
    for o in c.objects:
        ref(o)
    for label, pose in tests.items():
        apply_pose(c, pose)
        bpy.context.view_layer.update()
        for o in c.objects:
            if o.name in c.rigid:
                continue
            a, b = base[o.name], _edges(o)
            if a is None or b is None or len(a) != len(b):
                continue
            s = b / np.maximum(a, 1e-6)
            big = a > np.median(a) * 0.4
            f = float((s[big] > 3.0).mean()) if big.any() else 0
            if f > 0.004:
                add("warning", "deformacion", f"'{o.name}' se estira demasiado en la pose «{label}» ({f:.1%} de las aristas)", "Separa la pieza, súbele tris= o fíjala con attach()")
    apply_pose(c, {})
    bpy.context.view_layer.update()


def _edges(o):
    out = o.modifiers.get("l3_outline")
    if out:
        out.show_viewport = False
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me = e.to_mesh()
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    ix = np.empty(len(me.edges) * 2, np.int32)
    me.edges.foreach_get("vertices", ix)
    e.to_mesh_clear()
    if out:
        out.show_viewport = True
    if not len(ix):
        return None
    co, ix = co.reshape(-1, 3), ix.reshape(-1, 2)
    return np.linalg.norm(co[ix[:, 0]] - co[ix[:, 1]], axis=1)


def quality(human, src, compare, add):
    """Lo que separa un modelo terminado de un primer boceto. Avisos, para que la IA siga trabajando sin que el usuario se lo pida."""
    if src and len(src.figures) > 1:
        add("warning", "lamina_pegada", "El modelo es la lámina recortada o pegada sobre un volumen: de cerca parece un globo", "Constrúyelo con Character(...) y piezas propias (pelo, ropa, armadura) y deja la lámina solo como REFERENCE = reference(...)")
    if human and compare:
        body = ("Cuerpo", "Cabeza", "Rasgos", "Pliegue", "Trazo", "Brillo")
        n = len([o for o in human.objects if not o.name.startswith(body)])
        if n < 6:
            add("warning", "poco_detalle", f"Solo tiene {n} piezas además del cuerpo", "Haz inventario de la referencia y crea cada prenda, metal, cierre y adorno como pieza propia")
    for r in compare or []:
        if r.get("match", 1) < 0.80:
            add("warning", "parecido", f"La vista {r['view']} coincide un {r['match']:.0%} con la referencia" + (f" ({'; '.join(r['zones'])})" if r["zones"] else ""), "Mira compare.png y ajusta proporciones y volúmenes: rojo falta, azul sobra")
        for c in r.get("colors", []) if r["view"] in ("front", "back") else []:
            add("info", "color", f"Vista {r['view']}, {c}", "Revisa el color dominante de esa zona")
