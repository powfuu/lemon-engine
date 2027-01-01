"""Exportación a .glb: materiales PBR, contorno como malla y una animación por clip."""
import bpy
from .core import apply_mod, meshes
from .mat import export_materials


def glb(path, character=None):
    from .render import rest
    if character:
        rest(character)
    bpy.context.scene.frame_set(0)
    for o in meshes():
        # Se aplica aquí y no con export_apply: esa opción descarta las shape keys (parpadeo).
        m = o.modifiers.get("l3_outline")
        if m:
            apply_mod(o, m)
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes() + ([character.armature] if character and character.armature else []):
        o.select_set(True)
    with export_materials():
        bpy.ops.export_scene.gltf(
            filepath=path, export_format="GLB", use_selection=True, export_apply=False, export_yup=True,
            export_animations=bool(character and character.clips), export_animation_mode="ACTIONS", export_force_sampling=True,
            export_optimize_animation_size=True, export_morph=True, export_skins=True, export_influence_nb=4)
    return path
