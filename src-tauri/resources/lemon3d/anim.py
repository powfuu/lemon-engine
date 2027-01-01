"""Animaciones por código. Una pose es {hueso: (adelante, afuera, giro)} en grados, relativa a su padre.

adelante: + lleva la punta hacia el frente (rodilla: negativo dobla; codo: positivo dobla).
afuera:   + separa la extremidad del cuerpo (en el tronco: inclina a su izquierda).
giro:     + gira hacia afuera (en el tronco: a su izquierda).
"""
import math
import bpy
from mathutils import Euler, Quaternion
from .core import V, activate

FPS = 30
S, C, PI = math.sin, math.cos, math.pi


def _quat(bone, rot, tilt=0.0):
    """tilt: grados que los brazos en reposo están más caídos que 45° (cuerpos adoptados)."""
    n = bone.name
    side = 1 if n.startswith("Left") else -1 if n.startswith("Right") else 0
    f, o, t = (math.radians(a) for a in rot)
    if side:
        e = Euler((-f, -o * side, t * side), "XYZ")
    else:
        e = Euler((f, o, t), "XYZ")
    R, q = bone.matrix_local.to_quaternion(), e.to_quaternion()
    if tilt and side and n.endswith(("Arm", "Hand")):
        T = Quaternion((0, 1, 0), -math.radians(tilt) * side)
        q = q @ T if n.endswith("UpperArm") else T.conjugated() @ q @ T
    return R.conjugated() @ q @ R


def legs(c, side, forward, lift=0.0, pitch=0.0, drop=0.0):
    """Coloca un pie: `forward` y `lift` en metros desde su sitio; `drop` es lo que baja la cadera."""
    J = c.J
    a, k, b = J["Lefthip"], J["Leftknee"], J["Leftankle"]
    L1, L2 = (k - a).length, (b - k).length
    y, z = forward, (a.z - b.z) - lift - drop
    d = min(L1 + L2 - 1e-4, max(abs(L1 - L2) + 1e-4, math.hypot(y, z)))
    q = lambda v: math.acos(max(-1, min(1, v)))
    th = math.atan2(y, z) + q((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))
    kn = PI - q((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2))
    rest_t, rest_s = math.atan2(-(k.y - a.y), a.z - k.z), math.atan2(-(b.y - k.y), k.z - b.z)
    thigh = math.degrees(th - rest_t)
    shin = math.degrees(-kn - (rest_s - rest_t))
    return {side + "UpperLeg": (thigh, 0, 0), side + "LowerLeg": (shin, 0, 0), side + "Foot": (-(thigh + shin) + pitch, 0, 0)}


def arms(down=36, forward=0.0, bend=14, side=None):
    out = {}
    for s in (side,) if side else ("Left", "Right"):
        out[s + "UpperArm"] = (forward, -down, 0)
        out[s + "LowerArm"] = (bend, 0, 0)
    return out


def _merge(*poses):
    out = {}
    for p in poses:
        out.update(p)
    return out


def _gait(c, t, stride, lift, bob, lean, swing, bend, duty):
    L = c.J["Lefthip"].z
    p = {}
    drop = bob * L * (1.1 + C(4 * PI * t))
    for s, ph in (("Left", 0.0), ("Right", 0.5)):
        u = (t + ph) % 1
        if u < duty:
            k = u / duty
            f, h, pit = stride * L * (0.5 - k), 0.0, 16 * max(0, 1 - k * 5) - 26 * max(0, (k - 0.72) / 0.28)
        else:
            k = (u - duty) / (1 - duty)
            f, h, pit = stride * L * (-0.5 + (1 - C(PI * k)) / 2), lift * L * S(PI * k) ** 1.0, -26 * (1 - k) ** 2 + 16 * k ** 2
        if pit < 0:
            h += abs(pit) / 26 * 0.022 * L
        p.update(legs(c, s, f, h, pit, drop))
    w = C(2 * PI * t)
    p.update({"Hips": (lean * 0.3, 0, -6 * w), "Spine": (lean * 0.35, 0, 5 * w), "Chest": (lean * 0.35, 0, 7 * w), "Neck": (-lean * 0.4, 0, -3 * w), "Head": (-lean * 0.35, 0, -3 * w)})
    p.update(_merge(arms(37, -swing * w, bend + 6 * -w, "Left"), arms(37, swing * w, bend + 6 * w, "Right")))
    p["root"] = (0, 0, -drop)
    return p


