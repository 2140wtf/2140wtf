"""Build, animate and export the Mochi hero pet.

Run:
  blender --background --python design/pets/mochi/build_mochi.py -- --render beauty --render sprites --render export

Outputs:
  design/pets/mochi/mochi.blend
  design/pets/mochi/renders/mochi_hero_3q.png
  design/pets/mochi/renders/mochi_front.png
  design/pets/mochi/renders/mochi_hero_3q_left.png
  design/pets/mochi/renders/mochi_avatar_240.png
  design/pets/mochi/renders/mochi_avatar_512.png
  design/pets/mochi/export/mochi.glb
  design/pets/mochi/export/mochi_idle.webp (+ 240 / sheet)
  design/pets/mochi/export/mochi_greet.webp (+ 240 / sheet)
"""
import bpy
import bmesh
import math
import os
import sys
import json
import struct
from mathutils import Vector, Euler, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
RENDERS = os.path.join(HERE, "renders")
EXPORT = os.path.join(HERE, "export")
TEXTURES = os.path.join(HERE, "textures")
FRAMES = "/tmp/opencode/mochi_frames"
os.makedirs(RENDERS, exist_ok=True)
os.makedirs(EXPORT, exist_ok=True)
os.makedirs(TEXTURES, exist_ok=True)
os.makedirs(FRAMES, exist_ok=True)

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
FPS = 24


# ─────────────────────────────────────────────────────────────────────────────
# Scene reset / helpers
# ─────────────────────────────────────────────────────────────────────────────

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def link(obj, collection_name="Mochi"):
    coll = bpy.data.collections.get(collection_name)
    if coll is None:
        coll = bpy.data.collections.new(collection_name)
        bpy.context.scene.collection.children.link(coll)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    coll.objects.link(obj)
    return obj


def mat(
    name,
    color,
    roughness=0.45,
    coat=0.0,
    coat_roughness=0.1,
    metallic=0.0,
    subsurface=0.0,
    emission=None,
    emission_strength=0.0,
    sheen=0.0,
):
    m = bpy.data.materials.get(name)
    if m is not None:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if "Subsurface Weight" in bsdf.inputs:
        bsdf.inputs["Subsurface Weight"].default_value = subsurface
        bsdf.inputs["Subsurface Radius"].default_value = (1.0, 0.45, 0.25)
        bsdf.inputs["Subsurface Scale"].default_value = 0.12
    if "Sheen Weight" in bsdf.inputs:
        bsdf.inputs["Sheen Weight"].default_value = sheen
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return m


def add_fabric_grain(material, scale=130.0, strength=0.12, distance=0.008):
    """Subtle felt/soft-touch micro-grain so surfaces read matte, not molded plastic."""
    nt = material.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None or nt.nodes.get("FabricGrainNoise") is not None:
        return
    coord = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.name = "FabricGrainNoise"
    noise.noise_dimensions = "3D"
    if "Scale" in noise.inputs:
        noise.inputs["Scale"].default_value = scale
    if "Detail" in noise.inputs:
        noise.inputs["Detail"].default_value = 3.0
    if "Roughness" in noise.inputs:
        noise.inputs["Roughness"].default_value = 0.55
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = strength
    bump.inputs["Distance"].default_value = distance
    nt.links.new(coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])


def gradient_mat(name, image, roughness=0.4, coat=0.25):
    """Image-backed vertical gradient material (exports cleanly to glTF)."""
    m = bpy.data.materials.get(name)
    if m is not None:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.12
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.extension = "EXTEND"
    tex.interpolation = "Linear"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return m


