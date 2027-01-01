"""Punto de entrada: blender --background --python cli.py -- <orden> --project P --out O [opciones].

La última línea de salida es `L3D {json}`: el resultado para Lemon Studio y para la IA.
"""
import argparse
import importlib.util
import json
import os
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.dont_write_bytecode = True


def emit(data):
    print("L3D " + json.dumps(data, ensure_ascii=False), flush=True)


def step(msg):
    print("L3P " + msg, flush=True)


def explain(e, path):
    """Error corto: qué pasó y en qué línea del modelo."""
    line = None
    for f in traceback.extract_tb(e.__traceback__):
        if os.path.abspath(f.filename) == os.path.abspath(path):
            line = f.lineno
    if isinstance(e, SyntaxError) and e.filename and os.path.abspath(e.filename) == os.path.abspath(path):
        line = e.lineno
    src = ""
    if line:
        try:
            with open(path, encoding="utf-8") as f:
                src = f.read().splitlines()[line - 1].strip()
        except (OSError, IndexError):
            pass
    msg = str(e) if type(e).__name__ == "ModelError" else f"{type(e).__name__}: {e}"
    return {"ok": False, "error": msg, "line": line, "code": src, "trace": "" if line else traceback.format_exc()[-1500:]}


def materials():
    """Colores de cada material usado, para recrearlos en Godot."""
    from .core import meshes
    used = {m.name: m for o in meshes() for m in o.data.materials if m}
    return [{"name": n, "kind": "base" if m.get("l3_kind") == "base" else "image" if any(x.type == "TEX_IMAGE" for x in m.node_tree.nodes) else m.get("l3_kind", "image"),
             "color": m.get("l3_color", "#ffffff"), "shade": m.get("l3_shade", m.get("l3_color", "#ffffff"))} for n, m in sorted(used.items())]


def load_model(path):
    from . import core
    spec = importlib.util.spec_from_file_location("lemon_model", path)
    mod = importlib.util.module_from_spec(spec)
    sys.path.insert(0, os.path.dirname(os.path.dirname(path)))  # permite reutilizar otros modelos y piezas comunes
    sys.path.insert(0, os.path.dirname(path))
    spec.loader.exec_module(mod)
    if not callable(getattr(mod, "build", None)):
        raise core.ModelError("model.py debe definir build(p)")
    return mod


