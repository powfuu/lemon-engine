"""Pruebas de lemon3d con Blender real: blender --background --factory-startup --python run.py"""
import json
import os
import struct
import sys
import tempfile
import traceback

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)
sys.dont_write_bytecode = True
import bpy  # noqa: E402
from lemon3d import *  # noqa: E402,F403
from lemon3d import anim, check, core, export, render  # noqa: E402
from lemon3d.character import BONE_NAMES  # noqa: E402

TESTS = []


def test(f):
    TESTS.append(f)
    return f


def raises(fn, text):
    try:
        fn()
    except core.ModelError as e:
        assert text in str(e), f"mensaje inesperado: {e}"
        return
    raise AssertionError(f"debía fallar con «{text}»")


def codes(kind="prop", c=None):
    return {i["code"] for i in check.run(kind, c)[0]}


def glb(path):
    with open(path, "rb") as f:
        magic, ver, _ = struct.unpack("<4sII", f.read(12))
        assert magic == b"glTF" and ver == 2
        n, _ = struct.unpack("<I4s", f.read(8))
        return json.loads(f.read(n))


# lemon-3d-studio-AC-3
@test
def character_has_height_skeleton_weights_clips_and_exports():
    for h, heads, sex in ((1.63, 6.6, "f"), (1.90, 7.4, "m")):
        core.clear_scene()
        c = Character("T", height=h, heads=heads, sex=sex)
        c.body().face().hair("short").top().pants().boots()
        c.animate("idle", "walk").finish()
        lo, hi = core.bounds([c.head_obj, c.skin_obj])
        assert abs(hi.z / h - 1) < 0.01, f"altura {hi.z} de {h}"
        assert [b.name for b in c.armature.data.bones] and {b.name for b in c.armature.data.bones} == set(BONE_NAMES)
        issues, stats = check.run("character", c)
        assert not [i for i in issues if i["level"] != "info"], issues
        for o in c.objects:
            assert all(0 < len(v.groups) <= 4 and abs(sum(g.weight for g in v.groups) - 1) < 1e-3 for v in o.data.vertices), o.name
    d = tempfile.mkdtemp()
    g = glb(export.glb(os.path.join(d, "a.glb"), c))
    assert sorted(a["name"] for a in g["animations"]) == ["idle", "walk"], g["animations"]
    assert len(g["skins"][0]["joints"]) == len(BONE_NAMES)
    assert any("targets" in p for m in g["meshes"] for p in m["primitives"]), "el parpadeo se exporta"


# lemon-3d-studio-AC-3
@test
def feet_stay_on_the_ground_while_walking():
    core.clear_scene()
    c = Character("T")
    c.body().rig()
    for t in (0.0, 0.25, 0.5, 0.75):
        anim.apply_pose(c, anim.walk(c, t))
        bpy.context.view_layer.update()
        z = min(core.bounds([c.skin_obj])[0].z, 9)
        assert -0.06 < z < 0.05, f"t={t}: el punto más bajo está a {z:.3f} m"


# lemon-3d-studio-AC-4
@test
def validation_catches_broken_models():
    core.clear_scene()
    assert "vacio" in codes()
    box((1, 1, 1), (0, 0, 3))
    assert "suelo" in codes()
    core.clear_scene()
    box((1, 1, 1), (4, 0, .5))
    assert "pivote" in codes()
    core.clear_scene()
    sphere(.5, (0, 0, .5), detail=6)
    assert "poligonos" in codes()
    core.clear_scene()
    c = Character("T")
    c.body().face().rig()
    for v in list(c.skin_obj.data.vertices)[:50]:
        for g in list(v.groups):
            c.skin_obj.vertex_groups[g.group].remove([v.index])
    assert "sin_pesos" in codes("character", c)


# lemon-3d-studio-AC-4
@test
def validation_catches_cloth_that_follows_the_wrong_leg():
    core.clear_scene()
    c = Character("T")
    c.body().face().pants().rig()
    assert "deformacion" not in codes("character", c)
    o = next(x for x in c.objects if x.name == "Pantalones")
    a, b = o.vertex_groups["LeftLowerLeg"], o.vertex_groups["RightLowerLeg"]
    for v in list(o.data.vertices)[::9]:
        (b if v.co.x > 0 else a).add([v.index], 1.0, "REPLACE")
    assert "deformacion" in codes("character", c)


