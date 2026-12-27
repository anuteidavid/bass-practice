# Generates assets/bass.glb, a five-string bass. Run: blender -b --factory-startup -P assets/bass.py -- [out.glb]
# Units: decimetres. All code below thinks in glTF axes: x = along strings, y = across (G up), z = face normal.
import json
import math
import os
import struct
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

OUT = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else os.path.join(os.path.dirname(os.path.abspath(__file__)), "bass.glb")

# ---------------------------------------------------------------- dimensions
SCALE = 8.89
STRINGS = "BEADG"
R_STR = [0.0165, 0.01335, 0.0108, 0.00825, 0.0057]
Y_NUT = np.linspace(-0.19, 0.19, 5)
Y_SAD = np.linspace(-0.36, 0.36, 5)
N_FRETS = 22
FRET_H, FRET_W = 0.0125, 0.027
RADIUS = 3.0                      # fretboard radius
BOARD_T, BOARD_END = 0.06, 6.52
BODY_TOP, BODY_T = -0.12, 0.42
GUARD_T = 0.025
FINE_NORMALS = {"Body", "Pickguard", "Neck", "Pickup_Neck", "Pickup_Bridge"}
HEAD_TILT = math.radians(10)
HEAD_T = 0.15
HEAD_X0, HEAD_Z0 = -0.055, -BOARD_T

fret_x = lambda n: SCALE * (1 - 2 ** (-n / 12))
half_w = lambda x: 0.235 + 0.17 * np.asarray(x) / SCALE
sag = lambda y: np.asarray(y) ** 2 / (2 * RADIUS)


def string_points():
    """Nut and saddle centre-line points: set from the wanted clearance at the last fret."""
    xl = fret_x(N_FRETS)
    pts = []
    for i, r in enumerate(R_STR):
        yn, ys = Y_NUT[i], Y_SAD[i]
        zn = -sag(yn) + FRET_H + 0.009 + r
        yl = yn + (ys - yn) * xl / SCALE
        zl = -sag(yl) + FRET_H + 0.035 + r
        pts.append(((0.0, yn, float(zn)), (SCALE, ys, float(zn + (zl - zn) * SCALE / xl))))
    return pts


STRING = string_points()
TAIL_X, TAIL_Z = 9.345, -0.022


# ---------------------------------------------------------------- mesh kit
class Geo:
    """Vertex/face accumulator in glTF axes. uv: optional per-face list of corner uvs."""

    def __init__(self):
        self.v, self.f, self.uv = [], [], []

    def add(self, v, f, uv=None, at=None):
        v = np.asarray(v, float)
        if at is not None:
            o, X, Y, Z = (np.asarray(a, float) for a in at)
            v = o + v[:, :1] * X + v[:, 1:2] * Y + v[:, 2:3] * Z
        b = len(self.v)
        self.v.extend(map(tuple, v))
        self.f.extend([tuple(b + i for i in q) for q in f])
        if uv is not None:
            self.uv.extend(uv)
        return self


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def frame(origin, z, x=(1, 0, 0)):
    """Right-handed frame with the given z axis."""
    z = unit(z)
    x = np.asarray(x, float)
    x = unit(x - z * x.dot(z)) if abs(unit(x).dot(z)) < 0.99 else unit(np.cross((0, 1, 0), z))
    return origin, x, np.cross(z, x), z


def bspline(ctrl, closed=True, n=6000):
    """Uniform cubic B-spline: curvature continuous, so reflections flow."""
    c = np.asarray(ctrl, float)
    m = len(c) if closed else len(c) - 3
    t = np.linspace(0, m, n, endpoint=not closed)
    i = np.minimum(t.astype(int), m - 1)
    u = (t - i)[:, None]
    p = [c[(i + k) % len(c)] for k in range(4)]
    return ((1 - u) ** 3 * p[0] + (3 * u**3 - 6 * u**2 + 4) * p[1] + (-3 * u**3 + 3 * u**2 + 3 * u + 1) * p[2] + u**3 * p[3]) / 6


def resample(p, n, closed=True, bend=0.12):
    """n points, denser where the curve bends."""
    q = np.vstack([p, p[:1]]) if closed else p
    d = np.diff(q, axis=0)
    ds = np.linalg.norm(d, axis=1)
    a = np.unwrap(np.arctan2(d[:, 1], d[:, 0]))
    k = np.abs(np.gradient(a)) / np.maximum(ds, 1e-9)
    ker = np.hanning(301)
    k = np.convolve(np.r_[k[-150:], k, k[:150]] if closed else np.pad(k, 150, "edge"), ker / ker.sum(), "valid")
    s = np.r_[0, np.cumsum(ds * (1 + bend * k))]
    t = np.linspace(0, s[-1], n, endpoint=not closed)
    return np.stack([np.interp(t, s, q[:, 0]), np.interp(t, s, q[:, 1])], 1)


def outward(p, closed=True):
    """Unit normals of a counter-clockwise outline."""
    if closed:
        d = np.roll(p, -1, 0) - p
        d /= np.linalg.norm(d, axis=1)[:, None]
        t = d + np.roll(d, 1, 0)
    else:
        t = np.gradient(p, axis=0)
    t /= np.linalg.norm(t, axis=1)[:, None]
    return np.stack([t[:, 1], -t[:, 0]], 1)


def ccw(p):
    x, y = p[:, 0], p[:, 1]
    return p if (x * np.roll(y, -1) - y * np.roll(x, -1)).sum() > 0 else p[::-1]


def round_rect(lx, ly, r, seg=6, cx=0.0, cy=0.0):
    out = []
    for k, (sx, sy) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)]):
        for a in np.linspace(0, math.pi / 2, seg + 1) + k * math.pi / 2:
            out.append((cx + sx * (lx / 2 - r) + r * math.cos(a), cy + sy * (ly / 2 - r) + r * math.sin(a)))
    return np.array(out)


def fill(loop, spacing=None, extra=None):
    """Triangulate inside a loop, with interior points when the cap is not flat."""
    pts = [Vector(p) for p in loop]
    n = len(pts)
    cand = [] if extra is None else list(extra)
    if spacing:
        lo, hi = loop.min(0), loop.max(0)
        for r, y in enumerate(np.arange(lo[1], hi[1], spacing * 0.866)):
            cand += [(x, y) for x in np.arange(lo[0] + (r % 2) * spacing / 2, hi[0], spacing)]
    if cand:
        c = np.array(cand)
        a, b = loop, np.roll(loop, -1, 0)
        inside = np.zeros(len(c), bool)
        for (x1, y1), (x2, y2) in zip(a, b):
            hit = (y1 > c[:, 1]) != (y2 > c[:, 1])
            if hit.any():
                inside ^= hit & (c[:, 0] < (x2 - x1) * (c[:, 1] - y1) / ((y2 - y1) or 1e-12) + x1)
        gap = np.linalg.norm(c[:, None] - loop[None], axis=2).min(1)
        pts += [Vector(p) for p in c[inside & (gap > (spacing or 0.05) * 0.55)]]
    res = delaunay_2d_cdt(pts, [(i, (i + 1) % n) for i in range(n)], [], 1, 1e-7)
    assert len(res[0]) == len(pts), "cap triangulation added points"
    return np.array([tuple(p) for p in res[0]]), [tuple(t) for t in res[2]], res[3]