def make_gradient_image(name, stops, height=128):
    """Create a packed vertical gradient PNG (linear stops, bottom -> top)."""
    width = 2

    def sample(t):
        for (p0, c0), (p1, c1) in zip(stops[:-1], stops[1:]):
            if p0 <= t <= p1:
                f = 0.0 if p1 == p0 else (t - p0) / (p1 - p0)
                return tuple(c0[i] * (1 - f) + c1[i] * f for i in range(3))
        return stops[-1][1]

    img = bpy.data.images.new(name, width=width, height=height, alpha=False)
    pixels = []
    for y in range(height):
        t = y / (height - 1)
        r, g, b = sample(t)
        for _ in range(width):
            pixels.extend([r, g, b, 1.0])
    img.pixels.foreach_set(pixels)
    img.filepath_raw = os.path.join(TEXTURES, f"{name}.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def add_vertical_uv(obj):
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    zs = [v.co.z for v in mesh.vertices]
    minz, maxz = min(zs), max(zs)
    span = max(maxz - minz, 1e-6)
    uv = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            vi = mesh.loops[li].vertex_index
            z = mesh.vertices[vi].co.z
            uv[li].uv = (0.5, 1.0 - (z - minz) / span)


def uv_sphere(name, loc, scale, rot=(0, 0, 0), material=None, segments=48, rings=24):
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=segments, ring_count=rings, radius=1.0, location=loc, rotation=rot
    )
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    if material is not None:
        obj.data.materials.append(material)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def join_objects(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    obj = bpy.context.object
    obj.name = name
    obj.select_set(False)
    return obj


def remesh_smooth(obj, voxel=0.027, smooth_iters=8, smooth_factor=0.65):
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new("VoxelRemesh", "REMESH")
    mod.mode = "VOXEL"
    mod.voxel_size = voxel
    mod.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=mod.name)

    mod = obj.modifiers.new("Smooth", "SMOOTH")
    mod.factor = smooth_factor
    mod.iterations = smooth_iters
    bpy.ops.object.modifier_apply(modifier=mod.name)

    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def make_lathe(name, profile, segments=48, y_scale=1.0, material=None):
    """Closed surface of revolution around local Z. profile = [(z, radius), ...]."""
    bm = bmesh.new()
    rings = []
    for z, r in profile:
        ring = []
        for i in range(segments):
            a = 2 * math.pi * i / segments
            ring.append(bm.verts.new((math.cos(a) * r, math.sin(a) * r * y_scale, z)))
        rings.append(ring)
    for a, b in zip(rings[:-1], rings[1:]):
        for i in range(segments):
            j = (i + 1) % segments
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bm.normal_update()
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def curve_tube(name, points, radius=0.012, material=None):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = radius
    curve.bevel_resolution = 4
    curve.use_fill_caps = True
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for bp, co in zip(spline.bezier_points, points):
        bp.co = co
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.select_set(False)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def point_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def make_star(name, outer=0.1, inner=0.04, points=4, thickness=0.02, material=None):
    bm = bmesh.new()
    verts = []
    for i in range(points * 2):
        a = math.pi / 2 + i * math.pi / points
        r = outer if i % 2 == 0 else inner
        verts.append(bm.verts.new((math.cos(a) * r, math.sin(a) * r, 0)))
    face = bm.faces.new(verts)
    bm.normal_update()
    ret = bmesh.ops.extrude_face_region(bm, geom=[face])
    extruded = [e for e in ret["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=extruded, vec=(0, 0, thickness))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    bevel = obj.modifiers.new("Bevel", "BEVEL")
    bevel.width = 0.008
    bevel.segments = 2
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    return obj


def make_empty(name, world_loc, parent=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "PLAIN_AXES"
    e.empty_display_size = 0.15
    link(e)
    e.location = world_loc
    if parent is not None:
        bpy.context.view_layer.update()
        e.parent = parent
        e.matrix_parent_inverse = parent.matrix_world.inverted()
    bpy.context.view_layer.update()
    return e


def set_parent_keep(obj, parent):
    bpy.context.view_layer.update()
    world = obj.matrix_world.copy()
    obj.parent = parent
    obj.matrix_parent_inverse = Matrix.Identity(4)
    obj.matrix_world = world
    bpy.context.view_layer.update()


# ─────────────────────────────────────────────────────────────────────────────
# Palette (sRGB hex -> linear)
# ─────────────────────────────────────────────────────────────────────────────

reset_scene()


def _srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hexc(h):
    h = h.lstrip("#")
    return tuple(_srgb_to_lin(int(h[i : i + 2], 16) / 255.0) for i in (0, 2, 4))


# Two-color mascot system: Nostr purple + Bitcoin orange (neutrals only for eyes/shine).
# Refined "field companion" palette: matte/satin surfaces, no glossy toy plastic.
PURPLE = hexc("#8B5CF6")         # body: Nostr purple
PLUM = hexc("#2E1065")           # deep plum markings / collar / linework
VIOLET = hexc("#5B21B6")         # shade accent
LILAC = hexc("#C4B5FD")          # eye gradient / stage light
INNER_ORANGE = hexc("#FF9E4A")   # inner ear
ORANGE = hexc("#F7931A")         # Bitcoin orange
AMBER = hexc("#FBBF24")          # iris / tail tip
BURNT = hexc("#C2410C")          # iris / tail base
INDIGO = hexc("#1E1B4B")         # deep indigo eye rim
WHITE = hexc("#FFFDF8")

M_FUR = mat("Fur.Purple", PURPLE, roughness=0.58, coat=0.04, coat_roughness=0.35, subsurface=0.03, sheen=0.38)
M_PLUM = mat("Fur.Plum", PLUM, roughness=0.55, coat=0.03, coat_roughness=0.4, sheen=0.28)
M_EAR = mat("Fur.InnerOrange", INNER_ORANGE, roughness=0.55, coat=0.02, sheen=0.2)
M_NOSE = mat("Face.Plum", PLUM, roughness=0.42, coat=0.18, coat_roughness=0.25)
M_EYE = mat("Eye.Outer", INDIGO, roughness=0.18, coat=0.35, coat_roughness=0.12)
IMG_IRIS = make_gradient_image(
    "Eye_Iris",
    [(0.12, BURNT), (0.5, ORANGE), (1.0, AMBER)],
)
M_IRIS = gradient_mat("Eye.Iris", IMG_IRIS, roughness=0.22, coat=0.25)
M_PUPIL = mat("Eye.Pupil", hexc("#120A2A"), roughness=0.12, coat=0.4)
M_SHINE = mat("Eye.Shine", WHITE, roughness=0.25, coat=0.05, emission=(1, 1, 1), emission_strength=0.85)
IMG_EAR = make_gradient_image(
    "Ear_Purple",
    [(0.0, PURPLE), (0.62, hexc("#5B2FC7")), (1.0, PLUM)],
)
M_EAR_OUTER = gradient_mat("Ear.Purple", IMG_EAR, roughness=0.56, coat=0.04)
IMG_TAIL = make_gradient_image(
    "Tail_Bitcoin",
    [(0.0, BURNT), (0.3, ORANGE), (0.68, hexc("#FFB347")), (1.0, hexc("#FFD98A"))],
)
M_TAIL = gradient_mat("Tail.Bitcoin", IMG_TAIL, roughness=0.5, coat=0.05)
M_COLLAR = mat("Collar.Plum", PLUM, roughness=0.62, coat=0.02, sheen=0.5)
M_GOLD = mat("Charm.BrushedOrange", ORANGE, roughness=0.34, metallic=0.85, coat=0.05)
M_BRONZE = mat("Charm.GlyphPlum", PLUM, roughness=0.42, metallic=0.25)
M_STAGE = mat("Stage.Lavender", hexc("#B8A7F5"), roughness=0.62, coat=0.03)
M_STAGE_BASE = mat("Stage.DeepViolet", hexc("#35217E"), roughness=0.66)
M_BACKDROP = mat("Stage.Backdrop", hexc("#1E1738"), roughness=0.95)
M_SPARKLE = mat("FX.Sparkle", ORANGE, roughness=0.3, metallic=0.4, emission=ORANGE, emission_strength=1.6)
M_TRIM = mat("Stage.Trim", ORANGE, roughness=0.35, metallic=0.6, emission=ORANGE, emission_strength=0.5)

for _m, _s, _st in (
    (M_FUR, 150.0, 0.14),
    (M_PLUM, 140.0, 0.11),
    (M_EAR, 120.0, 0.08),
    (M_EAR_OUTER, 145.0, 0.10),
    (M_TAIL, 120.0, 0.10),
):
    add_fabric_grain(_m, scale=_s, strength=_st, distance=0.007)


# ─────────────────────────────────────────────────────────────────────────────
# Build the creature
# ─────────────────────────────────────────────────────────────────────────────

HEAD_PIVOT = Vector((0.0, 0.0, 1.06))
EYE_X, EYE_Y, EYE_Z = 0.275, -0.565, 1.475
EAR_BASE = {"L": Vector((-0.42, 0.04, 1.86)), "R": Vector((0.42, 0.04, 1.86))}
TAIL_BASE = Vector((0.15, 0.31, 0.38))


def build_mochi():
    rig = {}

    # ── Body: torso + belly + arm nubs + feet (separate from head so it can squash) ──
    body_parts = [
        uv_sphere("p_body", (0, 0.02, 0.72), (0.60, 0.52, 0.62)),
        uv_sphere("p_belly", (0, -0.01, 0.53), (0.64, 0.53, 0.47)),
        uv_sphere("p_armL", (-0.60, -0.07, 0.76), (0.15, 0.16, 0.26), rot=(0, 0.34, 0)),
        uv_sphere("p_armR", (0.60, -0.07, 0.76), (0.15, 0.16, 0.26), rot=(0, -0.34, 0)),
        uv_sphere("p_footL", (-0.28, -0.24, 0.13), (0.21, 0.30, 0.13)),
        uv_sphere("p_footR", (0.28, -0.24, 0.13), (0.21, 0.30, 0.13)),
    ]
    body = join_objects(body_parts, "Mochi_Body")
    remesh_smooth(body, voxel=0.025, smooth_iters=8, smooth_factor=0.65)
    body.data.materials.append(M_FUR)
    link(body)
    rig["body"] = body

    # Dark plum sock/glove caps as separate smooth pieces (clean color-block seam).
    rig["paws"] = []
    for side, sx in (("L", -1), ("R", 1)):
        paw = uv_sphere(
            f"Mochi_Paw.{side}", (sx * 0.28, -0.24, 0.13),
            (0.218, 0.31, 0.142), material=M_PLUM,
        )
        link(paw)
        set_parent_keep(paw, body)
        rig["paws"].append(paw)

        cap = uv_sphere(
            f"Mochi_ArmCap.{side}", (sx * 0.648, -0.07, 0.612),
            (0.154, 0.166, 0.145), rot=(0, -sx * 0.34, 0), material=M_PLUM,
        )
        link(cap)
        set_parent_keep(cap, body)
        rig["paws"].append(cap)

    # ── Head: sculpted head + tuft (separate from body, pivots at neck) ──
    head_parts = [
        uv_sphere("p_head", (0, 0.0, 1.45), (0.75, 0.66, 0.60)),
        uv_sphere("p_tuft1", (0.04, -0.06, 1.98), (0.11, 0.09, 0.11), rot=(0, 0.25, 0)),
        uv_sphere("p_tuft2", (-0.06, -0.04, 1.99), (0.085, 0.075, 0.095), rot=(0, -0.35, 0)),
    ]
    head = join_objects(head_parts, "Mochi_Head")
    remesh_smooth(head, voxel=0.024, smooth_iters=8, smooth_factor=0.65)
    head.data.materials.append(M_FUR)
    link(head)
    rig["head"] = head

    # Pivot hierarchy
    head_pivot = make_empty("HeadPivot", HEAD_PIVOT, parent=body)
    set_parent_keep(head, head_pivot)
    rig["head_pivot"] = head_pivot

    # ── Ears (lathe, purple gradient to deep plum tips) with their own pivots ──
    ear_profile = [
        (0.00, 0.20),
        (0.05, 0.225),
        (0.16, 0.22),
        (0.30, 0.195),
        (0.44, 0.15),
        (0.56, 0.098),
        (0.66, 0.052),
        (0.735, 0.02),
        (0.77, 0.004),
    ]
    rig["ears"] = {}
    for side, sx in (("L", -1), ("R", 1)):
        ear = make_lathe(f"Mochi_Ear.{side}", ear_profile, segments=48, y_scale=0.58)
        add_vertical_uv(ear)
        ear.data.materials.append(M_EAR_OUTER)
        ear.location = EAR_BASE[side]
        ear.rotation_euler = (0.08, sx * 0.37, sx * -0.08)
        link(ear)

        inner = make_lathe(f"Mochi_EarInner.{side}", ear_profile, segments=48, y_scale=0.58, material=M_EAR)
        inner.scale = (0.60, 0.60, 0.72)
        rot = Euler((0.08, sx * 0.37, sx * -0.08))
        inner.location = EAR_BASE[side] + rot.to_matrix() @ Vector((0, -0.068, 0.05))
        inner.rotation_euler = rot
        link(inner)

        pivot = make_empty(f"EarPivot.{side}", EAR_BASE[side], parent=head_pivot)
        set_parent_keep(ear, pivot)
        set_parent_keep(inner, pivot)
        rig["ears"][side] = {"pivot": pivot, "ear": ear, "inner": inner}

    # ── Tail: long tapered S-curve plume, swings around TAIL_BASE ──
    waypoints = [
        ((0.15, 0.31, 0.38), 0.15),
        ((0.50, 0.43, 0.42), 0.22),
        ((0.86, 0.46, 0.63), 0.252),
        ((1.06, 0.38, 0.96), 0.248),
        ((1.09, 0.29, 1.31), 0.212),
        ((0.99, 0.22, 1.62), 0.158),
        ((0.82, 0.18, 1.86), 0.098),
        ((0.64, 0.16, 1.98), 0.044),
    ]
    pts = [Vector(p) for p, _ in waypoints]
    radii = [r for _, r in waypoints]

    def catmull(p0, p1, p2, p3, t):
        t2, t3 = t * t, t * t * t
        return 0.5 * (
            (2 * p1)
            + (-p0 + p2) * t
            + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
            + (-p0 + 3 * p1 - 3 * p2 + p3) * t3
        )

    tail_parts = []
    samples_per_seg = 6
    idx = 0
    for seg in range(len(pts) - 1):
        p0 = pts[max(seg - 1, 0)]
        p1 = pts[seg]
        p2 = pts[seg + 1]
        p3 = pts[min(seg + 2, len(pts) - 1)]
        for j in range(samples_per_seg):
            if seg > 0 and j == 0:
                continue
            t = j / samples_per_seg
            co = catmull(p0, p1, p2, p3, t)
            r = radii[seg] * (1 - t) + radii[seg + 1] * t
            tail_parts.append(uv_sphere(f"p_tail{idx}", co, (r, r * 0.94, r), segments=24, rings=12))
            idx += 1
    tail_parts.append(uv_sphere(f"p_tail{idx}", pts[-1], (radii[-1],) * 3, segments=24, rings=12))
    tail = join_objects(tail_parts, "Mochi_Tail")
    remesh_smooth(tail, voxel=0.022, smooth_iters=12, smooth_factor=0.7)
    add_vertical_uv(tail)
    tail.data.materials.append(M_TAIL)
    link(tail)
    tail_pivot = make_empty("TailPivot", TAIL_BASE, parent=body)
    set_parent_keep(tail, tail_pivot)
    rig["tail"] = tail
    rig["tail_pivot"] = tail_pivot

    # ── Eyes: smaller, sharper, amber irises with slim cat pupils ──
    rig["eyes"] = {}
    for side, sx in (("L", -1), ("R", 1)):
        ex = sx * EYE_X
        ez = EYE_Z
        outer = uv_sphere(f"Mochi_EyeOuter.{side}", (ex, EYE_Y, ez), (0.150, 0.085, 0.185), material=M_EYE)
        iris = uv_sphere(f"Mochi_Iris.{side}", (ex, -0.603, ez - 0.004), (0.108, 0.062, 0.143))
        add_vertical_uv(iris)
        iris.data.materials.append(M_IRIS)
        pupil = uv_sphere(f"Mochi_Pupil.{side}", (ex, -0.632, ez - 0.004), (0.046, 0.040, 0.106), material=M_PUPIL)
        h1 = uv_sphere(
            f"Mochi_EyeShine1.{side}", (ex - sx * 0.006 - 0.040, -0.672, ez + 0.055),
            (0.030, 0.014, 0.040), material=M_SHINE,
        )
        h2 = uv_sphere(
            f"Mochi_EyeShine2.{side}", (ex + 0.038, -0.676, ez - 0.055),
            (0.015, 0.010, 0.020), material=M_SHINE,
        )
        parts = [outer, iris, pupil, h1, h2]
        pivot = make_empty(f"EyePivot.{side}", (ex, EYE_Y, ez), parent=head_pivot)
        for o in parts:
            link(o)
            set_parent_keep(o, pivot)
        rig["eyes"][side] = {"pivot": pivot, "parts": parts}

    # ── Face details, parented to the head ──
    face_objs = []
    face_objs.append(uv_sphere("Mochi_Nose", (0, -0.665, 1.265), (0.056, 0.040, 0.044), material=M_NOSE, segments=32, rings=16))
    face_objs.append(curve_tube(
        "Mochi_MouthStem",
        [(0, -0.647, 1.228), (0, -0.640, 1.195), (0, -0.628, 1.170)],
        radius=0.0095, material=M_NOSE,
    ))
    for side, sx in (("L", -1), ("R", 1)):
        pts_m = [
            (0, -0.628, 1.170),
            (sx * 0.036, -0.616, 1.150),
            (sx * 0.085, -0.598, 1.142),
            (sx * 0.128, -0.578, 1.158),
        ]
        face_objs.append(curve_tube(f"Mochi_Mouth.{side}", pts_m, radius=0.010, material=M_NOSE))
    gem = make_star("Mochi_BrowGem", outer=0.060, inner=0.024, points=4, thickness=0.012, material=M_GOLD)
    gem.location = (0.0, -0.515, 1.845)
    gem.rotation_euler = (math.radians(70), 0, math.radians(45))
    face_objs.append(gem)
    for o in face_objs:
        link(o)
        set_parent_keep(o, head_pivot)

    # ── Collar + brushed orange tag (rides on the body) ──
    body_objs = []
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.485, minor_radius=0.038, major_segments=64, minor_segments=16,
        location=(0, 0, 1.02),
    )
    collar = bpy.context.object
    collar.name = "Mochi_Collar"
    collar.scale = (0.95, 0.87, 1.0)
    collar.data.materials.append(M_COLLAR)
    for p in collar.data.polygons:
        p.use_smooth = True
    body_objs.append(collar)

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=48, radius=0.078, depth=0.026, location=(0, -0.455, 0.982),
        rotation=(math.pi / 2, 0, 0),
    )
    coin = bpy.context.object
    coin.name = "Mochi_Coin"
    coin.data.materials.append(M_GOLD)
    bevel = coin.modifiers.new("Bevel", "BEVEL")
    bevel.width = 0.009
    bevel.segments = 3
    bpy.context.view_layer.objects.active = coin
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    for p in coin.data.polygons:
        p.use_smooth = True
    body_objs.append(coin)

    font_path = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    curve = bpy.data.curves.new("Mochi_CoinGlyph", "FONT")
    curve.body = "B"
    curve.font = bpy.data.fonts.load(font_path)
    curve.size = 0.095
    curve.extrude = 0.005
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    glyph = bpy.data.objects.new("Mochi_CoinGlyph", curve)
    bpy.context.collection.objects.link(glyph)
    glyph.location = (0, -0.473, 0.982)
    glyph.rotation_euler = (math.pi / 2, 0, 0)
    glyph.data.materials.append(M_BRONZE)
    bpy.context.view_layer.objects.active = glyph
    glyph.select_set(True)
    bpy.ops.object.convert(target="MESH")
    glyph = bpy.context.object
    glyph.select_set(False)
    body_objs.append(glyph)

    for o in body_objs:
        link(o)
        set_parent_keep(o, body)

    return rig


# ─────────────────────────────────────────────────────────────────────────────
# Stage / set dressing
# ─────────────────────────────────────────────────────────────────────────────

def build_stage():
    bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=1.55, depth=0.14, location=(0, 0, -0.07))
    top = bpy.context.object
    top.name = "Stage_Top"
    top.data.materials.append(M_STAGE)
    bevel = top.modifiers.new("Bevel", "BEVEL")
    bevel.width = 0.045
    bevel.segments = 5
    bpy.context.view_layer.objects.active = top
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    for p in top.data.polygons:
        p.use_smooth = True
    link(top, "Stage")

    bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=1.69, depth=0.16, location=(0, 0, -0.22))
    base = bpy.context.object
    base.name = "Stage_Base"
    base.data.materials.append(M_STAGE_BASE)
    bevel = base.modifiers.new("Bevel", "BEVEL")
    bevel.width = 0.045
    bevel.segments = 5
    bpy.context.view_layer.objects.active = base
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    for p in base.data.polygons:
        p.use_smooth = True
    link(base, "Stage")

    # seamless cyclorama floor + curved wall
    bm = bmesh.new()
    profile = [(-8.0, -0.36), (-4.0, -0.36), (0.0, -0.36), (2.6, -0.36)]
    radius = 1.6
    for i in range(1, 13):
        a = (math.pi / 2) * i / 12
        profile.append((2.6 + math.sin(a) * radius, -0.36 + (1 - math.cos(a)) * radius))
    profile.append((2.6 + radius, 6.0))
    half_w = 14.0
    verts = []
    for y, z in profile:
        verts.append(bm.verts.new((-half_w, y, z)))
        verts.append(bm.verts.new((half_w, y, z)))
    for i in range(len(profile) - 1):
        a = i * 2
        bm.faces.new((verts[a], verts[a + 1], verts[a + 3], verts[a + 2]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Backdrop")
    bm.to_mesh(mesh)
    bm.free()
    backdrop = bpy.data.objects.new("Backdrop", mesh)
    bpy.context.collection.objects.link(backdrop)
    backdrop.data.materials.append(M_BACKDROP)
    link(backdrop, "Stage")

    sparkles = [
        ((-1.18, -0.25, 2.00), 0.075, 0.5),
        ((1.42, -0.05, 2.28), 0.055, 0.35),
        ((1.50, -0.45, 0.76), 0.045, 0.15),
    ]
    for i, (loc, size, tilt) in enumerate(sparkles):
        s = make_star(f"Sparkle_{i}", outer=size, inner=size * 0.24, points=4, thickness=size * 0.18, material=M_SPARKLE)
        s.location = loc
        s.rotation_euler = (math.radians(70), tilt, math.radians(20 + i * 35))
        link(s, "Stage")

    # Glowing orange trim ring around the floating podium base
    bpy.ops.mesh.primitive_torus_add(
        major_radius=1.695, minor_radius=0.016, major_segments=128, minor_segments=12,
        location=(0, 0, -0.150),
    )
    trim = bpy.context.object
    trim.name = "Stage_Trim"
    trim.data.materials.append(M_TRIM)
    for p in trim.data.polygons:
        p.use_smooth = True
    link(trim, "Stage")


# ─────────────────────────────────────────────────────────────────────────────
# Lighting / cameras / render
# ─────────────────────────────────────────────────────────────────────────────

def add_area(name, loc, target, energy, color, size):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.color = color
    data.shape = "DISK"
    data.size = size
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    point_at(obj, target)
    link(obj, "Lights")
    return obj


def build_lighting():
    world = bpy.data.worlds.new("World")
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.045, 0.03, 0.11, 1.0)
    bg.inputs["Strength"].default_value = 0.6

    add_area("Key", (-3.6, -4.6, 5.2), (0, 0, 1.25), 540, (1.0, 0.94, 0.86), 4.2)
    add_area("Fill", (4.8, -3.2, 2.6), (0, 0, 1.15), 115, (0.80, 0.78, 1.0), 5.0)
    add_area("Rim", (1.8, 4.0, 4.4), (0, 0, 1.35), 700, (1.0, 0.62, 0.30), 3.2)
    add_area("RimCool", (-3.8, 2.4, 3.0), (0, 0, 1.3), 260, (0.68, 0.52, 1.0), 3.0)
    add_area("Bounce", (0.0, -4.0, 0.6), (0, 0, 0.8), 40, (1.0, 0.60, 0.34), 3.0)


def build_camera():
    cam_data = bpy.data.cameras.new("Camera")
    cam_data.lens = 70
    cam_data.sensor_width = 36
    cam_data.dof.use_dof = True
    cam_data.dof.aperture_fstop = 5.6
    cam = bpy.data.objects.new("Camera", cam_data)
    bpy.context.collection.objects.link(cam)
    link(cam, "Camera")
    bpy.context.scene.camera = cam

    focus = bpy.data.objects.new("Focus", None)
    bpy.context.collection.objects.link(focus)
    focus.location = (0, -0.68, 1.38)
    cam_data.dof.focus_object = focus
    link(focus, "Camera")
    return cam, focus


def set_camera(cam, loc, target=(0, 0, 1.18), lens=70):
    cam.location = loc
    cam.data.lens = lens
    point_at(cam, target)


def configure_render(res=1024, samples=64, transparent=False):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = samples
    scene.eevee.use_raytracing = True
    scene.eevee.use_shadows = True
    scene.render.resolution_x = res
    scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = transparent
    scene.render.fps = FPS
    try:
        scene.view_settings.view_transform = "AgX"
    except Exception as exc:
        print("view transform:", exc)
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception as exc:
        print("look:", exc)
    scene.view_settings.exposure = 0.15


def render_to(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print("RENDERED", path)


def render_views(cam, focus):
    configure_render(1024, 96)
    cam.data.dof.use_dof = True
    set_camera(cam, (3.9, -7.1, 2.8), (0, 0, 1.18), 70)
    render_to(os.path.join(RENDERS, "mochi_hero_3q.png"))

    set_camera(cam, (0, -8.9, 2.0), (0, 0, 1.20), 70)
    render_to(os.path.join(RENDERS, "mochi_front.png"))

    set_camera(cam, (-3.9, -7.1, 2.8), (0, 0, 1.18), 70)
    render_to(os.path.join(RENDERS, "mochi_hero_3q_left.png"))


# ─────────────────────────────────────────────────────────────────────────────
# Animation clips
# ─────────────────────────────────────────────────────────────────────────────

ANIMATED = ("body", "head_pivot", "tail_pivot", "earL", "earR", "eyeL", "eyeR")


def get_animated(rig):
    return {
        "body": rig["body"],
        "head_pivot": rig["head_pivot"],
        "tail_pivot": rig["tail_pivot"],
        "earL": rig["ears"]["L"]["pivot"],
        "earR": rig["ears"]["R"]["pivot"],
        "eyeL": rig["eyes"]["L"]["pivot"],
        "eyeR": rig["eyes"]["R"]["pivot"],
    }


def base_pose(objs):
    """Reset transforms without touching NLA tracks/actions."""
    for key, o in objs.items():
        o.rotation_mode = "XYZ"
        o.rotation_euler = (0, 0, 0)
        o.scale = (1, 1, 1)
        if key == "body":
            o.location = (0, 0, 0)
        if o.animation_data:
            o.animation_data.action = None


def begin_clip(objs, clip_name):
    base_pose(objs)
    actions = {}
    for key, o in objs.items():
        act = bpy.data.actions.new(f"Mochi_{clip_name}_{key}")
        o.animation_data_create()
        o.animation_data.action = act
        actions[key] = act
    return actions


def finish_clip(objs, actions, clip_name, frame_end):
    for key, o in objs.items():
        ad = o.animation_data
        act = actions[key]
        # rename the slot so all viewers see the same clip name
        ad.action = None
        track = ad.nla_tracks.new()
        track.name = clip_name
        strip = track.strips.new(clip_name, 1, act)
        strip.action_frame_start = 1
        strip.action_frame_end = frame_end
        strip.frame_start = 1
        strip.frame_end = frame_end
        track.mute = True
    base_pose(objs)
    bpy.context.scene.frame_set(1)


def pulse(x, center, width):
    """Smooth bell 0..1 centered at center."""
    d = (x - center) / width
    if abs(d) >= 1:
        return 0.0
    return 0.5 * (1 + math.cos(math.pi * d))


def animate_idle(objs, frames=36):
    actions = begin_clip(objs, "Idle")
    for f in range(1, frames + 1):
        t = (f - 1) / frames
        w = 2 * math.pi * t

        body = objs["body"]
        breathe = math.sin(w)
        body.scale = (1 - 0.010 * breathe, 1 - 0.010 * breathe, 1 + 0.016 * breathe)
        body.location = (0, 0, 0.012 * math.sin(w + 0.4))
        body.rotation_euler = (0.0, 0.012 * math.sin(w + 0.8), 0.0)
        body.keyframe_insert("scale", frame=f)
        body.keyframe_insert("location", frame=f)
        body.keyframe_insert("rotation_euler", frame=f)

        hp = objs["head_pivot"]
        hp.rotation_euler = (
            0.022 * math.sin(2 * w + 0.3),   # nod
            0.030 * math.sin(w + 1.1),       # cute tilt
            0.050 * math.sin(w + 0.2),       # look side to side
        )
        hp.keyframe_insert("rotation_euler", frame=f)

        tp = objs["tail_pivot"]
        tp.rotation_euler = (
            0.035 * math.sin(2 * w + 0.6),
            0.04 * math.sin(w + 0.4),
            0.16 * math.sin(w),
        )
        tp.keyframe_insert("rotation_euler", frame=f)

        # ear twitches — distinct little flicks
        epL = objs["earL"]
        epR = objs["earR"]
        flickL = pulse(t, 0.27, 0.085)
        flickR = pulse(t, 0.62, 0.085)
        epL.rotation_euler = (
            0.10 * flickL + 0.02 * math.sin(2 * w),
            0.0,
            0.22 * flickL + 0.015 * math.sin(w + 0.5),
        )
        epR.rotation_euler = (
            0.10 * flickR + 0.02 * math.sin(2 * w + 0.7),
            0.0,
            -0.22 * flickR + 0.015 * math.sin(w + 1.0),
        )
        epL.keyframe_insert("rotation_euler", frame=f)
        epR.keyframe_insert("rotation_euler", frame=f)

        # blink at t≈0.58
        blink = pulse(t, 0.58, 0.055)
        eye_scale = max(0.08, 1.0 - 0.92 * blink)
        for eye in (objs["eyeL"], objs["eyeR"]):
            eye.scale = (1, 1, eye_scale)
            eye.keyframe_insert("scale", frame=f)

    finish_clip(objs, actions, "Idle", frames)
    return "Idle", frames


def animate_greet(objs, frames=24):
    actions = begin_clip(objs, "Greet")
    for f in range(1, frames + 1):
        t = (f - 1) / frames
        w = 2 * math.pi * t

        # one cheerful hop with anticipation and landing squash
        # hop height envelope
        hop = 0.0
        if 0.14 <= t < 0.50:
            u = (t - 0.14) / 0.36
            hop = math.sin(math.pi * u)
        hop2 = 0.0
        if 0.60 <= t < 0.78:
            u = (t - 0.60) / 0.18
            hop2 = 0.30 * math.sin(math.pi * u)
        height = 0.24 * hop + 0.08 * hop2
        # squash/stretch
        squash = 0.0
        squash += -0.075 * pulse(t, 0.09, 0.07)   # anticipation
        squash += 0.05 * pulse(t, 0.30, 0.12)     # stretch in air
        squash += -0.085 * pulse(t, 0.53, 0.075)  # landing
        squash += 0.03 * pulse(t, 0.69, 0.06)
        squash += -0.04 * pulse(t, 0.82, 0.06)

        body = objs["body"]
        body.location = (0.0, 0.0, height)
        body.scale = (1 - squash * 0.55, 1 - squash * 0.55, 1 + squash)
        body.rotation_euler = (0.0, 0.10 * math.sin(2 * w) * (0.4 + hop), 0.07 * math.sin(w))
        body.keyframe_insert("location", frame=f)
        body.keyframe_insert("scale", frame=f)
        body.keyframe_insert("rotation_euler", frame=f)

        hp = objs["head_pivot"]
        hp.rotation_euler = (
            -0.10 * height / 0.24 + 0.03 * math.sin(2 * w),
            0.13 * math.sin(w + 0.2),
            0.10 * math.sin(w),
        )
        hp.keyframe_insert("rotation_euler", frame=f)

        tp = objs["tail_pivot"]
        tp.rotation_euler = (
            0.05 * math.sin(2 * w),
            0.06 * math.sin(w),
            0.34 * math.sin(3 * w),
        )
        tp.keyframe_insert("rotation_euler", frame=f)

        # ears perk up and bounce
        for side, sign in (("earL", 1), ("earR", -1)):
            ep = objs[side]
            perk = 0.10 * (0.5 + 0.5 * math.sin(2 * w + (0.0 if sign > 0 else 0.5)))
            ep.rotation_euler = (
                0.08 * perk + 0.03 * math.sin(2 * w),
                0.0,
                sign * (0.16 * perk + 0.04 * math.sin(2 * w)),
            )
            ep.keyframe_insert("rotation_euler", frame=f)

        # happy squint + a little blink mid-greet
        squint = 0.62 + 0.06 * math.sin(w)
        blink = pulse(t, 0.64, 0.075)
        eye_z = max(0.08, squint * (1.0 - 0.92 * blink))
        for eye in (objs["eyeL"], objs["eyeR"]):
            eye.scale = (1, 1, eye_z)
            eye.keyframe_insert("scale", frame=f)

    finish_clip(objs, actions, "Greet", frames)
    return "Greet", frames


def render_sprite_clip(rig, cam, clip, frames, cam_loc, cam_target, lens=80, res=512, samples=24):
    """Render transparent frames for one clip into FRAMES/<clip>/."""
    out_dir = os.path.join(FRAMES, clip)
    os.makedirs(out_dir, exist_ok=True)

    stage = bpy.data.collections.get("Stage")
    if stage:
        stage.hide_render = True
    bpy.context.scene.render.film_transparent = True
    configure_render(res, samples, transparent=True)
    cam.data.dof.use_dof = False
    set_camera(cam, cam_loc, cam_target, lens)

    objs = get_animated(rig)
    # Assign existing clip action as active by pulling it back from NLA
    actions = {}
    for key, o in objs.items():
        ad = o.animation_data_create()
        act = bpy.data.actions.get(f"Mochi_{clip}_{key}")
        actions[key] = act
        ad.action = act
        if act and len(act.slots):
            ad.action_slot = act.slots[0]

    for f in range(1, frames + 1):
        bpy.context.scene.frame_set(f)
        path = os.path.join(out_dir, f"{clip}_{f:03d}.png")
        render_to(path)

    base_pose(objs)
    if stage:
        stage.hide_render = False
    return out_dir


# ─────────────────────────────────────────────────────────────────────────────
# Export helpers
# ─────────────────────────────────────────────────────────────────────────────

def export_glb(rig):
    # Reset active actions; NLA tracks carry the clips.
    objs = get_animated(rig)
    base_pose(objs)
    bpy.context.scene.frame_set(1)
    for o in objs.values():
        if o.animation_data:
            o.animation_data.action = None

    # Select all Mochi-collection objects (meshes + empties)
    bpy.ops.object.select_all(action="DESELECT")
    coll = bpy.data.collections.get("Mochi")
    all_objs = list(coll.all_objects)
    for o in all_objs:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = rig["body"]

    path = os.path.join(EXPORT, "mochi.glb")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips=True,
        export_apply=False,
        export_yup=True,
        export_extras=True,
    )
    print("EXPORTED", path, os.path.getsize(path))
    return path


def verify_glb(path):
    with open(path, "rb") as fh:
        magic, version, length = struct.unpack("<4sII", fh.read(12))
        chunk_len, chunk_type = struct.unpack("<II", fh.read(8))
        data = json.loads(fh.read(chunk_len))
    anims = [a.get("name") for a in data.get("animations", [])]
    nodes = len(data.get("nodes", []))
    meshes = len(data.get("meshes", []))
    print("GLB_VERIFY", {"animations": anims, "nodes": nodes, "meshes": meshes, "version": version})
    return anims


def package_webps():
    from PIL import Image
    import glob

    for clip, cols, frames in (("idle", 6, 36), ("greet", 6, 24)):
        src_dir = os.path.join(FRAMES, clip)
        paths = sorted(glob.glob(os.path.join(src_dir, f"{clip}_*.png")))
        if len(paths) != frames:
            print("WARN missing frames", clip, len(paths), frames)
            continue
        imgs = [Image.open(p).convert("RGBA") for p in paths]
        # animated 512 webp
        out512 = os.path.join(EXPORT, f"mochi_{clip}.webp")
        imgs[0].save(out512, save_all=True, append_images=imgs[1:], duration=round(1000 / FPS), loop=0, quality=88, method=4)
        # animated 240 webp (device / small UI)
        imgs240 = [im.resize((240, 240), Image.LANCZOS) for im in imgs]
        out240 = os.path.join(EXPORT, f"mochi_{clip}_240.webp")
        imgs240[0].save(out240, save_all=True, append_images=imgs240[1:], duration=round(1000 / FPS), loop=0, quality=88, method=4)
        # sprite sheet 240 (transparent)
        rows = math.ceil(frames / cols)
        sheet = Image.new("RGBA", (240 * cols, 240 * rows), (0, 0, 0, 0))
        for i, im in enumerate(imgs240):
            sheet.paste(im, ((i % cols) * 240, (i // cols) * 240), im)
        sheet_path = os.path.join(EXPORT, f"mochi_{clip}_sheet_240.webp")
        sheet.save(sheet_path, lossless=False, quality=90, method=6)
        # static pose helpers from frame 1
        imgs[0].save(os.path.join(EXPORT, f"mochi_{clip}_poster.png"))
        print("PACKED", clip, len(imgs), out512, os.path.getsize(out512), out240, os.path.getsize(out240), sheet_path)


def make_avatar():
    from PIL import Image, ImageDraw, ImageFilter
    front = Image.open(os.path.join(RENDERS, "mochi_front.png")).convert("RGBA")
    # crop square around the character (face + body)
    crop = front.crop((190, 160, 834, 804)).resize((512, 512), Image.LANCZOS)
    mask = Image.new("L", (512, 512), 0)
    d = ImageDraw.Draw(mask)
    d.ellipse((6, 6, 506, 506), fill=255)

    # soft gradient background inside the circle
    bg = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    px = bg.load()
    for y in range(512):
        for x in range(512):
            ty = y / 511
            tx = x / 511
            r = int(244 + (255 - 244) * ty)
            g = int(226 + (245 - 226) * ty)
            b = int(198 + (232 - 198) * ty)
            px[x, y] = (r, g, b, 255)
    out = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    out.paste(bg, (0, 0), mask)
    # paste cropped studio image with circular mask
    out.paste(crop, (0, 0), mask)
    # ring
    ring = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    dr = ImageDraw.Draw(ring)
    dr.ellipse((6, 6, 506, 506), outline=(255, 250, 240, 255), width=14)
    dr.ellipse((20, 20, 492, 492), outline=(46, 160, 143, 255), width=6)
    out = Image.alpha_composite(out, ring)
    out.save(os.path.join(RENDERS, "mochi_avatar_512.png"))
    out.resize((240, 240), Image.LANCZOS).save(os.path.join(RENDERS, "mochi_avatar_240.png"))
    print("AVATAR", os.path.join(RENDERS, "mochi_avatar_240.png"))


# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────

def main():
    build_mochi_rig = build_mochi()
    rig = build_mochi_rig
    build_stage()
    build_lighting()
    cam, focus = build_camera()
    configure_render()

    objs = get_animated(rig)
    animate_idle(objs, 36)
    animate_greet(objs, 24)
    base_pose(objs)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, "mochi.blend"))

    if "beauty" in ARGS:
        render_views(cam, focus)

    if "sprites" in ARGS:
        # 3/4 front sprite framing
        render_sprite_clip(rig, cam, "Idle", 36, (1.55, -7.6, 2.15), (0, 0, 1.30), lens=80)
        render_sprite_clip(rig, cam, "Greet", 24, (1.55, -7.6, 2.15), (0, 0, 1.30), lens=80)

    if "export" in ARGS:
        glb = export_glb(rig)
        verify_glb(glb)
        # re-save blend with NLA and default pose
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, "mochi.blend"))

    print("DONE")


if __name__ == "__main__":
    main()
