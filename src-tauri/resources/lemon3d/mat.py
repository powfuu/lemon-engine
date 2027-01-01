"""Materiales cel shading. El render usa tonos planos por luz; el .glb sale con PBR estándar del mismo color."""
import colorsys
import bpy
from .core import hex_rgb, linear, meshes

LIGHT = "L3Light"


def _light_group():
    """Dirección de la luz compartida por todos los materiales (render.py la gira con la cámara)."""
    g = bpy.data.node_groups.get(LIGHT)
    if g:
        return g
    g = bpy.data.node_groups.new(LIGHT, "ShaderNodeTree")
    g.interface.new_socket("Dir", in_out="OUTPUT", socket_type="NodeSocketVector")
    n = g.nodes.new("ShaderNodeCombineXYZ")
    n.name = "dir"
    out = g.nodes.new("NodeGroupOutput")
    g.links.new(n.outputs[0], out.inputs[0])
    set_light((-0.45, -0.75, 0.6), g)
    return g


def set_light(v, group=None):
    from mathutils import Vector
    v = Vector(v).normalized()
    n = (group or _light_group()).nodes["dir"]
    for i in range(3):
        n.inputs[i].default_value = v[i]


def shade_of(c, amount=0.62):
    """Color de sombra anime: más oscuro, algo más saturado y desplazado hacia el azul."""
    h, s, v = colorsys.rgb_to_hsv(*hex_rgb(c))
    if s > 0.08:
        d = ((0.66 - h + 0.5) % 1) - 0.5
        h = (h + max(-0.04, min(0.04, d))) % 1
    r = colorsys.hsv_to_rgb(h, min(1, s * 1.15 + 0.05), v * amount)
    return "#" + "".join(f"{round(x * 255):02x}" for x in r)


def toon(color, shade=None, cut=0.05, highlight=None, name=None, roughness=0.9, metallic=0.0):
    """Cel shading de 2 tonos (3 con highlight). shade: color de sombra; cut: dónde corta la luz (-1..1)."""
    shade = shade or shade_of(color)
    key = name or f"toon_{color.lstrip('#')}_{shade.lstrip('#')}_{cut}_{(highlight or '').lstrip('#')}"
    m = bpy.data.materials.get(key)
    if m:
        return m
    m = bpy.data.materials.new(key)
    m.diffuse_color = linear(color)
    m["l3_color"], m["l3_shade"], m["l3_kind"] = color, shade, "toon"
    nt = m.node_tree
    nt.nodes.clear()
    N = nt.nodes.new
    geo, grp, dot, ramp, emit, out = N("ShaderNodeNewGeometry"), N("ShaderNodeGroup"), N("ShaderNodeVectorMath"), N("ShaderNodeValToRGB"), N("ShaderNodeEmission"), N("ShaderNodeOutputMaterial")
    grp.node_tree = _light_group()
    dot.operation = "DOT_PRODUCT"
    nt.links.new(geo.outputs["Normal"], dot.inputs[0])
    nt.links.new(grp.outputs[0], dot.inputs[1])
    half = N("ShaderNodeMath")
    half.operation = "MULTIPLY_ADD"
    half.inputs[1].default_value = half.inputs[2].default_value = 0.5
    nt.links.new(dot.outputs["Value"], half.inputs[0])
    nt.links.new(half.outputs[0], ramp.inputs[0])
    cr = ramp.color_ramp
    cr.interpolation = "CONSTANT"
    cr.elements[0].color = linear(shade)
    cr.elements[1].position, cr.elements[1].color = 0.5 + cut / 2, linear(color)
    if highlight:
        e = cr.elements.new(0.965)
        e.color = linear(highlight)
    nt.links.new(ramp.outputs[0], emit.inputs[0])
    nt.links.new(emit.outputs[0], out.inputs[0])
    _pbr(nt, linear(color), roughness, metallic)
    return m


