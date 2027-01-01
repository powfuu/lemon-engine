"""lemon3d — modelado 3D por código para Lemon Studio, sobre Blender.

Unidades en metros, Z arriba, el frente mira a -Y y la izquierda del personaje es +X.
Lee GUIDE.md (`lemon-3d docs`) para la referencia completa.
"""
from .core import num, integer, color, toggle, choice, clear_scene, mix, lerp, V
from .mat import toon, glow, outline, image_material
from .shapes import (box, cylinder, cone, sphere, torus, lathe, extrude, tube, plate, boolean, bevel, smooth,
                     move, rotate, scale, join, mirror, copy, array, scatter, displace, rock, tree, stairs, column, arch, from_mesh)
from .clay import Clay
from .character import Character
from .base import base, figures, project, reference

__all__ = [n for n in dir() if not n.startswith("_")]