def idle(c, t):
    b = S(2 * PI * t)
    d = 0.004 * c.height * (1 + b) / 2
    return _merge(arms(38 - b * 1.2, 2, 12 + b), legs(c, "Left", 0.0, drop=d), legs(c, "Right", 0.0, drop=d),
                  {"Spine": (0.6 * b, 0, 0), "Chest": (1.6 * b, 0, 0), "Neck": (-0.8 * b, 0, 0), "Head": (-1.0 * b, 0, 0), "root": (0, 0, -d)})


def walk(c, t):
    return _gait(c, t, 0.62, 0.10, 0.012, 3, 24, 16, 0.60)


def run(c, t):
    return _gait(c, t, 1.05, 0.30, 0.030, 15, 48, 82, 0.38)


def _ease(t):
    return t * t * (3 - 2 * t)


def keys(t, *frames):
    """Interpola entre poses clave [(tiempo, pose), …] con suavizado."""
    for (a, p), (b, q) in zip(frames, frames[1:]):
        if t <= b:
            u = _ease(max(0, min(1, (t - a) / max(1e-6, b - a))))
            z = lambda d, k: d.get(k, (0, 0, 0))
            return {k: tuple(x + (y - x) * u for x, y in zip(z(p, k), z(q, k))) for k in {*p, *q}}
    return dict(frames[-1][1])


def _stand(c, drop=0.0, l=0.0, r=0.0, ll=0.0, lr=0.0):
    return _merge(legs(c, "Left", l, ll, drop=drop), legs(c, "Right", r, lr, drop=drop), {"root": (0, 0, -drop)})


def jump(c, t):
    h = c.height
    air = max(0.0, min(1.0, (t - 0.22) / 0.56))
    y = 4 * air * (1 - air) * 0.32 * h
    p = keys(t, (0, _merge(_stand(c), arms())), (0.18, _merge(_stand(c, 0.13 * h), arms(34, -42, 20), {"Spine": (16, 0, 0), "Chest": (10, 0, 0), "Head": (-16, 0, 0)})),
             (0.32, _merge(_stand(c, 0.0, -0.05 * h, -0.05 * h), arms(-20, 60, 25), {"Spine": (-5, 0, 0)})),
             (0.55, _merge(_stand(c, 0.05 * h, 0.06 * h, -0.05 * h, 0.12 * h, 0.05 * h), arms(-5, 30, 35))),
             (0.80, _merge(_stand(c, 0.11 * h), arms(20, 15, 30), {"Spine": (14, 0, 0), "Head": (-10, 0, 0)})), (1, _merge(_stand(c), arms())))
    r = p["root"]
    p["root"] = (r[0], r[1], r[2] + y)
    return p


def attack(c, t):
    """Tajo descendente con la mano derecha."""
    h = c.height
    base = _merge(_stand(c, 0.02 * h, 0.05 * h, -0.06 * h), arms(34, 8, 30))
    up = _merge(_stand(c, 0.03 * h, 0.05 * h, -0.10 * h), arms(20, 30, 50, "Left"), {"RightUpperArm": (150, 6, 0), "RightLowerArm": (70, 0, 0), "Chest": (-8, 0, -26), "Spine": (-6, 0, -14), "Head": (6, 0, 28)})
    hit = _merge(_stand(c, 0.09 * h, 0.17 * h, -0.13 * h), arms(30, -30, 30, "Left"), {"RightUpperArm": (52, -34, 0), "RightLowerArm": (12, 0, 0), "Chest": (20, 0, 30), "Spine": (14, 0, 16), "Head": (-16, 0, -30)})
    follow = _merge(hit, {"RightUpperArm": (26, -44, 0), "Chest": (24, 0, 36)})
    return keys(t, (0, base), (0.34, up), (0.42, up), (0.54, hit), (0.68, follow), (1, base))


