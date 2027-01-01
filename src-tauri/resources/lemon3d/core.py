"""Parámetros, vectores y utilidades de escena."""
import bpy
from mathutils import Vector as V


# Carpeta del modelo y del proyecto en curso (las fija cli.py).
FOLDER = PROJECT = None


class ModelError(Exception):
    """Error de uso de lemon3d: el mensaje dice qué está mal y cómo arreglarlo."""


def num(value, lo, hi, label="", step=None):
    return {"type": "num", "value": float(value), "min": float(lo), "max": float(hi), "label": label, "step": step or (hi - lo) / 100}


def integer(value, lo, hi, label=""):
    return {"type": "int", "value": int(value), "min": int(lo), "max": int(hi), "label": label, "step": 1}


def color(value, label=""):
    return {"type": "color", "value": value, "label": label}


def toggle(value, label=""):
    return {"type": "bool", "value": bool(value), "label": label}


def choice(value, options, label=""):
    return {"type": "choice", "value": value, "options": list(options), "label": label}


class Params:
    """Valores de PARAMS con los cambios del usuario aplicados: p.altura, p.pelo…"""

    def __init__(self, spec, overrides=None):
        self._spec = {}
        for k, d in (spec or {}).items():
            if not (isinstance(d, dict) and "type" in d):
                raise ModelError(f"PARAMS['{k}'] debe usar num(), integer(), color(), toggle() o choice()")
            d = dict(d, label=d.get("label") or k)
            v = (overrides or {}).get(k, d["value"])
            try:
                if d["type"] == "num":
                    v = min(d["max"], max(d["min"], float(v)))
                elif d["type"] == "int":
                    v = min(d["max"], max(d["min"], int(v)))
                elif d["type"] == "bool":
                    v = bool(v)
                elif d["type"] == "choice" and v not in d["options"]:
                    v = d["value"]
                elif d["type"] == "color":
                    hex_rgb(v)
            except (TypeError, ValueError, ModelError):
                v = d["value"]
            self._spec[k] = d
            setattr(self, k, v)

    def describe(self):
        return [dict(d, name=k, default=d["value"], value=getattr(self, k)) for k, d in self._spec.items()]


def lerp(a, b, t):
    return a + (b - a) * t


def mix(a, b, t):
    """Mezcla dos colores '#rrggbb'."""
    x, y = hex_rgb(a), hex_rgb(b)
    return "#" + "".join(f"{round(lerp(i, j, t) * 255):02x}" for i, j in zip(x, y))


def hex_rgb(h):
    s = str(h).lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        raise ModelError(f"Color no válido: {h!r}. Usa '#rrggbb'")
    return tuple(int(s[i:i + 2], 16) / 255 for i in (0, 2, 4))


def linear(h):
    """'#rrggbb' (sRGB) → RGBA lineal, que es lo que usan los materiales de Blender."""
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in hex_rgb(h)) + (1.0,)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.unit_settings.system = "METRIC"
    sc.view_settings.view_transform = "Standard"  # colores tal cual, sin el tono de cine de AgX


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def make_mesh(name, verts, faces, material=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(int(i) for i in f) for f in faces])
    me.validate()
    me.update()
    if smooth:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    if material:
        me.materials.append(material)
    return link(bpy.data.objects.new(name, me))


def activate(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def apply_mod(obj, mod):
    activate(obj)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return obj


def meshes():
    return [o for o in bpy.context.scene.objects if o.type == "MESH" and not o.get("l3_helper")]


def triangles(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def bounds(objs):
    """(mínimo, máximo) en el mundo con los modificadores aplicados."""
    dg = bpy.context.evaluated_depsgraph_get()
    lo, hi = V((1e9,) * 3), V((-1e9,) * 3)
    for o in objs:
        e = o.evaluated_get(dg)
        for c in e.bound_box:
            w = e.matrix_world @ V(c)
            lo, hi = V(map(min, lo, w)), V(map(max, hi, w))
    return lo, hi