@test
def every_style_builds():
    for i, style in enumerate(("bob", "long", "short", "spiky", "ponytail", "twintails", "bun")):
        core.clear_scene()
        c = Character("T", heads=(2.6, 6.6)[i % 2])
        c.body().face(expression=("neutral", "happy", "sad", "angry", "serious")[i % 5]).hair(style, bangs=("straight", "side", "spiky", "center", "none")[i % 5])
        c.skirt().top(neck=i / 6).gloves()
        c.cape()
        c.belt()
        c.rig()
        bad = [x for x in check.run("character", c)[0] if x["level"] == "error"]
        assert not bad, (style, bad)


@test
def shapes_and_environment_are_solid():
    core.clear_scene()
    for o in (lathe([(0, 0), (.3, 0), (.2, .5), (0, .5)]), extrude([(0, 0), (1, 0), (.5, 1)], .1, bevel=.01), tube([(0, 0, 0), (0, 0, 1), (1, 0, 1)], .1),
              rock(1), tree(3), tree(3, dead=True), stairs(5), column(), arch(), arch(pointed=True), torus(), Clay(.02).ball((0, 0, 0), .2).mesh()):
        assert o.data.polygons and o.data.materials or o.name.startswith("clay"), o.name
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(o.data)
        if o.name.split(".")[0] in ("lathe", "extrude", "tube", "torus", "clay", "arch", "column"):
            assert not [e for e in bm.edges if len(e.link_faces) != 2], f"{o.name} no es cerrado"
            assert bm.calc_volume(signed=True) > 0, f"{o.name} tiene las caras del revés"
        bm.free()
    a = boolean(box((1, 1, 1)), box((.5, .5, 2)), "cut")
    assert len(a.data.polygons) > 6
    assert len(scatter(rock(.3), 6, (4, 4), avoid=.5)) == 6


@test
def mistakes_explain_themselves():
    core.clear_scene()
    raises(lambda: Character("T", height=163), "1.63")
    raises(lambda: Character("T", cadera=1), "hips")
    raises(lambda: Character("T").face(), "body()")
    raises(lambda: Character("T").body().attach(box(), "Mano"), "RightHand")
    raises(lambda: Clay().mesh(), "ball()")
    raises(lambda: toon("rojo"), "#rrggbb")


# lemon-3d-studio-AC-6
@test
def params_apply_overrides_safely():
    spec = {"alto": num(1, 0, 2), "c": color("#ffffff"), "n": integer(3, 0, 5), "t": choice("a", ["a", "b"])}
    p = core.Params(spec, {"alto": 9, "c": "malo", "n": "4", "t": "z", "extra": 1})
    assert (p.alto, p.c, p.n, p.t) == (2, "#ffffff", 4, "a")
    assert [d["name"] for d in p.describe()] == ["alto", "c", "n", "t"]


@test
def spritesheet_has_alpha_and_one_row_per_clip():
    core.clear_scene()
    c = Character("T")
    c.body().face().animate("idle", "attack").finish()
    d = tempfile.mkdtemp()
    info = render.sheet(c, d, size=48, frames=3, directions=("side", "front"), pixel=True)
    a = render.load(os.path.join(d, "sheet.png"))
    assert a.shape == (48 * 4, 48 * 3, 4), a.shape
    assert set(map(float, {0.0, 1.0})) == set(map(float, set(a[..., 3].round(3).ravel().tolist())))
    assert [x["name"] for x in info["animations"]] == ["idle_side", "attack_side", "idle_front", "attack_front"]
    for r in range(4):
        assert a[r * 48:(r + 1) * 48, :48, 3].sum() > 60, "fotograma vacío"