def cast(c, t):
    h, w = c.height, S(2 * PI * t * 3) * 2
    base, lift = _merge(_stand(c), arms()), _merge(_stand(c, 0.02 * h), {"LeftUpperArm": (82 + w, -14, 0), "LowerArm": (0, 0, 0), "RightUpperArm": (82 - w, -14, 0), "LeftLowerArm": (22, 0, 0), "RightLowerArm": (22, 0, 0), "Chest": (-7, 0, 0), "Head": (5, 0, 0)})
    lift.pop("LowerArm")
    return keys(t, (0, base), (0.30, lift), (0.75, lift), (1, base))


def hurt(c, t):
    h = c.height
    base = _merge(_stand(c), arms())
    return keys(t, (0, base), (0.22, _merge(_stand(c, 0.05 * h, 0.03 * h, -0.08 * h), arms(15, 25, 55), {"Spine": (-14, 0, 10), "Chest": (-12, 0, 10), "Head": (16, 8, 0)})), (1, base))


def death(c, t):
    h, Z = c.height, c.J["hips"].z
    base = _merge(_stand(c), arms())
    knees = _merge(_stand(c, 0.26 * h, 0.05 * h, -0.10 * h, 0, 0.02 * h), arms(30, 10, 25), {"Spine": (18, 0, 0), "Chest": (16, 0, 0), "Head": (26, 0, 0)})
    floor = _merge({"Hips": (-88, 0, 0), "LeftUpperLeg": (6, 8, 0), "RightUpperLeg": (22, 10, 0), "LeftLowerLeg": (-8, 0, 0), "RightLowerLeg": (-40, 0, 0), "Head": (-6, 0, 26), "root": (0, 0.10 * h, -Z + 0.45 * c.U)}, arms(5, -4, 14))
    return keys(t, (0, base), (0.34, knees), (0.74, floor), (1, floor))


def victory(c, t):
    b = abs(S(2 * PI * t))
    d = 0.03 * c.height * (1 - b)
    return _merge(_stand(c, d), {"RightUpperArm": (168, 6 + 4 * b, 0), "RightLowerArm": (12 + 14 * b, 0, 0), "LeftUpperArm": (10, -8, 0), "LeftLowerArm": (92, 0, 0), "Chest": (-6, 3, 0), "Head": (-6, -4, 0)})


PRESETS = {"idle": (idle, 2.4, True), "walk": (walk, 1.0, True), "run": (run, 0.62, True), "jump": (jump, 1.0, False), "attack": (attack, 0.8, False),
           "cast": (cast, 1.2, False), "hurt": (hurt, 0.5, False), "death": (death, 1.4, False), "victory": (victory, 1.2, True)}


def apply_pose(c, pose):
    ao = c.armature
    for b in ao.pose.bones:
        b.rotation_mode = "QUATERNION"
        b.rotation_quaternion = _quat(b.bone, pose.get(b.name, (0, 0, 0)), getattr(c, "arm_tilt", 0.0) if pose else 0.0)
        b.location = (0, 0, 0)
    root = V(pose.get("root", (0, 0, 0)))
    hips = ao.pose.bones["Hips"]
    hips.location = hips.bone.matrix_local.to_quaternion().conjugated() @ root


def bake(c, name, fn, seconds, loop):
    from .core import ModelError
    ao = c.armature
    ao.animation_data_create()
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    ao.animation_data.action = act
    n = max(2, round(seconds * FPS))
    last = {}
    for f in range(n + 1):
        t = f / n
        pose = fn(0.0 if loop and f == n else t)
        bad = [k for k in pose if k != "root" and k not in ao.pose.bones]
        if bad:
            raise ModelError(f"Animación '{name}': huesos desconocidos {bad}")
        apply_pose(c, pose)
        for b in ao.pose.bones:
            q = b.rotation_quaternion
            if b.name in last and q.dot(last[b.name]) < 0:
                b.rotation_quaternion = q = Quaternion([-x for x in q])
            last[b.name] = q.copy()
            b.keyframe_insert("rotation_quaternion", frame=f)
        ao.pose.bones["Hips"].keyframe_insert("location", frame=f)
    c.clips.append({"name": name, "frames": n, "seconds": round(n / FPS, 3), "loop": loop})
    ao.animation_data.action = None
    apply_pose(c, {})
    return act