def slab(outline, profile, spacing=None, back=True):
    """Solid from an outline (points, or a function of inset) and an edge profile [(inset, z)...] going from the top face to the bottom face.
    back=False leaves out a bottom that sits on another part."""
    if not callable(outline):
        p = ccw(outline)
        nrm = outward(p)
        outline = lambda d: p - nrm * d
    n, m = len(outline(0)), len(profile)
    v = [np.c_[outline(d), np.full(n, z)] for d, z in profile]
    f = [(j * n + i, (j + 1) * n + i, (j + 1) * n + (i + 1) % n, j * n + (i + 1) % n) for j in range(m - 1) for i in range(n)]
    base = m * n
    for j, flip in ((0, False), (m - 1, True))[:2 if back else 1]:
        loop = v[j][:, :2]
        q, tris, src = fill(loop, spacing)
        idx = {}
        new = []
        for k in range(len(q)):
            if src[k] and src[k][0] < n:
                idx[k] = j * n + src[k][0]
            else:
                idx[k] = base + len(new)
                new.append((q[k][0], q[k][1], profile[j][1]))
        base += len(new)
        if new:
            v.append(np.array(new))
        f += [tuple(idx[k] for k in (t[::-1] if flip else t)) for t in tris]
    return np.vstack(v), f


def edge_round(z0, z1, r0, r1, seg=4, power=2.0):
    """Edge profile of a plate from z0 (top) to z1 (bottom), rounding r0 and r1."""
    a = np.linspace(0, math.pi / 2, seg + 1)
    s, c = np.sin(a) ** (2 / power), np.cos(a) ** (2 / power)
    top = [(r0 * (1 - k), z0 - r0 * (1 - h)) for k, h in zip(s, c)] if r0 else [(0, z0)]
    bot = [(r1 * (1 - k), z1 + r1 * (1 - h)) for k, h in zip(s, c)][::-1] if r1 else [(0, z1)]
    return top + bot


def rbox(lx, ly, z0, z1, corner=0.02, r=0.01, seg=2, cseg=3, r1=0.0):
    corner = min(corner, 0.48 * min(lx, ly))
    return slab(lambda d: round_rect(lx - 2 * d, ly - 2 * d, corner - d, cseg), edge_round(z0, z1, min(r, 0.75 * corner), r1, seg))


def revolve(prof, seg=24, wave=None, front=True, back=True):
    """Lathe a profile [(r, z)...] about z. wave(angle, k) scales the radius of ring k. r = 0 closes the end."""
    v, f, rings = [], [], []
    for k, (r, z) in enumerate(prof):
        if r <= 1e-9:
            rings.append([len(v)])
            v.append((0, 0, z))
        else:
            rings.append(list(range(len(v), len(v) + seg)))
            for i in range(seg):
                a = 2 * math.pi * i / seg
                q = r * (wave(a, k) if wave else 1)
                v.append((q * math.cos(a), q * math.sin(a), z))
    for a, b in zip(rings, rings[1:]):
        for i in range(seg):
            j = (i + 1) % seg
            if len(a) == 1:
                f.append((a[0], b[i], b[j]))
            elif len(b) == 1:
                f.append((a[i], b[0], a[j]))
            else:
                f.append((a[i], b[i], b[j], a[j]))
    for ring, flip, want in ((rings[0], False, front), (rings[-1], True, back)):
        if want and len(ring) > 1:
            f.append(tuple(ring[::-1] if flip else ring))
    return v, f


def loft(rows, bottom=True):
    """Skin equal-length closed sections. bottom=False leaves out the strip joining last to first point."""
    n = len(rows[0])
    f = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(len(rows) - 1) for i in range(n if bottom else n - 1)]
    f += [tuple(range(n))[::-1], tuple(range((len(rows) - 1) * n, len(rows) * n))]
    return np.vstack(rows), f


def cut(solid, tool):
    """Exact boolean difference, used for the string slots and screw recesses."""
    obs = []
    for v, f in (solid, tool):
        me = bpy.data.meshes.new("tmp")
        me.from_pydata([tuple(p) for p in v], [], f)
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new("tmp", me)
        bpy.context.collection.objects.link(ob)
        obs.append(ob)
    mod = obs[0].modifiers.new("cut", "BOOLEAN")
    mod.operation, mod.solver, mod.object = "DIFFERENCE", "EXACT", obs[1]
    me = obs[0].evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    out = np.array([tuple(p.co) for p in me.vertices]), [tuple(p.vertices) for p in me.polygons]
    for ob in obs:
        bpy.data.objects.remove(ob)
    return out


def cross(size, width, z0, z1):
    """Plus-shaped prism."""
    a, b = size / 2, width / 2
    p = np.array([(a, -b), (a, b), (b, b), (b, a), (-b, a), (-b, b), (-a, b), (-a, -b), (-b, -b), (-b, -a), (b, -a), (b, -b)])
    n = len(p)
    v = np.vstack([np.c_[p, np.full(n, z0)], np.c_[p, np.full(n, z1)]])
    return v, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)] + [tuple(range(n))[::-1], tuple(range(n, 2 * n))]


# ---------------------------------------------------------------- materials
def tile_noise(shape, sx, sy, seed):
    """Seamless noise: white noise blurred in frequency space (sx, sy = blur in pixels of a 1024 x 256 tile)."""
    h, w = shape
    sx, sy = sx * w / 1024, sy * h / 256
    g = np.random.default_rng(seed).standard_normal(shape)
    fy, fx = np.fft.fftfreq(h)[:, None], np.fft.fftfreq(w)[None]
    out = np.fft.ifft2(np.fft.fft2(g) * np.exp(-2 * math.pi**2 * ((fx * sx) ** 2 + (fy * sy) ** 2))).real
    return (out - out.mean()) / out.std()


def warp_rows(tex, dy):
    """Shift every pixel along y by dy (in 1/256 of the height), wrapping round, so the grain wanders."""
    h, w = tex.shape
    dy = dy * h / 256
    y = (np.arange(h)[:, None] + dy) % h
    i = y.astype(int) % h
    t = y - np.floor(y)
    c = np.arange(w)[None]
    return tex[i, c] * (1 - t) + tex[(i + 1) % h, c] * t


mix = lambda a, b, t: a + (b - a) * np.clip(t, 0, 1)[..., None]
rgb = lambda h: np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])


def maple_pixels(w, h):
    S = (h, w)
    drift = 9 * tile_noise(S, 150, 26, 1) + 2.0 * tile_noise(S, 60, 12, 2)
    broad = warp_rows(tile_noise(S, 420, 9, 3), drift)
    lines = warp_rows(tile_noise(S, 380, 1.5, 4), drift)
    fibre = warp_rows(tile_noise(S, 22, 0.55, 5), drift)
    fleck = warp_rows(tile_noise(S, 7, 0.8, 6), drift)
    curl = warp_rows(tile_noise(S, 9, 70, 7), 0) * (0.55 + 0.45 * np.tanh(tile_noise(S, 90, 50, 8)))
    t = 0.36 + 0.11 * broad + 0.12 * np.maximum(lines - 0.3, 0) + 0.045 * fibre + 0.075 * curl
    c = mix(rgb("e9c48d"), rgb("bf8748"), t)
    c = mix(c, rgb("8c5a2b"), 0.32 * np.clip(fleck - 1.75, 0, 1))
    return c


def rosewood_pixels(w, h):
    S = (h, w)
    drift = 13 * tile_noise(S, 170, 30, 11) + 2.5 * tile_noise(S, 50, 10, 12)
    broad = warp_rows(tile_noise(S, 420, 11, 13), drift)
    lines = warp_rows(tile_noise(S, 400, 2.0, 14), drift)
    fibre = warp_rows(tile_noise(S, 24, 0.6, 15), drift)
    pore = warp_rows(tile_noise(S, 9, 0.62, 16), drift)
    c = mix(rgb("3a2017"), rgb("6d3d27"), 0.45 + 0.27 * broad + 0.10 * fibre)
    c = mix(c, rgb("8a5433"), 0.20 * np.maximum(-lines - 0.5, 0))
    c = mix(c, rgb("1d0f0b"), 0.55 * np.maximum(lines - 0.55, 0))
    c = mix(c, rgb("140a07"), 0.75 * np.clip(pore - 1.35, 0, 1))
    return c