@test
def compare_finds_what_differs():
    core.clear_scene()
    box((.5, .2, 1), (0, 0, .5), "#884444")
    d = tempfile.mkdtemp()
    render.camera(0, 0, (300, 500))
    f = render.save(render.over(render.shot(), (1, 1, 1)), os.path.join(d, "front.png"))
    same = render.compare([("front", f)], os.path.join(d, "c.png"))[0]
    assert same["match"] > 0.95 and not same["zones"], same
    core.clear_scene()
    box((.8, .2, 1), (0, 0, .5))
    other = render.compare([("front", f)], os.path.join(d, "c.png"))[0]
    assert other["match"] < 0.75 and other["zones"], other


def _project():
    """Proyecto con un modelo exportado (con esqueleto y textura) y un sprite."""
    d = tempfile.mkdtemp()
    core.PROJECT, core.FOLDER = d, os.path.join(d, "models3d", "m")
    os.makedirs(core.FOLDER)
    import numpy as np
    a = np.zeros((32, 64, 4), np.float32)
    a[4:28, 6:20] = (0.8, 0.1, 0.1, 1)
    a[4:28, 40:50] = (0.1, 0.2, 0.8, 1)
    render.save(a, os.path.join(d, "heroe.png"))
    return d


# lemon-3d-studio-AC-9
@test
def modifying_keeps_the_original_asset():
    core.clear_scene()
    c = Character("T")
    c.body().face().top("#6b4a4c").animate("walk", "attack").finish()
    before = {o.name: len(o.data.vertices) for o in c.objects}
    glb0 = export.glb(os.path.join(tempfile.mkdtemp(), "o.glb"), c)
    d = _project()
    import shutil
    shutil.copy(glb0, os.path.join(d, "o.glb"))
    core.clear_scene()
    b = base("res://o.glb")
    assert set(b.names) == set(before) and set(b.bones) == set(BONE_NAMES), b.names
    assert sorted((k["name"], k["loop"]) for k in b.clips) == [("attack", False), ("walk", True)], b.clips
    h = b.size.z
    b.recolor("#6b4a4c", "#2040c0").add(box((.1, .1, .1), (0, 0, h), "#ffcc00"), bone="Head").fit(h * 1.5)
    assert abs(b.size.z / (h * 1.5) - 1) < 0.02, b.size
    out = os.path.join(d, "n.glb")
    g = glb(export.glb(out, b))
    assert sorted(a["name"] for a in g["animations"]) == ["attack", "walk"]
    assert len(g["skins"][0]["joints"]) == len(BONE_NAMES) and len(g["meshes"]) == len(before) + 1
    blue = [m for m in g["materials"] if (f := m["pbrMetallicRoughness"].get("baseColorFactor")) and f[2] > 0.5 and f[0] < 0.05]
    assert blue, "el color nuevo llega al .glb"
    assert os.path.getsize(glb0) and open(glb0, "rb").read() == open(os.path.join(d, "o.glb"), "rb").read()
    raises(lambda: b.recolor("#00ff00", "#000000"), "parecido")
    raises(lambda: b.part("Nada"), "Hay:")


# lemon-3d-studio-AC-9
@test
def an_image_is_used_with_its_own_pixels():
    core.clear_scene()
    _project()
    b = base("res://heroe.png", height=1.2, region=(0, 0, 32, 32))
    assert abs(b.size.z - 1.2) < 1e-3 and abs(b.size.x - 1.2 * 14 / 24) < 1e-3, b.size
    render.camera(0, 0, (120, 120))
    a = render.shot()
    r = a[60, 60]
    assert r[0] > 0.7 and r[1] < 0.2 and r[3] > 0.99, r
    b.recolor("#cc1a1a", "#1acc1a")
    r = render.shot()[60, 60]
    assert r[1] > 0.7 and r[0] < 0.25, r
    d = tempfile.mkdtemp()
    g = glb(export.glb(os.path.join(d, "a.glb"), None))
    assert len(g["images"]) == 1
    info = render.sheet(render.Static(), d, size=32, frames=1, directions=("side", "front"))
    assert [x["name"] for x in info["animations"]] == ["default_side", "default_front"]
    raises(lambda: base("../../etc/hosts"), "No existe")