def _pbr(nt, rgba, roughness=0.9, metallic=0.0, emission=0.0):
    p = nt.nodes.new("ShaderNodeBsdfPrincipled")
    p.name = "pbr"
    p.inputs["Base Color"].default_value = rgba
    p.inputs["Roughness"].default_value = roughness
    p.inputs["Metallic"].default_value = metallic
    p.inputs["Specular IOR Level"].default_value = 0.0 if metallic == 0 else 0.5
    if emission:
        p.inputs["Emission Color"].default_value = rgba
        p.inputs["Emission Strength"].default_value = emission
    return p


def glow(color, strength=1.0, name=None):
    """Color plano sin sombra: ojos, magia, luces, detalles de la cara."""
    key = name or f"glow_{color.lstrip('#')}_{strength}"
    m = bpy.data.materials.get(key)
    if m:
        return m
    m = bpy.data.materials.new(key)
    m.diffuse_color = linear(color)
    m["l3_color"], m["l3_kind"] = color, "flat"
    nt = m.node_tree
    nt.nodes.clear()
    e, out = nt.nodes.new("ShaderNodeEmission"), nt.nodes.new("ShaderNodeOutputMaterial")
    e.inputs[0].default_value = linear(color)
    e.inputs[1].default_value = max(1.0, strength)
    nt.links.new(e.outputs[0], out.inputs[0])
    _pbr(nt, linear(color), 1.0, 0.0, emission=max(1.0, strength))
    return m


def image_material(path, name=None):
    """Textura plana (con transparencia) desde un PNG del proyecto."""
    m = bpy.data.materials.new(name or "img")
    m["l3_color"], m["l3_kind"] = "#ffffff", "flat"
    nt = m.node_tree
    nt.nodes.clear()
    t, e, tr, mx, out = (nt.nodes.new(f"ShaderNode{n}") for n in ("TexImage", "Emission", "BsdfTransparent", "MixShader", "OutputMaterial"))
    t.image = bpy.data.images.load(str(path), check_existing=True)
    nt.links.new(t.outputs["Color"], e.inputs[0])
    nt.links.new(t.outputs["Alpha"], mx.inputs[0])
    nt.links.new(tr.outputs[0], mx.inputs[1])
    nt.links.new(e.outputs[0], mx.inputs[2])
    nt.links.new(mx.outputs[0], out.inputs[0])
    p = _pbr(nt, (1, 1, 1, 1), 1.0)
    nt.links.new(t.outputs["Color"], p.inputs["Base Color"])
    nt.links.new(t.outputs["Alpha"], p.inputs["Alpha"])
    return m


def outline(obj, thickness=0.004, color="#14121a"):
    """Contorno de tinta: casco invertido. thickness en metros (0 lo quita)."""
    for o in obj if isinstance(obj, (list, tuple)) else [obj]:
        old = o.modifiers.get("l3_outline")
        if old:
            o.modifiers.remove(old)
        if thickness <= 0 or not o.data.materials:
            continue
        ink = glow(color, name=f"ink_{color.lstrip('#')}")
        ink["l3_kind"] = "ink"
        ink.use_backface_culling = True
        if ink.name not in o.data.materials:
            o.data.materials.append(ink)
        s = o.modifiers.new("l3_outline", "SOLIDIFY")
        s.thickness, s.offset, s.use_flip_normals, s.use_rim = thickness, 1.0, True, False
        s.material_offset = len(o.data.materials) - 1
    return obj


class export_materials:
    """Dentro del `with`, los materiales salen por su nodo PBR (lo que entiende glTF)."""

    def __enter__(self):
        self.prev = []
        for m in {s.material for o in meshes() for s in o.material_slots if s.material}:
            nt = m.node_tree
            out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
            pbr = nt.nodes.get("pbr")
            if out and pbr and out.inputs[0].links:
                self.prev.append((nt, out.inputs[0].links[0].from_socket, out.inputs[0]))
                nt.links.new(pbr.outputs[0], out.inputs[0])

    def __exit__(self, *_):
        for nt, a, b in self.prev:
            nt.links.new(a, b)