def image(name, px):
    h, w = px.shape[:2]
    img = bpy.data.images.new(name, w, h)
    img.pixels = np.dstack([np.clip(px, 0, 1), np.ones((h, w))]).astype(np.float32).ravel()
    img.pack()
    return img


MAT = {}


def material(name, color, rough, metal=0.0, coat=0.0, tex=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb(color)]
    b.inputs["Base Color"].default_value = (*lin, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.03
    m.use_backface_culling = True
    if tex is not None:
        n = m.node_tree.nodes.new("ShaderNodeTexImage")
        n.image = image(name, tex)
        m.node_tree.links.new(n.outputs[0], b.inputs["Base Color"])
    MAT[name] = m


# ---------------------------------------------------------------- scene objects
OBJ = {}


def check_outward(name, bm):
    """Every loose shell must enclose a positive volume, or it would vanish with back-face culling."""
    todo = set(bm.faces)
    while todo:
        shell, stack = [], [todo.pop()]
        while stack:
            f = stack.pop()
            shell.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g in todo:
                        todo.remove(g)
                        stack.append(g)
        c = sum((f.calc_center_median() for f in shell), Vector()) / len(shell)
        if sum((f.calc_center_median() - c).dot(f.normal) * f.calc_area() for f in shell) <= 0:
            print("  WARNING inward shell in", name, len(shell))


def emit(name, geo, mat, angle=35, normals=None):
    """Turn a Geo into a named, weighted-normal, triangulated object."""
    me = bpy.data.meshes.new(name)
    to_bl = lambda p: (p[0], -p[2], p[1])
    me.from_pydata([to_bl(p) for p in geo.v], [], geo.f)
    if geo.uv:
        layer = me.uv_layers.new(name="UVMap")
        for poly, uv in zip(me.polygons, geo.uv):
            for li, q in zip(poly.loop_indices, uv):
                layer.data[li].uv = q
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    check_outward(name, bm)
    bm.to_mesh(me)
    bm.free()
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    if normals is None:
        me.set_sharp_from_angle(angle=math.radians(angle))
    else:
        me.normals_split_custom_set_from_vertices([unit((q[0], -q[2], q[1])) for q in normals])
    me.materials.append(MAT[mat])
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    if normals is None:
        wn = ob.modifiers.new("normals", "WEIGHTED_NORMAL")
        wn.keep_sharp, wn.weight = True, 60
    tri = ob.modifiers.new("tri", "TRIANGULATE")
    tri.keep_custom_normals = True
    OBJ[name] = ob
    return ob


def empty(name, p):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_size = 0.03
    ob.location = (p[0], -p[2], p[1])
    bpy.context.collection.objects.link(ob)
    OBJ[name] = ob


# ---------------------------------------------------------------- body
BODY_CTRL = [
    (9.70, 0.30), (9.72, -0.30), (9.68, -0.95), (9.38, -1.56), (8.72, -1.86), (8.02, -1.62), (7.38, -1.24), (6.72, -1.24),
    (6.10, -1.52), (5.50, -1.66), (4.92, -1.50), (4.78, -1.16), (5.06, -0.90), (5.46, -0.80), (5.74, -0.62), (5.84, -0.24),
    (5.92, 0.16), (6.05, 0.52), (6.06, 0.80), (5.80, 0.98), (5.42, 1.12), (5.36, 1.42), (5.78, 1.62), (6.34, 1.48),
    (6.94, 1.16), (7.52, 1.12), (8.08, 1.46), (8.66, 1.84), (9.28, 1.66), (9.60, 1.00),
]
GUARD_CTRL = [
    (6.16, -0.10), (6.10, -0.52), (5.86, -0.86), (5.48, -1.02), (5.26, -1.22), (5.50, -1.38), (6.05, -1.24), (6.62, -0.98),
    (7.14, -0.94), (7.44, -0.72), (7.50, -0.30), (7.46, 0.14), (7.56, 0.54), (7.96, 0.72), (8.42, 0.74), (8.88, 0.76),
    (9.18, 0.98), (9.10, 1.32), (8.72, 1.50), (8.20, 1.28), (7.62, 0.90), (7.04, 0.90), (6.50, 1.16), (6.02, 1.36),
    (5.76, 1.26), (5.94, 1.08), (6.26, 0.86), (6.28, 0.40),
]
KNOBS = [(7.97, 0.925), (8.41, 1.030), (8.85, 1.095)]
bevel_ramp = lambda s, soft: np.where(s < 0, 0, np.where(s < soft, s * s / (2 * soft), s - soft / 2))


def forearm(x, y):
    a, b = np.array((7.55, -1.42)), np.array((9.55, -0.62))
    n = unit(((b - a)[1], -(b - a)[0]))
    return 0.17 * np.tanh(0.36 / 0.17 * bevel_ramp((x - a[0]) * n[0] + (y - a[1]) * n[1], 0.45))


def belly(x, y):
    return 0.17 * np.tanh(2.0 * bevel_ramp(-y - 0.62 - 0.30 * (x - 7.45) ** 2, 0.45))


def build_body():
    """Body with exact surface normals, so the lacquer reflects without ripples."""
    out = ccw(resample(bspline(BODY_CTRL), 208))
    n, seg, r, power = len(out), 6, 0.15, 2.25
    prof = edge_round(BODY_TOP, BODY_TOP - BODY_T, r, r, seg, power)
    v, f = slab(out, prof, spacing=0.17)
    d = outward(out)
    e = 2 * (power - 1) / power
    a = np.linspace(0, math.pi / 2, seg + 1)
    flat, up = np.abs(np.sin(a)) ** e, np.abs(np.cos(a)) ** e
    nrm = [np.c_[d * k, np.full(n, h)] for k, h in list(zip(flat, up)) + list(zip(flat[::-1], -up[::-1]))]
    nrm = np.vstack(nrm + [np.array([(0, 0, 1 if q > BODY_TOP - BODY_T / 2 else -1) for q in v[len(prof) * n:, 2]])])
    mid, h = BODY_TOP - BODY_T / 2, BODY_T / 2
    k = (v[:, 2] - mid) / h
    nrm /= np.linalg.norm(nrm, axis=1)[:, None]
    for side, carve in ((1, forearm), (-1, belly)):
        x, y, m, q = v[:, 0], v[:, 1], np.maximum(k * side, 0), 1e-4
        D = carve(x, y)
        gx = (carve(x + q, y) - carve(x - q, y)) / (2 * q)
        gy = (carve(x, y + q) - carve(x, y - q)) / (2 * q)
        nz = nrm[:, 2] / (1 - np.where(m > 0, D / h, 0))
        nrm = np.c_[nrm[:, 0] + side * gx * m * nz, nrm[:, 1] + side * gy * m * nz, nz]
        v[:, 2] -= side * m * D
    emit("Body", Geo().add(v, f), "Finish", normals=nrm)


def screw(r=0.034, seg=12):
    dome = [(r, 0.0), (r * 0.97, 0.004), (r * 0.80, 0.0112), (0, 0.016)][::-1]
    return cut(revolve(dome, seg), cross(r * 1.15, r * 0.3, 0.006, 0.03))


def spin(v, a):
    v = np.array(v, float)
    c, s = math.cos(a), math.sin(a)
    return np.c_[v[:, 0] * c - v[:, 1] * s, v[:, 0] * s + v[:, 1] * c, v[:, 2]]


def build_guard(head):
    top = BODY_TOP + GUARD_T
    line = ccw(resample(bspline(GUARD_CTRL), 176, bend=0.25))
    emit("Pickguard", Geo().add(*slab(line, [(0.026, top), (0.0215, top - 0.0012), (0.0015, BODY_TOP + 0.005), (0, BODY_TOP + 0.003), (0, BODY_TOP - 0.01)], back=False)), "Pickguard", 30)
    ins = ccw(resample(bspline(GUARD_CTRL), 2000, bend=0.0))
    ins = ins - outward(ins) * 0.075
    g = Geo()
    for k, (x, y) in enumerate([(5.44, -1.22), (6.25, -1.05), (7.25, -0.75), (7.42, 0.1), (6.22, -0.62), (7.66, 0.62), (8.58, 0.80), (9.05, 1.12), (8.17, 1.30), (7.2, 0.94), (6.1, 1.22), (6.28, 0.70)]):
        q = ins[np.linalg.norm(ins - (x, y), axis=1).argmin()]
        g.add(spin(head[0], 0.7 + k * 1.3), head[1], at=frame((q[0], q[1], top - 0.001), (0, 0, 1)))
    emit("Pickguard_Screws", g, "Metal", 50)


# ---------------------------------------------------------------- neck
HEAD_CTRL_TOP = [(0.10, 0), (0.02, 0), (-0.06, 0), (-0.14, 0.262), (-0.26, 0.37), (-0.42, 0.475), (-0.64, 0.492), (-1.00, 0.478), (-1.34, 0.462), (-1.60, 0.470), (-1.76, 0.440), (-1.80, 0.290)]
HEAD_CTRL_BOT = [(-1.90, 0.130), (-2.08, 0.010), (-2.21, -0.130), (-2.16, -0.300), (-1.98, -0.400), (-1.72, -0.452), (-1.36, -0.468), (-1.00, -0.478), (-0.64, -0.492), (-0.42, -0.475), (-0.26, -0.37), (-0.14, -0.262), (-0.06, 0), (0.02, 0), (0.10, 0)]
smooth01 = lambda t: (lambda u: u * u * (3 - 2 * u))(np.clip(t, 0, 1))
head_z = lambda x: HEAD_Z0 - math.tan(HEAD_TILT) * bevel_ramp(HEAD_X0 - np.asarray(x, float), 0.05)


def neck_outline():
    ctrl = [(x, y if abs(y) > 0 else half_w(x)) for x, y in HEAD_CTRL_TOP]
    ctrl += [(x, y if x < -0.1 else -half_w(x)) for x, y in HEAD_CTRL_BOT]
    head = resample(bspline(ctrl, closed=False), 136, closed=False, bend=0.10)
    xs = np.linspace(BOARD_END - 0.03, head[0, 0], 18)[:-1]
    # heel (+y side) -> headstock -> heel (-y side): counter-clockwise seen from the front
    return np.vstack([np.c_[xs, half_w(xs)], head, np.c_[xs, -half_w(xs)][::-1]])


def build_neck():
    p = neck_outline()
    n = len(p)
    nrm = outward(p, closed=False)
    x = p[:, 0]
    b = smooth01((-0.05 - x) / 0.42)                      # 0 = neck shaft, 1 = headstock
    thick = lambda q: np.interp(q, [-0.35, 0.0, 4.4, 5.6], [HEAD_T, 0.155, 0.19, 0.20]) + 0.05 * np.exp(-(((q + 0.10) / 0.15) ** 2))
    way = np.c_[np.zeros(n), np.sign(p[:, 1])] * (1 - b)[:, None] + nrm * b[:, None]
    way /= np.linalg.norm(way, axis=1)[:, None]
    w = np.abs(p[:, 1])
    rows = []
    rt = 0.006 + 0.022 * b
    for a in np.linspace(0, math.pi / 2, 4):              # front edge
        rows.append((rt * (1 - math.sin(a)), -rt * (1 - math.cos(a))))
    phi = np.radians(np.linspace(0, 80, 8))
    rb = 0.03
    side = 0.02
    for a in phi:                                         # back: D-shaped shaft blending into a flat headstock
        d = (1 - b) * w * (1 - math.cos(a) ** 0.92) + b * rb * (1 - math.cos(a))
        T = thick(x)
        z = -(1 - b) * (side + (T - side) * math.sin(a) ** 0.95) - b * (T - rb + rb * math.sin(a))
        rows.append((d, z))
    V = []
    for d, z in rows:
        q = p - way * np.reshape(d, (-1, 1))
        V.append(np.c_[q, head_z(q[:, 0]) + z])
    m = len(V)
    v = np.vstack(V)
    f = [(j * n + i, (j + 1) * n + i, (j + 1) * n + i + 1, j * n + i + 1) for j in range(m - 1) for i in range(n - 1)]
    kind = ["side"] * len(f)
    heel = [j * n for j in range(m)] + [j * n + n - 1 for j in range(m)][::-1]
    f.append(tuple(heel))
    kind.append("end")
    st = np.unique(np.r_[np.linspace(0.12, BOARD_END - 0.3, 12), np.arange(-0.52, 0.12, 0.06)])
    base = len(v)
    interior = []
    for j in (0, m - 1):
        loop = V[j][:, :2]
        gx, gy = np.meshgrid(np.arange(-2.15, -0.5, 0.1), np.arange(-0.45, 0.46, 0.1))
        extra = [(a, c * half_w(max(a, 0))) for a in st for c in ((-0.5, 0, 0.5) if j == 0 else (-0.12, 0.12) if a > 0 else (-1.2, -0.8, -0.4, 0, 0.4, 0.8, 1.2))]
        extra += list(np.c_[gx.ravel(), gy.ravel()])
        q, tris, src = fill(loop, None, extra)
        idx, new = {}, []
        for k in range(len(q)):
            if src[k] and src[k][0] < n:
                idx[k] = j * n + src[k][0]
                continue
            idx[k] = base + len(new)
            a, c = q[k]
            if j == 0:
                z = 0.0
            else:
                t = smooth01((-0.05 - a) / 0.42)
                T = float(thick(a))
                r = min(abs(c) / half_w(max(a, 0)), 0.98)
                z = -(1 - t) * (side + (T - side) * (1 - r**2.1) ** 0.5) - t * T
            new.append((a, c, float(head_z(a)) + z))
        if j:
            interior = list(range(base, base + len(new)))
        base += len(new)
        v = np.vstack([v, np.array(new)])
        f += [tuple(idx[k] for k in (t if j == 0 else t[::-1])) for t in tris]
        kind += ["front" if j == 0 else "back"] * len(tris)
    # relax the volute so the shaft, bump and headstock flow into one surface
    near = {}
    for q in f:
        if len(q) < 10:
            for a, c in zip(q, q[1:] + q[:1]):
                near.setdefault(a, set()).add(c)
                near.setdefault(c, set()).add(a)
    movable = [i for i in list(range(6 * n, m * n)) + interior if -0.62 < v[i, 0] < 0.45 and i % n not in (0, n - 1)]
    for _ in range(14):
        z = v[:, 2].copy()
        for i in movable:
            v[i, 2] = 0.5 * z[i] + 0.5 * np.mean([z[k] for k in near[i]])
    # grain runs along x; v follows the surface across, with the seam hidden on the front edge
    mid = 8
    uv = []
    for q, k in zip(f, kind):
        s = 1 if np.mean([v[i, 1] for i in q]) > 0 else -1
        c = []
        for i in q:
            X, Y, Z = v[i]
            if k == "front":
                c.append((X / 4, Y + 0.31))
            elif k == "side" and i < m * n and i // n < mid:
                r = v[mid * n + i % n]
                c.append((X / 4 + 0.37, r[1] + 0.5 + s * ((Z - head_z(X)) - (r[2] - head_z(r[0])))))
            else:
                c.append((X / 4 + 0.37, Y + 0.5))
        uv.append(c)
    emit("Neck", Geo().add(v, f, uv), "Maple", 60)


def build_fretboard():
    xs = np.linspace(0, BOARD_END, 30)
    rows, uvs = [], []
    t = np.linspace(-1, 1, 15)
    for i, x in enumerate(np.r_[xs[:-1], BOARD_END - 0.008, BOARD_END]):
        w = float(half_w(x)) - 1e-4
        r = 0.010
        y = t * (w - r)
        drop = 0.006 if x == BOARD_END else 0.0
        top = np.c_[y, -sag(y) - drop]
        e = -float(sag(w))
        arc = [(w - r + r * math.sin(a), e - r * (1 - math.cos(a)) - drop) for a in np.radians((35, 65, 90))]
        sec = [(-a, c) for a, c in arc][::-1] + [tuple(q) for q in top] + arc + [(w, -BOARD_T), (-w, -BOARD_T)]
        s = np.array(sec)
        run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(s, axis=0), axis=1))]
        rows.append(np.c_[np.full(len(s), x), s])
        uvs.append(np.c_[np.full(len(s), x / 4), run - run[10] + 0.5])
    v, f = loft(rows)
    n = len(rows[0])
    U = np.vstack(uvs)
    uv = []
    for q in f:
        c = [tuple(U[i]) for i in q]
        if len(q) == 4 and {i % n for i in q} == {0, n - 1}:
            c = [(a, U[(i // n) * n][1] - (0.05 if i % n == n - 1 else 0)) for i, (a, _) in zip(q, c)]
        uv.append(c)
    emit("Fretboard", Geo().add(v, f, uv), "Rosewood", 40)

    g = Geo()
    for k in range(1, N_FRETS + 1):
        x = fret_x(k)
        w = float(half_w(x)) - 0.002
        a = np.linspace(0, math.pi, 6)
        rows = []
        for y, h in [(-w, 0.35), (-w + 0.004, 0.72), (-w + 0.013, 1)] + [(q, 1) for q in np.linspace(-0.6 * w, 0.6 * w, 4)] + [(w - 0.013, 1), (w - 0.004, 0.72), (w, 0.35)]:
            top = np.c_[x + FRET_W / 2 * np.cos(a), np.full(6, y), -sag(y) + h * FRET_H * np.sin(a) ** 0.8]
            foot = np.array([(x - FRET_W / 2, y, -sag(y) - 0.006), (x + FRET_W / 2, y, -sag(y) - 0.006)])
            rows.append(np.vstack([foot[1:], top, foot[:1]]))
        g.add(*loft(rows, bottom=False))
    emit("Frets", g, "Metal", 75)

    g = Geo()
    lift = 0.0012
    for k in (3, 5, 7, 9, 12, 15, 17, 19, 21):
        a, b = fret_x(k - 1), fret_x(k)
        gap = b - a
        x0, x1 = a + 0.24 * gap, b - 0.24 * gap
        wide = 0.74 if k == 12 else 0.62
        c = 0.018
        rows = []
        for x, s in ((x0, c), (x0 + 0.3 * c, 0.3 * c), (x0 + c, 0), (x1 - c, 0), (x1 - 0.3 * c, 0.3 * c), (x1, c)):
            y = np.linspace(-1, 1, 7) * (wide * float(half_w(x)) - s)
            foot = [(x, y[k], -sag(y[k]) - 0.004) for k in (0, -1)]
            rows.append(np.vstack([foot[:1], np.c_[np.full(7, x), y, -sag(y) + lift], foot[1:]]))
        g.add(*loft(rows, bottom=False))
        for dx in ((-0.045, 0.045) if k == 12 else (0,)):  # side markers on the player's edge
            x = (a + b) / 2 + dx
            w = float(half_w(x))
            g.add(*revolve([(0, 0.0012), (0.013, 0.0012), (0.013, -0.004)], 12, back=False), at=frame((x, -w, -0.036), (0, -1, 0)))
    emit("Inlays", g, "Pearl", 80)


def build_nut():
    w = float(half_w(0)) + 0.0005
    crest = lambda y: float(-sag(y)) + 0.034
    ys = [(-w, crest(w) - 0.006), (-w + 0.002, crest(w) - 0.002), (-w + 0.007, crest(w))]
    for (_, y, z), r in zip([s[0] for s in STRING], R_STR):
        ys += [(y - r - 0.002, crest(y)), (y - r, crest(y) - 0.002)]
        ys += [(y + d * r, z - r * math.sqrt(1 - d * d)) for d in (-0.95, -0.6, 0, 0.6, 0.95)]
        ys += [(y + r, crest(y) - 0.002), (y + r + 0.002, crest(y))]
    ys += [(w - 0.007, crest(w)), (w - 0.002, crest(w) - 0.002), (w, crest(w) - 0.006)]
    floor = lambda y: float(np.interp(y, Y_NUT, [q[0][2] - r for q, r in zip(STRING, R_STR)])) - 0.002
    rows = []
    for y, z in ys:                                       # slots at the front, one ramp down to the headstock behind them
        sec = [(0, -BOARD_T), (0, z - 0.005), (-0.0015, z - 0.0015), (-0.005, z), (-0.010, z)]
        sec += [(-q, min(z, floor(y)) - 0.19 * q) for q in (0.020, 0.044)] + [(-0.052, floor(y) - 0.018), (-0.055, floor(y) - 0.026), (-0.055, -BOARD_T - 0.01)]
        rows.append(np.array([(x, y, h) for x, h in sec]))
    emit("Nut", Geo().add(*loft(rows)), "Bone", 40)


# ---------------------------------------------------------------- tuners (headstock frame: u to the tip, w off the face)
U = np.array((-math.cos(HEAD_TILT), 0, -math.sin(HEAD_TILT)))
W = np.array((-math.sin(HEAD_TILT), 0, math.cos(HEAD_TILT)))
Yax = np.array((0, 1.0, 0))
HEAD_O = np.array((HEAD_X0 - 0.025, 0, HEAD_Z0))           # the face plane passes through this point
at_head = lambda u, y, w: HEAD_O + U * u + Yax * y + W * w
POSTS = {"B": (0.50, -0.335), "E": (0.92, -0.330), "A": (1.34, -0.322), "G": (0.64, 0.335), "D": (1.06, 0.328)}
POST_R, POST_WAIST, AXLE = 0.050, 0.041, 0.150


def build_tuners():
    g = Geo()
    edge = neck_outline()
    prof = [(0, 0.185), (0.030, 0.185), (0.041, 0.182), (0.046, 0.175), (0.046, 0.150), (0.0425, 0.132), (POST_WAIST, 0.115), (POST_WAIST, 0.085), (0.0425, 0.065), (POST_R, 0.046), (POST_R, 0.0)]
    post = cut(revolve(prof, 18), rbox(0.024, 0.2, 0.30, 0.128, 0.002, 0, cseg=1))
    ferrule = revolve([(0.050, 0.004), (0.054, 0.018), (0.062, 0.022), (0.075, 0.015), (0.081, 0.005), (0.081, -0.004)], 22, front=False, back=False)
    teeth = 18
    th = np.arange(teeth * 4) * math.pi / (2 * teeth)
    rr = 0.113 * np.array([1.055, 1.055, 0.945, 0.945] * teeth)
    cog = slab(np.c_[rr * np.cos(th), rr * np.sin(th)], [(0, 0.036), (0, 0.006)], back=False)
    hub = revolve([(0, 0.044), (0.032, 0.044), (0.037, 0.034)], 18, back=False)
    cog_screw = cut(revolve([(0, 0.058), (0.018, 0.057), (0.026, 0.052), (0.028, 0.044)], 16), rbox(0.08, 0.008, 0.08, 0.051, 0.001, 0, cseg=1))
    for s, (u, y) in POSTS.items():
        side = 1 if y > 0 else -1
        o = at_head(u, y, 0)
        i = STRINGS.index(s)
        nut = np.array(STRING[i][0])
        yaw = math.atan2(o[1] - nut[1], u)
        g.add(spin(post[0], math.pi / 2 + yaw), post[1], at=(o, U, np.cross(W, U), W))
        g.add(*ferrule, at=(o, U, np.cross(W, U), W))
        # hardware on the back
        B = -W
        back = lambda du, dy, h: at_head(u + du, y + dy, -HEAD_T - h)
        x_axle = at_head(u + AXLE, 0, 0)[0]
        pick = edge[:, 1] * side > 0
        rim = float(np.interp(-x_axle, -edge[pick][np.argsort(-edge[pick][:, 0])][:, 0], np.abs(edge[pick][np.argsort(-edge[pick][:, 0])][:, 1])))
        inner, outer = -0.135, rim - abs(y) - 0.022
        fr = (back(0.045, side * (inner + outer) / 2, 0), U, np.cross(B, U), B)
        g.add(*rbox(0.33, outer - inner, 0.018, -0.004, 0.035, 0.006, 2, 3), at=fr)
        for part in (cog, hub):
            g.add(*part, at=(back(0, 0, 0.016), U, np.cross(B, U), B))
        g.add(spin(cog_screw[0], 0.6 + i), cog_screw[1], at=(back(0, 0, 0.014), U, np.cross(B, U), B))
        h = 0.052                                         # worm and axle height over the headstock back
        out = Yax * side
        ax = lambda dy: (back(AXLE, side * dy, h), *frame((0, 0, 0), out, U)[1:])
        worm = [(0.010, -0.088)]
        for k in range(7):
            worm += [(0.025 if k % 2 else 0.034, -0.063 + k * 0.021)]
        worm += [(0.010, 0.088)]
        g.add(*revolve(worm, 12), at=ax(0.0))
        g.add(*revolve([(0.0, -0.118), (0.013, -0.118), (0.013, rim - abs(y) + 0.06), (0, rim - abs(y) + 0.06)], 10), at=ax(0))
        for dy in (-0.100, 0.100):
            g.add(*rbox(0.074, 0.026, 0.084, 0.010, 0.012, 0.012, 2, 2), at=(back(AXLE, side * dy, 0), U, np.cross(B, U), B))
        for du, dy in ((-0.095, inner + 0.028), (0.18, inner + 0.028)):
            g.add(*revolve([(0, 0.012), (0.017, 0.009), (0.026, 0.0)], 10, back=False), at=(back(du, side * dy, 0.017), U, np.cross(B, U), B))
        # key: a soft clover on a turned stem, origin on the axle
        o = at_head(u + AXLE, side * (rim + 0.035), -HEAD_T - h)
        k = Geo()
        th = np.linspace(0, 2 * math.pi, 49)[:-1]
        rr = 0.140 + 0.013 * np.cos(4 * th) - 0.002 * np.cos(8 * th)
        clover = np.c_[1.20 * rr * np.cos(th), 0.98 * rr * np.sin(th)]
        pf = [(0.075, 0.0180), (0.042, 0.0200), (0.022, 0.0260), (0.012, 0.0245), (0.0035, 0.0165), (0, 0.006)]
        pf += [(d, -z) for d, z in pf[::-1]]
        cn = outward(clover)
        o0 = np.zeros(3)
        k.add(*slab(lambda d: (clover - cn * min(d, 0.017)) * (1 - max(d - 0.017, 0) / 0.14), pf), at=(o0 + out * 0.215, U, out, np.cross(U, out)))
        stem = [(0, -0.014), (0.024, -0.014), (0.031, -0.008), (0.031, 0.006), (0.023, 0.014), (0.021, 0.035), (0.025, 0.065), (0.033, 0.090), (0.030, 0.125), (0.012, 0.165), (0, 0.167)]
        k.add(*revolve(stem, 14), at=(o0, *frame((0, 0, 0), out, U)[1:]))
        emit("Key_" + s, k, "Metal", 50).location = (o[0], -o[2], o[1])
        # string leaves the waist of the post on the side facing the centre line
        c = at_head(u, y, 0.100)
        d = c - nut
        dist = math.hypot(d[0], d[1])
        r = POST_WAIST + R_STR[i] + 0.0005
        turn = math.asin(r / dist) * -side
        ang = math.atan2(d[1], d[0])
        L = math.sqrt(dist**2 - r**2)
        best = min((abs(nut[1] + L * math.sin(ang + q)), nut[0] + L * math.cos(ang + q), nut[1] + L * math.sin(ang + q)) for q in (turn, -turn))
        empty("Post_" + s, (best[1], best[2], float(c[2])))
    emit("Tuners", g, "Metal", 50)
    # truss rod cover
    pts = [(0.10, -0.050), (0.10, 0.050), (0.17, 0.092), (0.29, 0.080), (0.42, 0.040), (0.47, 0.0), (0.42, -0.040), (0.29, -0.080), (0.17, -0.092)]
    line = resample(bspline(pts), 48)
    fr = (HEAD_O, U, np.cross(W, U), W)
    emit("Truss_Cover", Geo().add(*slab(line, edge_round(0.018, -0.004, 0.010, 0, 2), back=False), at=fr), "Black", 40)
    g = Geo()
    for u in (0.148, 0.372):
        g.add(np.array(HEAD_SCREW[0]) * (0.8, 0.8, 0.6), HEAD_SCREW[1], at=(at_head(u, 0, 0.017), U, np.cross(W, U), W))
    emit("Truss_Screws", g, "Metal", 50)


# ---------------------------------------------------------------- electronics and hardware
def build_pickups():
    for name, x, ln, lift in (("Pickup_Neck", 6.90, 1.02, 0.0), ("Pickup_Bridge", 8.10, 1.08, 0.006)):
        line = round_rect(0.36, ln, 0.115, 8, x, 0)
        # extra points along the straight sides let the cover follow the fretboard radius
        line = np.vstack([a + (b - a) * np.linspace(0, 1, max(1, round(np.linalg.norm(b - a) / 0.1)), endpoint=False)[:, None] for a, b in zip(line, np.roll(line, -1, 0))])
        v, f = slab(line, edge_round(lift - 0.002, -0.125, 0.042, 0, 6, 2.2), spacing=0.11, back=False)
        v[:, 2] -= np.where(v[:, 2] > -0.06, sag(v[:, 1]), 0)
        emit(name, Geo().add(v, f), "Black", 50)
        g = Geo()
        for i in range(5):
            y = Y_NUT[i] + (Y_SAD[i] - Y_NUT[i]) * x / SCALE
            for dy in (-0.038, 0.038):
                z = lift - float(sag(y + dy))
                g.add(*revolve([(0, 0.0055), (0.0175, 0.0055), (0.0215, 0.0035), (0.0225, -0.008)], 14, back=False), at=frame((x, y + dy, z), (0, 0, 1)))
        emit(name + "_Poles", g, "Metal", 65)


def build_bridge():
    top = BODY_TOP + 0.028
    g = Geo()
    g.add(*slab(round_rect(0.88, 1.04, 0.05, 6, 9.0, 0), edge_round(top, BODY_TOP - 0.004, 0.010, 0, 3)))
    for y in (-0.488, 0.488):
        g.add(*rbox(0.74, 0.044, top + 0.042, top - 0.01, 0.020, 0.012, 3, 4), at=((8.98, y, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1)))
    # tail block with a coved front
    sec = [(9.335, top - 0.01), (9.335, 0.012), (9.339, 0.022), (9.347, 0.029), (9.358, 0.032), (9.400, 0.032), (9.413, 0.028), (9.423, 0.018), (9.428, 0.004), (9.430, top - 0.01)]
    rows = []
    for y, s in ((-0.512, 0.016), (-0.509, 0.007), (-0.501, 0.0), (0.501, 0.0), (0.509, 0.007), (0.512, 0.016)):
        c = np.array((9.383, -0.04))
        q = np.array(sec)
        q = np.where(q[:, 1:2] > top, c + (q - c) * (1 - s * np.array((9.0, 6.0))), q)
        rows.append(np.c_[q[:, 0], np.full(len(q), y), q[:, 1]])
    g.add(*loft(rows))
    for x, y in ((8.625, -0.30), (8.625, 0.0), (8.625, 0.30)):
        g.add(HEAD_SCREW[0] * 1.1, HEAD_SCREW[1], at=frame((x, y, top - 0.001), (0, 0, 1)))
    sad = Geo()
    grub = cut(revolve([(0, 0.0), (0.0125, 0.0), (0.0145, -0.003), (0.0145, -0.120)], 10), revolve([(0.0075, 0.02), (0.0075, -0.012)], 6))
    for i, r in enumerate(R_STR):
        y, z = STRING[i][1][1], STRING[i][1][2]
        cr = 0.036                                        # roller radius in the groove
        cz = z - r - cr
        lip = cr + 0.8 * r + 0.004
        groove = [(cr + r - math.sqrt(max(r * r - (d * r) ** 2, 0)), d * r) for d in (-0.95, -0.6, 0, 0.6, 0.95)]
        edge = r + 0.007
        roll = [(0.034, -0.052), (0.034, -edge - 0.004), (lip - 0.001, -edge)] + groove + [(lip - 0.001, edge), (0.034, edge + 0.004), (0.034, 0.052)]
        sad.add(*revolve(roll, 20, front=False, back=False), at=frame((SCALE, y, cz), (0, 1, 0)))
        base = top + 0.012
        cheek = cz + 0.004
        sad.add(*rbox(0.112, 0.156, cheek, base, 0.014, 0.008, 2, 2), at=((SCALE + 0.062, y, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1)))
        for dy in (-0.066, 0.066):                        # cheeks holding the roller
            sad.add(*rbox(0.150, 0.024, cz + 0.030, base, 0.010, 0.010, 2, 2), at=((SCALE - 0.004, y + dy, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1)))
        for dy in (-0.046, 0.046):
            sad.add(grub[0], grub[1], at=frame((SCALE + 0.090, y + dy, cheek + 0.010), (0, 0, 1)))
        zs = -0.070
        x0, x1 = SCALE + 0.112, 9.34
        rod = [(0.022, x0 - 0.004), (0.022, x0 + 0.010), (0.018, x0 + 0.014), (0.012, x0 + 0.014), (0.012, x1)]
        g.add(*revolve(rod, 14), at=((0, y, zs), (0, 0, 1), (0, -1, 0), (1, 0, 0)))
        ring = [(R_STR[i] + 0.003, -0.004), (R_STR[i] + 0.004, 0.004), (0.028, 0.0065), (0.034, 0.003), (0.035, -0.004)]
        g.add(*revolve(ring, 18), at=frame((9.335, y, TAIL_Z), (-1, 0, 0), (0, 1, 0)))
        g.add(HEAD_SCREW[0] * 0.85, HEAD_SCREW[1], at=frame((9.4285, y, zs + 0.012), (1, 0, 0.02), (0, 1, 0)))
    emit("Bridge", g, "Metal", 50)
    emit("Saddles", sad, "Metal", 50)


def build_controls():
    g = Geo()
    ribs = 34
    z = BODY_TOP + GUARD_T
    prof = [(0, 0.196), (0.055, 0.194), (0.098, 0.186), (0.119, 0.172), (0.125, 0.156), (0.123, 0.146), (0.128, 0.052), (0.134, 0.042), (0.142, 0.034), (0.143, 0.008), (0.139, 0.003)]
    for x, y in KNOBS:
        g.add(*revolve(prof, 40, back=False), at=frame((x, y, z), (0, 0, 1)))
        knurl = revolve([(0.119, 0.151), (0.128, 0.146), (0.133, 0.050), (0.124, 0.045)], ribs * 2, front=False, back=False,
                        wave=lambda a, k: 1 + (0.026 if round(a * ribs / math.pi) % 2 else -0.026) * (1 <= k <= 2))
        g.add(*knurl, at=frame((x, y, z), (0, 0, 1)))
        g.add(*revolve([(0.148, 0.004), (0.146, 0.007), (0.10, 0.007)][::-1] + [(0.150, -0.002)], 40), at=frame((x, y, z), (0, 0, 1)))
    emit("Knobs", g, "Metal", 32)

    line = ccw(resample(bspline(BODY_CTRL), 4000, bend=0))
    nrm = outward(line)
    zm = BODY_TOP - BODY_T / 2
    def rim(x, y):
        k = np.linalg.norm(line - (x, y), axis=1).argmin()
        return (line[k][0], line[k][1], zm), (nrm[k][0], nrm[k][1], 0)
    o, d = rim(9.22, 1.5)
    cup = [(0.0, -0.030), (0.030, -0.030), (0.0325, 0.010), (0.036, 0.024), (0.044, 0.026), (0.050, 0.024), (0.054, 0.018), (0.060, 0.017), (0.100, 0.014), (0.110, 0.010), (0.114, 0.002), (0.114, -0.04)]
    emit("Jack", Geo().add(*revolve(cup, 40), at=frame(o, d, (0, 0, 1))), "Metal", 40)
    g = Geo()
    button = [(0, 0.128), (0.026, 0.128), (0.032, 0.131), (0.062, 0.128), (0.074, 0.120), (0.077, 0.110), (0.072, 0.100), (0.050, 0.088), (0.036, 0.070), (0.033, 0.048), (0.040, 0.026), (0.058, 0.012), (0.062, 0.006), (0.062, -0.03)]
    for x, y in ((4.9, -1.30), (9.7, 0.0)):
        o, d = rim(x, y)
        g.add(*revolve(button, 24), at=frame(o, d, (0, 0, 1)))
    emit("Strap_Buttons", g, "Metal", 50)

    zb = BODY_TOP - BODY_T
    down = lambda x, y, h=0.0: frame((x, y, zb - h), (0, 0, -1))
    emit("Neck_Plate", Geo().add(*rbox(0.52, 0.66, 0.018, -0.01, 0.06, 0.007, 3, 6), at=down(6.42, 0.02)), "Metal", 40)
    g = Geo()
    for sx in (-0.185, 0.185):
        for sy in (-0.255, 0.255):
            g.add(np.array(HEAD_SCREW[0]) * (1.35, 1.35, 1.2), HEAD_SCREW[1], at=down(6.42 + sx, 0.02 + sy, 0.017))
    pts = np.array([(7.62, 0.66), (8.0, 0.60), (8.5, 0.62), (9.0, 0.66), (9.18, 0.86), (9.10, 1.18), (8.72, 1.36), (8.26, 1.22), (7.80, 1.02), (7.56, 0.86)])
    line = resample(bspline(pts), 64)
    emit("Back_Cover", Geo().add(*slab(line, edge_round(0.016, -0.01, 0.008, 0, 2), back=False), at=((0, 0, zb), (1, 0, 0), (0, 1, 0), (0, 0, -1))), "Black", 40)
    ins = ccw(line) - outward(ccw(line)) * 0.06
    for x, y in ((7.6, 0.8), (8.35, 0.6), (9.1, 0.8), (8.8, 1.3), (8.1, 1.15)):
        q = ins[np.linalg.norm(ins - (x, y), axis=1).argmin()]
        g.add(HEAD_SCREW[0], HEAD_SCREW[1], at=down(q[0], q[1], 0.015))
    emit("Back_Screws", g, "Metal", 50)


# ---------------------------------------------------------------- checks and export
def check_strings():
    """Smallest gap between each string (as a round wire) and every part."""
    dg = bpy.context.evaluated_depsgraph_get()
    pos = lambda n: Vector(OBJ[n].location)
    trees = {n: (BVHTree.FromObject(o, dg), Vector(o.location)) for n, o in OBJ.items() if o.type == "MESH"}
    seated = {"Nut": 0.005, "Saddles": 0.003, "Tuners": 0}  # bedded in slots, or resting on the post
    for i, s in enumerate(STRINGS):
        gaps = {}
        path = [pos(k + s) for k in ("Post_", "Nut_", "Saddle_", "Tail_")]
        path[3] = path[2].lerp(path[3], 0.92)              # the last bit goes into the tail block on purpose
        for a, b in zip(path, path[1:]):
            for t in np.linspace(0, 1, 1500):
                p = a.lerp(b, t)
                for n, (tree, o) in trees.items():
                    hit = tree.find_nearest(p - o, 0.25)
                    if hit[0] is not None and hit[3] - R_STR[i] < gaps.get(n, (9,))[0]:
                        gaps[n] = (hit[3] - R_STR[i], p.x)
        x = fret_x(N_FRETS)
        n, e = STRING[i]
        z = n[2] + (e[2] - n[2]) * x / SCALE
        y = n[1] + (e[1] - n[1]) * x / SCALE
        print(f"STRING {s} last-fret gap {z - R_STR[i] - (FRET_H - sag(y)):.4f} |", ", ".join(f"{k} {v[0]:.4f}@{v[1]:.2f}" for k, v in sorted(gaps.items(), key=lambda q: q[1][0])[:7]))
        for k, v in gaps.items():
            if v[0] < -seated.get(k, -0.004):
                print(f"  WARNING string {s} touches {k}")


def pack(path):
    """Quantize vertices (KHR_mesh_quantization). Only a uniform node scale is added, so origins stay put."""
    raw = open(path, "rb").read()
    n = struct.unpack_from("<I", raw, 12)[0]
    js, data = json.loads(raw[20:20 + n]), raw[28 + n:]
    views, out, seen = [], bytearray(), {}

    def put(b, stride=None, target=None):
        if (b, stride) in seen:
            return seen[b, stride]
        out.extend(b"\0" * (-len(out) % 4))
        views.append({"buffer": 0, "byteOffset": len(out), "byteLength": len(b), **({"byteStride": stride} if stride else {}), **({"target": target} if target else {})})
        out.extend(b)
        seen[b, stride] = len(views) - 1
        return len(views) - 1

    def read(i):
        acc = js["accessors"][i]
        view = js["bufferViews"][acc["bufferView"]]
        kind = {5126: "<f4", 5125: "<u4", 5123: "<u2", 5121: "u1"}[acc["componentType"]]
        size = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[acc["type"]]
        return acc, np.frombuffer(data, kind, acc["count"] * size, view.get("byteOffset", 0) + acc.get("byteOffset", 0)).reshape(-1, size)

    done = []
    for node in js["nodes"]:
        if "mesh" not in node:
            continue
        for prim in js["meshes"][node["mesh"]]["primitives"]:
            acc, p = read(prim["attributes"]["POSITION"])
            scale = float(np.abs(p).max())
            q = np.round(p / scale * 32767).astype("<i2")
            node["scale"] = [scale] * 3
            done.append((acc, put(np.pad(q, ((0, 0), (0, 1))).tobytes(), 8, 34962), 5122, True, q))
            acc, p = read(prim["attributes"]["NORMAL"])
            fine = node["name"] in FINE_NORMALS
            q = np.round(p * (32767 if fine else 127)).astype("<i2" if fine else "i1")
            done.append((acc, put(np.pad(q, ((0, 0), (0, 1))).tobytes(), 8 if fine else 4, 34962), 5122 if fine else 5120, True, None))
            if "TEXCOORD_0" in prim["attributes"]:
                acc, p = read(prim["attributes"]["TEXCOORD_0"])
                done.append((acc, put(p.tobytes(), 8, 34962), 5126, False, None))
            acc, p = read(prim["indices"])
            done.append((acc, put(p.astype("<u2").tobytes(), None, 34963), 5123, False, None))
    for acc, view, kind, norm, q in done:
        acc.update(bufferView=view, componentType=kind)
        acc.pop("byteOffset", None)
        if norm:
            acc["normalized"] = True
        if q is not None:
            acc["min"], acc["max"] = q.min(0).tolist(), q.max(0).tolist()
    for img in js.get("images", []):
        v = js["bufferViews"][img["bufferView"]]
        img["bufferView"] = put(data[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])
    js["bufferViews"], js["buffers"] = views, [{"byteLength": len(out)}]
    for key in ("extensionsUsed", "extensionsRequired"):
        js[key] = sorted(set(js.get(key, [])) | {"KHR_mesh_quantization"})
    head = json.dumps(js, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    out.extend(b"\0" * (-len(out) % 4))
    with open(path, "wb") as fh:
        fh.write(struct.pack("<4sII", b"glTF", 2, 28 + len(head) + len(out)) + struct.pack("<I4s", len(head), b"JSON") + head + struct.pack("<I4s", len(out), b"BIN\0") + bytes(out))
    print(f"GLB {os.path.getsize(path)} bytes, images", [v["byteLength"] for v in views[-len(js.get("images", [])):]])


def main():
    global HEAD_SCREW
    bpy.ops.wm.read_factory_settings(use_empty=True)
    material("Finish", "a5121f", 0.28, coat=1.0)
    material("Pickguard", "e3efe2", 0.32)
    material("Maple", "ffffff", 0.36, tex=maple_pixels(2048, 512))
    material("Rosewood", "ffffff", 0.46, tex=rosewood_pixels(2048, 512))
    material("Pearl", "eeece4", 0.18)
    material("Metal", "c9ccd1", 0.17, metal=1.0)
    material("Bone", "efe6d0", 0.42)
    material("Black", "0c0c0e", 0.34)
    HEAD_SCREW = screw()
    build_body()
    build_guard(HEAD_SCREW)
    build_neck()
    build_fretboard()
    build_nut()
    build_tuners()
    build_pickups()
    build_bridge()
    build_controls()
    for i, s in enumerate(STRINGS):
        empty("Nut_" + s, STRING[i][0])
        empty("Saddle_" + s, STRING[i][1])
        empty("Tail_" + s, (TAIL_X, STRING[i][1][1], TAIL_Z))
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    total = 0
    for n, o in OBJ.items():
        if o.type == "MESH":
            t = len(o.evaluated_get(dg).data.polygons)
            total += t
            print(f"TRIS {n:20s} {t}")
    print("TRIS total", total)
    check_strings()
    bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_yup=True, export_apply=True, export_animations=False,
                              export_image_format="WEBP", export_image_quality=80, export_cameras=False, export_lights=False)
    pack(OUT)


main()