# lemon-3d-studio-AC-10
@test
def project_assets_can_be_parts_of_a_new_model():
    core.clear_scene()
    d = _project()
    cone(.05, 0, 1, (0, 0, .5), "#aabbcc")
    export.glb(os.path.join(d, "espada.glb"))
    core.clear_scene()
    c = Character("T")
    c.body().face()
    c.attach(base("res://espada.glb").object("Espada"), "RightHand").rig().finish()
    assert "sin_pesos" not in codes("character", c)
    assert c.part("Espada").vertex_groups[0].name == "RightHand"


# lemon-3d-studio-AC-12
@test
def a_design_sheet_paints_one_solid_model():
    import numpy as np
    core.clear_scene()
    d = _project()
    a = np.ones((200, 400, 4), np.float32)  # fondo blanco opaco, con un blanco interior que debe quedarse
    for x, c in ((20, (.8, .1, .1)), (150, (.1, .7, .1)), (280, (.1, .1, .8))):
        a[20:180, x:x + 80, :3] = c
    a[90:110, 50:70, :3] = 1
    render.save(a, os.path.join(d, "lamina.png"))
    f = figures("res://lamina.png")
    assert f == [(20, 20, 80, 160), (150, 20, 80, 160), (280, 20, 80, 160)], f
    o = box((1, 1, 2), (0, 0, 1), "#ffffff")
    raises(lambda: project(o, "res://lamina.png"), "Dibujos encontrados")
    project(o, "res://lamina.png", front=f[0], side=f[1], back=f[2])
    seen = []
    for angle in (0, 90, 180, -90):
        render.camera(angle, 0, (100, 200))
        s = render.shot()
        assert s[..., 3][20:180, 20:80].min() > 0.99, "cerrado desde todos los lados"
        seen.append(int(s[40, 50, :3].argmax()))
    assert seen == [0, 1, 2, 1], seen
    render.camera(0, 0, (100, 200))
    assert render.shot()[100, 50, :3].min() > 0.9, "el blanco interior del dibujo se conserva"
    g = glb(export.glb(os.path.join(d, "x.glb")))
    assert len(g["images"]) == 1


# lemon-3d-studio-AC-13
@test
def detailed_outfit_is_made_of_real_pieces_that_follow_the_body():
    core.clear_scene()
    c = Character("D", height=1.7, heads=6.7, leg_length=1.1, stance=1.8)
    c.body().face(expression="soft").hair("layered", bangs="v").top(sleeves=0.63).capelet(point=0.3)
    c.skirt(length=0.8, pleats=0).folds("Falda", 6).belt().buttons().pauldrons().bracers().shoes(straps=2)
    c.stroke("Camiseta", [(-0.05, c.at("chest").z), (0.05, c.at("chest").z)])
    raises(lambda: c.stroke("Camiseta", [(3, 0), (3, 1)]), "no toca")
    c.animate("idle").finish()
    issues, stats = check.run("character", c)
    assert not [i for i in issues if i["level"] != "info"], issues
    names = {o.name for o in c.objects}
    assert {"Hombrera_Left", "Brazalete_Right", "Esclavina", "Hebilla", "Botones", "Zapatos_tira2"} <= names, names
    for a, b in (("Hombrera_Left", "Hombrera_Right"), ("Brazalete_Left", "Brazalete_Right")):
        la, ha = core.bounds([c.part(a)])
        lb, hb = core.bounds([c.part(b)])
        assert abs(ha.x + lb.x) < 0.01 and la.x > 0 > hb.x


# lemon-3d-studio-AC-13
@test
def a_sheet_grades_the_model_whichever_way_the_profile_looks():
    import numpy as np
    core.clear_scene()
    d = _project()
    c = Character("R", height=1.7).body().face().hair().top().pants().boots()
    c.animate("idle").finish()
    anim.apply_pose(c, anim.arms(32, 0, 8))
    shots = []
    for angle in (0, 90):
        render.camera(angle, 0, (300, 500))
        shots.append(render.shot())
    shots[1] = shots[1][:, ::-1]  # el perfil dibujado hacia el otro lado
    render.save(np.concatenate(shots, 1), os.path.join(d, "lamina.png"))
    render.rest(c)
    r = render.compare(reference("res://lamina.png", front=0, side=1), os.path.join(d, "c.png"), c)
    assert all(x["match"] > 0.93 and not x["zones"] for x in r), r
    raises(lambda: reference("res://lamina.png", front=9), "tiene 2 dibujos")
    said = []
    check.quality(None, type("B", (), {"figures": [1, 2]})(), None, lambda *a: said.append(a[1]))
    check.quality(c, None, [{"view": "front", "match": 0.5, "zones": ["torso: ancha un 20%"], "colors": []}], lambda *a: said.append(a[1]))
    assert said == ["lamina_pegada", "poco_detalle", "parecido"], said


