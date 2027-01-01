"""Cabeza de serie: se levanta por secciones (perfil, mandíbula, pómulos, cráneo) con malla de cuadriláteros."""
import math
import numpy as np
from .core import make_mesh

# altura desde la barbilla, perfil de la cara, medio ancho y nuca; todo en cabezas
_TABLE = np.array([
    (0.022, -0.225, 0.018, -0.190), (0.034, -0.268, 0.060, -0.150), (0.058, -0.290, 0.096, -0.080), (0.095, -0.302, 0.136, 0.020), (0.145, -0.306, 0.178, 0.110),
    (0.200, -0.312, 0.214, 0.210), (0.280, -0.320, 0.252, 0.315), (0.360, -0.324, 0.286, 0.380), (0.440, -0.326, 0.308, 0.420),
    (0.540, -0.338, 0.332, 0.450), (0.660, -0.344, 0.350, 0.455), (0.780, -0.316, 0.336, 0.425), (0.880, -0.245, 0.278, 0.345),
    (0.950, -0.150, 0.190, 0.240), (0.985, -0.070, 0.105, 0.155), (1.000, 0.030, 0.012, 0.055)])


def _curve(t, y, x):
    """Interpolación suave (Hermite monótona) de los puntos de la tabla."""
    h, d = np.diff(t), np.diff(y) / np.diff(t)
    m = np.concatenate([[d[0]], np.where(d[:-1] * d[1:] > 0, 2 * d[:-1] * d[1:] / np.where(d[:-1] + d[1:] == 0, 1, d[:-1] + d[1:]), 0), [d[-1]]])
    i = np.clip(np.searchsorted(t, x) - 1, 0, len(h) - 1)
    s = (x - t[i]) / h[i]
    return y[i] * (1 + 2 * s) * (1 - s) ** 2 + y[i + 1] * s * s * (3 - 2 * s) + h[i] * (m[i] * s * (1 - s) ** 2 + m[i + 1] * s * s * (s - 1))


def _relief(x, z, male):
    """Cuánto sobresale la cara en cada punto (en cabezas): nariz, labios, mentón, cuencas y pómulos."""
    g = lambda cx, cz, sx, sz: np.exp(-((np.abs(x) - cx) / sx) ** 2 - ((z - cz) / sz) ** 2)
    tip = 0.285
    rise = np.where(z > tip, np.clip((0.450 - z) / (0.450 - tip), 0, 1) ** 1.5, np.clip((z - 0.248) / (tip - 0.248), 0, 1) ** 0.8)
    wide = 0.012 + 0.012 * rise
    out = (0.050 + 0.012 * male) * rise * np.exp(-(x / wide) ** 2)
    out += 0.008 * g(0.020, 0.268, 0.012, 0.012)  # aletas
    out += 0.009 * g(0, 0.166, 0.040, 0.010) + 0.011 * g(0, 0.134, 0.034, 0.012) - 0.006 * g(0, 0.150, 0.050, 0.006) - 0.006 * g(0, 0.108, 0.045, 0.014)
    out += (0.008 + 0.008 * male) * g(0, 0.062, 0.045 + 0.02 * male, 0.028)
    out -= 0.016 * g(0.148, 0.385, 0.070, 0.050)
    out += 0.007 * g(0.185, 0.265, 0.060, 0.050) + 0.010 * male * g(0.12, 0.475, 0.08, 0.022)
    return out


def head_mesh(H, base, jaw, sex, material, cols=72, rows=58):
    """Cabeza de altura H con la barbilla en z=base. jaw<1: mandíbula más fina."""
    male = float(sex != "f")
    u = np.linspace(0, 1, rows)
    z = 0.022 + 0.978 * (u - 0.10 * np.sin(2 * math.pi * u) / math.pi)  # más filas en boca, nariz y ojos
    z[-1] = 1.0
    front, width, back = (_curve(_TABLE[:, 0], _TABLE[:, i], z) for i in (1, 2, 3))
    low = np.clip((0.34 - z) / 0.34, 0, 1)
    width = width * (1 + (jaw - 1 + 0.16 * male) * low ** 0.7)
    s = np.arange(cols) / cols
    ang = 2 * math.pi * s - 0.42 * np.sin(2 * math.pi * s)  # más columnas delante
    X, Y = np.zeros((rows, cols)), np.zeros((rows, cols))
    for i in range(rows):
        mid = front[i] + (back[i] - front[i]) * 0.56
        n = 2.0 + 0.45 * math.exp(-((z[i] - 0.42) / 0.20) ** 2)
        c, q = np.cos(ang), np.sin(ang)
        X[i] = width[i] * np.sign(q) * np.abs(q) ** (2 / n)
        Y[i] = mid - np.where(c > 0, mid - front[i], back[i] - mid) * np.sign(c) * np.abs(c) ** (2 / n)
        Y[i] -= np.where(c > 0, _relief(X[i], z[i], male) * np.clip(c * 3, 0, 1), 0)
    vs = [(X[i, j] * H, Y[i, j] * H, base + z[i] * H) for i in range(rows) for j in range(cols)]
    fs = [(i * cols + j, i * cols + (j + 1) % cols, (i + 1) * cols + (j + 1) % cols, (i + 1) * cols + j) for i in range(rows - 1) for j in range(cols)]
    fs += [tuple(range(cols))[::-1], tuple((rows - 1) * cols + j for j in range(cols))]
    for m in (1, -1):
        _ear(vs, fs, H, base, m)
    return make_mesh("Cabeza", vs, fs, material)


def _ear(vs, fs, H, base, m, rings=7, n=18):
    """Oreja con borde y concha, girada hacia atrás."""
    start = len(vs)
    prof = [(0.55, -0.030), (0.92, -0.012), (1.0, 0.010), (0.90, 0.024), (0.72, 0.014), (0.40, 0.002), (0.12, 0.0)]  # radio, relieve
    for r, h in prof[:rings]:
        for j in range(n):
            a = 2 * math.pi * j / n
            up, bk = math.sin(a) * r, math.cos(a) * r
            zz = 0.385 + 0.088 * up
            yy = 0.075 + 0.050 * bk * (1 + 0.28 * up) + 0.020 * up
            xx = 0.292 + 0.10 * (zz - 0.36) + h + 0.028 * bk
            vs.append((m * xx * H, yy * H, base + zz * H))
    for i in range(rings - 1):
        for j in range(n):
            q = (start + i * n + j, start + i * n + (j + 1) % n, start + (i + 1) * n + (j + 1) % n, start + (i + 1) * n + j)
            fs.append(q if m > 0 else q[::-1])
    cap, end = tuple(start + (rings - 1) * n + j for j in range(n)), tuple(start + j for j in range(n))
    fs += [cap if m > 0 else cap[::-1], end[::-1] if m > 0 else end]