def look(file, folder, out):
    """Un archivo 3D de referencia, tal cual es: vistas, primer plano y de qué piezas se compone."""
    import bpy
    from . import core, render
    from .base import base, FILES_3D
    refs = os.path.join(folder, "refs")
    if not file:
        file = next((f for f in sorted(os.listdir(refs) if os.path.isdir(refs) else []) if f.lower().endswith(FILES_3D)), None)
    if not file:
        raise core.ModelError("No hay ningún archivo 3D en refs/. Indica cuál: look <modelo> <ruta>")
    if os.path.isfile(os.path.join(refs, file)):
        file = "refs/" + file
    if not file.lower().endswith(FILES_3D):
        raise core.ModelError(f"'{file}' no es un archivo 3D ({', '.join(FILES_3D)}): si es una imagen, mírala directamente")
    step("Abriendo la referencia")
    b = base(file, original=True)
    bpy.context.view_layer.update()
    os.makedirs(out, exist_ok=True)
    lo, hi = core.bounds(b.objects)
    s = hi - lo
    step("Renderizando la referencia")
    render.views(os.path.join(out, "look.png"), character=b if s.z > max(s.x, s.y) else None)
    files = ["look.png"]
    if s.z > 1.6 * max(s.x, s.y):  # figura en pie: también la cabeza de cerca
        r = s.z * 0.10
        c = core.V(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z - r))
        shots = []
        for a in (0, 35, 90):
            render.camera(a, 0, (520, 520), (c - core.V((r, r, r)), c + core.V((r, r, r))), 1.0)
            shots.append(render.over(render.shot(), render.BG))
        import numpy as np
        render.save(np.concatenate(shots, 1), os.path.join(out, "look_head.png"))
        files.append("look_head.png")
    return {"ok": True, "look": file, "stats": {"triangles": sum(map(core.triangles, b.objects)), "size": [round(v, 4) for v in s], "heaviest": sorted(([o.name, core.triangles(o)] for o in b.objects), key=lambda x: -x[1])[:5]},
            "base": {"parts": b.names, "bones": b.bones}, "clips": b.clips, "files": files}


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    a = argparse.ArgumentParser()
    a.add_argument("cmd", choices=["build", "check", "sheet", "render", "look"])
    a.add_argument("slug")
    a.add_argument("--project", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--set", action="append", default=[])
    a.add_argument("--clips")
    a.add_argument("--size", type=int, default=128)
    a.add_argument("--frames", type=int, default=8)
    a.add_argument("--dirs", default="side")
    a.add_argument("--pixel", action="store_true")
    a.add_argument("--angle", type=float, default=30)
    a.add_argument("--tilt", type=float, default=0)
    a.add_argument("--clip")
    a.add_argument("--file")
    a.add_argument("--time", type=float, default=0.0)
    a.add_argument("--zoom", choices=["all", "head", "torso"], default="all")
    o = a.parse_args(argv)
    folder = os.path.join(o.project, "models3d", o.slug)
    path = os.path.join(folder, "model.py")
    t0 = time.time()
    try:
        import bpy
        from . import check, core, export, render
        from .base import Base
        from .character import Character
        core.clear_scene()
        core.FOLDER, core.PROJECT = folder, o.project
        if o.cmd == "look":
            return emit(dict(look(o.file, folder, o.out), slug=o.slug, seconds=round(time.time() - t0, 1)))
        if not os.path.isfile(path):
            raise core.ModelError(f"No existe models3d/{o.slug}/model.py")
        saved = {}
        pj = os.path.join(folder, "params.json")
        if os.path.isfile(pj):
            with open(pj, encoding="utf-8") as f:
                saved = json.load(f)
        for kv in o.set:
            k, _, v = kv.partition("=")
            try:
                saved[k] = json.loads(v)
            except ValueError:
                saved[k] = v
        step("Leyendo el modelo")
        mod = load_model(path)
        params = core.Params(getattr(mod, "PARAMS", {}), saved)
        step("Modelando")
        res = mod.build(params)
        ch = res if isinstance(res, Character) else None
        src = res if isinstance(res, Base) else None  # asset del proyecto modificado
        kind = "character" if ch else getattr(mod, "KIND", "character" if src and src.armature else "prop")
        if kind not in check.BUDGET:
            raise core.ModelError(f"KIND debe ser uno de: {', '.join(check.BUDGET)}")
        if ch:
            ch.finish()
            for x in core.meshes():  # nada suelto: lo que no se adjuntó sigue a la cadera
                if x not in ch.objects:
                    raise core.ModelError(f"El objeto '{x.name}' no forma parte del personaje: usa c.attach(obj, 'Hueso') o c.wear(obj) antes de rig()")
        else:
            from .mat import outline
            ink = getattr(mod, "INK", 0.004 if kind == "prop" and not src else 0.0)
            if ink:
                outline(core.meshes(), ink)
        bpy.context.view_layer.update()
        os.makedirs(o.out, exist_ok=True)
        if o.cmd == "sheet":
            ch = ch or src
            if not (ch and ch.clips):  # sin animaciones: un sprite fijo por vista
                ch, o.clips, o.frames = render.Static(), None, 1
            step("Generando sprites")
            info = render.sheet(ch, o.out, o.clips.split(",") if o.clips else None, o.size, o.frames, tuple(o.dirs.split(",")), o.pixel)
            return emit({"ok": True, "slug": o.slug, "sheet": info, "files": ["sheet.png", "sheet.json"], "seconds": round(time.time() - t0, 1)})
        if o.cmd == "render":
            box = None
            ch = ch or src
            if o.clip:
                k = next((k for k in ch.clips if k["name"] == o.clip), None) if ch else None
                if not k:
                    raise core.ModelError(f"No existe la animación '{o.clip}'")
                render._frame(ch, k)
                bpy.context.scene.frame_set(round(k["frames"] * o.time))
            if o.zoom == "head" and ch and ch.head_obj:
                z, H = ch.J["chin"].z, ch.H
                box = (core.V((-0.55 * H, -0.55 * H, z - 0.2 * H)), core.V((0.55 * H, 0.55 * H, z + 1.15 * H)))
            if o.zoom == "torso" and ch and ch.head_obj:
                r = (ch.J["crown"].z - ch.J["hips"].z) * 0.58
                m = core.V((0, 0, (ch.J["crown"].z + ch.J["hips"].z) / 2))
                box = (m - core.V((r, r, r)), m + core.V((r, r, r)))
            render.camera(o.angle, o.tilt, (768, 768), box)
            render.save(render.over(render.shot(), render.BG), os.path.join(o.out, "render.png"))
            return emit({"ok": True, "slug": o.slug, "files": ["render.png"], "seconds": round(time.time() - t0, 1)})
        step("Validando")
        issues, stats = check.run(kind, ch, bool(src))
        human, ch = ch, ch or src
        report = {"ok": not any(i["level"] == "error" for i in issues), "slug": o.slug, "kind": kind, "params": params.describe(), "stats": stats,
                  "issues": issues, "clips": ch.clips if ch else [], "materials": materials(), "files": []}
        if src:
            report["base"] = {"parts": src.names, "bones": src.bones, "figures": [str(f) for f in src.figures] if len(src.figures) > 1 else []}
        if o.cmd == "build":
            step("Exportando")
            export.glb(os.path.join(o.out, "model.glb"), ch)
            report["files"].append("model.glb")
            step("Renderizando vistas")
            render.views(os.path.join(o.out, "views.png"), character=human)
            report["files"].append("views.png")
            render.mesh(os.path.join(o.out, "mesh.png"), human)
            report["files"].append("mesh.png")
            if ch and ch.head_obj:
                render.face(ch, os.path.join(o.out, "face.png"))
                report["files"].append("face.png")
            if ch and ch.clips:
                step("Renderizando animaciones")
                render.poses(ch, os.path.join(o.out, "clips.png"))
                report["files"].append("clips.png")
            refs = [(v, os.path.join(folder, "refs", f)) for v in ("front", "side", "back", "three") for f in sorted(os.listdir(os.path.join(folder, "refs"))) if f.lower() in (v + ".png", v + ".jpg", v + ".jpeg", v + ".webp")] if os.path.isdir(os.path.join(folder, "refs")) else []
            sheet = getattr(mod, "REFERENCE", None) or []
            refs += [x for x in sheet if x[0] not in {v for v, _ in refs}]
            if refs:
                step("Comparando con la referencia")
                report["compare"] = render.compare(refs, os.path.join(o.out, "compare.png"), human)
                if any("match" in r for r in report["compare"]):
                    report["files"].append("compare.png")
            check.quality(human, src, report.get("compare"), lambda level, code, msg, fix="": issues.append({"level": level, "code": code, "message": msg, "fix": fix}))
        report["seconds"] = round(time.time() - t0, 1)
        with open(os.path.join(o.out, "report.json"), "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=1)
        emit(report)
    except Exception as e:  # noqa: BLE001 - cualquier fallo del modelo se explica, no se propaga
        r = dict(explain(e, path), slug=o.slug, seconds=round(time.time() - t0, 1))
        emit(r)


if __name__ == "__main__":
    __package__ = "lemon3d"
    import lemon3d  # noqa: F401
    main()
    sys.stdout.flush()
    os._exit(0)  # Blender tarda en cerrarse y ensucia la salida con avisos de openvdb