# lemon-3d-studio-AC-14
@test
def a_blend_file_is_seen_as_its_author_made_it():
    import numpy as np
    from lemon3d import cli
    core.clear_scene()
    d = _project()
    box((0.4, 0.3, 1), (0, 0, 0.5), glow("#e02020"), name="Cuerpo")
    box((3, 3, 3), (0, 0, 0), "#00ff00", name="Oculto").hide_render = True
    m = bpy.data.materials.new("Nodos")  # emisión con color por nodos: el color útil es diffuse_color
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    e, r, out = nt.nodes.new("ShaderNodeEmission"), nt.nodes.new("ShaderNodeRGB"), nt.nodes.new("ShaderNodeOutputMaterial")
    r.outputs[0].default_value = (0, 0, 1, 1)
    nt.links.new(r.outputs[0], e.inputs[0])
    nt.links.new(e.outputs[0], out.inputs[0])
    m.diffuse_color = (0, 0, 1, 1)
    box((0.2, 0.2, 0.2), (0, 0, 1.1), m, name="Tapa")
    refs = os.path.join(d, "models3d", "x", "refs")
    os.makedirs(refs, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(refs, "ref1.blend"), copy=True)
    core.clear_scene()
    core.FOLDER = os.path.dirname(refs)
    r = cli.look(None, core.FOLDER, os.path.join(d, "out"))
    assert sorted(r["base"]["parts"]) == ["Cuerpo", "Tapa"] and r["files"] == ["look.png", "look_head.png"], r
    assert abs(r["stats"]["size"][2] - 1.2) < 1e-3, r["stats"]
    core.clear_scene()
    v = dict(reference("refs/ref1.blend"))
    assert set(v) == {"front", "three", "side", "back"} and not core.meshes(), "la referencia no se queda en el modelo"
    px = v["front"][v["front"][..., 3] > 0.9][:, :3]
    assert ((px[:, 0] > 0.7) & (px[:, 1] < 0.3)).mean() > 0.6 and ((px[:, 2] > 0.9) & (px[:, 0] < 0.1)).any()
    b = base("refs/ref1.blend")
    pbr = next(n for n in b.part("Tapa").active_material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    assert tuple(pbr.inputs["Base Color"].default_value)[:3] == (0, 0, 1)
    raises(lambda: cli.look("foto.png", core.FOLDER, d), "no es un archivo 3D")


# lemon-3d-studio-AC-15
@test
def a_finished_person_becomes_the_body():
    import numpy as np
    d = _project()
    core.clear_scene()
    src = Character("Base", height=1.7, sex="f", skin="#f0c8a8")
    src.body().face()
    real = {k: v.copy() for k, v in src.J.items()}
    m = bpy.data.materials.new("Piel PBR")  # como los .glb corrientes
    m.use_nodes = True
    next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = core.linear("#f0c8a8")
    src.skin_obj.data.materials[0] = m
    for o in src.objects:  # sin nada de lemon3d: como llega de fuera, en otra altura
        o.data.transform(__import__("mathutils").Matrix.Translation((0.3, 0, 0.2)))
    refs = os.path.join(d, "models3d", "x", "refs")
    os.makedirs(refs, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(refs, "ref1.blend"), copy=True)
    core.clear_scene()
    core.FOLDER, core.PROJECT = os.path.dirname(refs), d
    c = Character("Eva", height=1.7).body_from("refs/ref1.blend", tris=16000)
    for k, tol in (("chin", 0.05), ("Leftarm", 0.08), ("Leftelbow", 0.09), ("Leftwrist", 0.09), ("Lefthip", 0.09), ("Leftknee", 0.09), ("waist", 0.10)):
        assert (c.J[k] - real[k]).length < tol, (k, c.J[k], real[k])
    c.top(sleeves=0.5, hem=0.2).skirt().boots().belt().bracers().rig()
    lo, hi = core.bounds([c.skin_obj, c.head_obj])
    assert abs(lo.z) < 0.02 and abs(hi.z - 1.7) < 0.02 and abs(lo.x + hi.x) < 0.02
    assert not [o.name for o in c.objects for v in o.data.vertices if sum(g.weight for g in v.groups) < 0.5]
    img = next(n.image for n in c.skin_obj.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE")
    px = np.array(img.pixels[:]).reshape(-1, 4)
    assert (np.abs(px[:, :3] - np.array([0xf0, 0xc8, 0xa8]) / 255).max(1) < 0.03).mean() > 0.15, "conserva su color"
    top = c.part("Camiseta")
    sleeve = [v.co for v in top.data.vertices if v.co.x > c.J["Leftarm"].x + 0.05]
    end = max((v - c.J["Leftarm"]).length for v in sleeve)
    assert 0.15 < end < 0.42, end
    raises(lambda: Character("Z").body_from("refs/ref1.blend", without="Nada"), "no hay ninguna pieza")
    raises(lambda: Character("Z").body_from("refs/ref1.blend", props={"Guiño": 1}), "controles")


# lemon-3d-studio-AC-16
@test
def meshes_are_clean_quads_with_real_folds():
    import numpy as np
    core.clear_scene()
    c = Character("Malla", height=1.65)
    c.body().face().top(sleeves=0.8).skirt(length=0.7, pleats=0, folds=12).belt().shoes(straps=1)
    for n in ("Cuerpo", "Cabeza", "Camiseta", "Falda", "Zapatos", "Cinturon"):
        f = c.part(n).data.polygons
        assert sum(len(p.vertices) == 4 for p in f) > 0.97 * len(f), n
    codes = {i["code"] for i in check.run("character", c)[0]}
    assert not codes & {"astillas", "facetada", "no_manifold", "degeneradas"}, codes
    v = np.array([p.co[:] for p in c.part("Falda").data.vertices])
    z = np.unique(v[:, 2].round(4))
    hem = v[v[:, 2] < v[:, 2].min() + 0.02]
    a = np.arctan2(hem[:, 0], -hem[:, 1])
    r = np.hypot(hem[:, 0], hem[:, 1])[np.argsort(a)]
    rough = np.abs(r - np.convolve(np.r_[r, r, r], np.ones(25) / 25, "same")[len(r):2 * len(r)]).max()
    assert rough > 0.006, rough  # el pliegue es geometría, no pintura
    head = np.array([p.co[:] for p in c.head_obj.data.vertices])
    assert abs(head[:, 0].min() + head[:, 0].max()) < 1e-4
    n = sum(len(o.data.vertices) for o in core.meshes())
    f = os.path.join(tempfile.mkdtemp(), "mesh.png")
    render.mesh(f, c)
    assert os.path.getsize(f) > 20000 and n == sum(len(o.data.vertices) for o in core.meshes())


@test
def splinters_and_facets_are_reported():
    core.clear_scene()
    vs = [(i * 0.001, 0, 0) for i in range(101)] + [(0, 0, 1)]
    o = from_mesh(vs, [(i, i + 1, 101) for i in range(100)], mat="#888888")
    assert "astillas" in codes("prop"), codes("prop")


only = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
fail = 0
for f in TESTS:
    if only and f.__name__ not in only:
        continue
    try:
        f()
        print("PASS", f.__name__, flush=True)
    except Exception:  # noqa: BLE001
        fail += 1
        print("FAIL", f.__name__, traceback.format_exc()[-900:], flush=True)
print("L3TEST", "ok" if not fail else f"{fail} fallos", flush=True)
sys.stdout.flush()
os._exit(1 if fail else 0)
