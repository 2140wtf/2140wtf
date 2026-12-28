"""Build, animate and export Dorian — the second 2140 Pets hero.

Inspired by the classic "green-skinned Bitcoin veteran in a purple pinstripe
suit with wild orange hair" look, translated into the same matte clay / soft-touch
collectible language as Mochi.

Run:
  blender --background --python design/pets/dorian/build_dorian.py -- --render beauty --render sprites --render export
  python3 design/pets/dorian/package_dorian.py
"""
import bpy
import bmesh
import math
import os
import sys
import json
import struct
import random
from mathutils import Vector, Euler, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
RENDERS = os.path.join(HERE, "renders")
EXPORT = os.path.join(HERE, "export")
TEXTURES = os.path.join(HERE, "textures")
FRAMES = "/tmp/opencode/dorian_frames"
os.makedirs(RENDERS, exist_ok=True)
os.makedirs(EXPORT, exist_ok=True)
os.makedirs(TEXTURES, exist_ok=True)
os.makedirs(FRAMES, exist_ok=True)

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
FPS = 24
COLLECTION = "Dorian"


# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def link(obj, collection_name=COLLECTION):
    coll = bpy.data.collections.get(collection_name)
    if coll is None:
        coll = bpy.data.collections.new(collection_name)
        bpy.context.scene.collection.children.link(coll)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    coll.objects.link(obj)
    return obj


def _srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hexc(h):
    h = h.lstrip("#")
    return tuple(_srgb_to_lin(int(h[i : i + 2], 16) / 255.0) for i in (0, 2, 4))


def mat(
    name,
    color,
    roughness=0.5,
    coat=0.0,
    coat_roughness=0.25,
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
        bsdf.inputs["Subsurface Radius"].default_value = (0.55, 0.9, 0.35)
        bsdf.inputs["Subsurface Scale"].default_value = 0.08
    if "Sheen Weight" in bsdf.inputs:
        bsdf.inputs["Sheen Weight"].default_value = sheen
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return m


def add_fabric_grain(material, scale=130.0, strength=0.12, distance=0.006):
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


def uv_sphere(name, loc, scale, rot=(0, 0, 0), material=None, segments=48, rings=24):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, radius=1.0, location=loc, rotation=rot)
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


def remesh_smooth(obj, voxel=0.024, smooth_iters=8, smooth_factor=0.65):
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


def curve_tube(name, points, radius=0.012, material=None, resolution=4, cyclic=False):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = radius
    curve.bevel_resolution = resolution
    curve.use_fill_caps = True
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for bp, co in zip(spline.bezier_points, points):
        bp.co = co
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"
    spline.use_cyclic_u = cyclic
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


def make_prism(name, points_xz, y_center, thickness, material=None, bevel=0.012, bevel_segments=2, uv=False):
    """Extruded flat panel facing -Y. points_xz = [(x, z), ...]."""
    bm = bmesh.new()
    front_y = y_center - thickness / 2
    back_y = y_center + thickness / 2
    front = [bm.verts.new((x, front_y, z)) for x, z in points_xz]
    back = [bm.verts.new((x, back_y, z)) for x, z in points_xz]
    bm.faces.new(front)
    bm.faces.new(list(reversed(back)))
    n = len(points_xz)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((front[i], back[i], back[j], front[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    if bevel > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = bevel_segments
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    for p in obj.data.polygons:
        p.use_smooth = True
    if uv:
        add_planar_uv(obj)
    return obj


def add_planar_uv(obj, su=1.5, sv=1.5, u_mix=0.12):
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            uv[li].uv = ((v.x + v.y * u_mix) * su + 0.37, v.z * sv)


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
            z = mesh.vertices[mesh.loops[li].vertex_index].co.z
            uv[li].uv = (0.5, 1.0 - (z - minz) / span)


def make_pattern_image(name, width, height, pixel_fn):
    img = bpy.data.images.new(name, width=width, height=height, alpha=False)
    pixels = []
    for y in range(height):
        for x in range(width):
            r, g, b = pixel_fn(x, y)
            pixels.extend([r, g, b, 1.0])
    img.pixels.foreach_set(pixels)
    img.filepath_raw = os.path.join(TEXTURES, f"{name}.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def image_mat(name, image, roughness=0.55, coat=0.03, sheen=0.3, metallic=0.0):
    m = bpy.data.materials.get(name)
    if m is not None:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.35
    if "Sheen Weight" in bsdf.inputs:
        bsdf.inputs["Sheen Weight"].default_value = sheen
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.interpolation = "Linear"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return m


def point_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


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


# ─────────────────────────────────────────────────────────────────────────────
# Palette
# ─────────────────────────────────────────────────────────────────────────────

reset_scene()

NOSTR_PURPLE = hexc("#8F1696")   # suit base (reference magenta-purple)
SUIT_STRIPE = hexc("#D4A0EA")    # lilac pinstripe
PLUM = hexc("#2A1650")           # buttons / mouth line / shoe sole
SKIN = hexc("#82C13D")           # lime green skin
SKIN_DARK = hexc("#5E7F36")      # eyelids / nostrils
SKIN_BROW = hexc("#1E3416")      # thick dark green-black brows
LIP = hexc("#7C8C45")            # olive-green sculpted lips (close to skin tone)
HAIR = hexc("#FF6A00")           # electric Bitcoin-orange hair
HAIR_DARK = hexc("#D94412")      # hair depth
ORANGE = hexc("#F7931A")
INDIGO = hexc("#17132B")
SHIRT = hexc("#F6F0E6")
FRAME = hexc("#C9CEDD")
LENS_GLINT = hexc("#DDE8FF")
EYE_WHITE = hexc("#EFE7D8")
EYE_IRIS = hexc("#7A4A24")
EYE_PUPIL = hexc("#130E0D")
TIE_BLACK = hexc("#141019")
SHOE = hexc("#221A36")


class Pal:
    pass


def build_palette():
    # Suit pinstripe texture: fine muted lilac pinstripes on magenta-purple.
    def suit_px(x, y):
        stripe = (x % 12) == 0
        return SUIT_STRIPE if stripe else NOSTR_PURPLE

    img_suit = make_pattern_image("Suit_Pinstripe", 256, 256, suit_px)
    Pal.suit = image_mat("Suit.Pinstripe", img_suit, roughness=0.68, coat=0.015, sheen=0.24)
    add_fabric_grain(Pal.suit, scale=110, strength=0.2, distance=0.007)

    Pal.suit_solid = mat("Suit.PurpleSolid", NOSTR_PURPLE, roughness=0.68, coat=0.015, sheen=0.24)
    add_fabric_grain(Pal.suit_solid, scale=110, strength=0.2, distance=0.007)

    Pal.skin = mat("Skin.Green", SKIN, roughness=0.76, coat=0.0, sheen=0.08, subsurface=0.02)
    add_fabric_grain(Pal.skin, scale=42, strength=0.48, distance=0.010)
    Pal.skin_dark = mat("Skin.GreenShade", SKIN_DARK, roughness=0.76, coat=0.0)
    Pal.wrinkle = mat("Skin.Wrinkle", hexc("#789E43"), roughness=0.78, sheen=0.08)
    Pal.crease = mat("Skin.DeepCrease", hexc("#658A38"), roughness=0.78, sheen=0.06)
    Pal.brow = mat("Face.Brow", SKIN_BROW, roughness=0.68, sheen=0.15)
    Pal.lip = mat("Face.Lip", LIP, roughness=0.58, coat=0.02)
    Pal.mouth = mat("Face.MouthLine", hexc("#2B1D16"), roughness=0.62)
    Pal.hair = mat("Hair.Orange", HAIR, roughness=0.66, coat=0.0, sheen=0.22, emission=hexc("#FF5500"), emission_strength=0.10)
    add_fabric_grain(Pal.hair, scale=52, strength=0.3, distance=0.007)
    Pal.hair_base = mat("Hair.OrangeBase", hexc("#B63A00"), roughness=0.76, sheen=0.14)
    add_fabric_grain(Pal.hair_base, scale=52, strength=0.3, distance=0.007)
    Pal.shirt = mat("Shirt.White", SHIRT, roughness=0.66, coat=0.0, sheen=0.2)
    add_fabric_grain(Pal.shirt, scale=140, strength=0.12, distance=0.004)
    Pal.tie = mat("Tie.Black", TIE_BLACK, roughness=0.34, coat=0.12, sheen=0.3)
    Pal.tie_orange = mat("Tie.Orange", ORANGE, roughness=0.42, coat=0.08)
    Pal.plum = mat("Detail.Plum", PLUM, roughness=0.55, coat=0.05)
    Pal.shoe = mat("Shoe.PlumBlack", SHOE, roughness=0.46, coat=0.08)
    Pal.eye_white = mat("Eye.White", EYE_WHITE, roughness=0.42, coat=0.04)
    Pal.iris = mat("Eye.Iris", EYE_IRIS, roughness=0.3, coat=0.15)
    Pal.pupil = mat("Eye.Pupil", EYE_PUPIL, roughness=0.15, coat=0.25)
    Pal.shine = mat("Eye.Shine", hexc("#FFFDF8"), roughness=0.25, emission=(1, 1, 1), emission_strength=0.75)
    Pal.frame = mat("Glasses.Silver", FRAME, roughness=0.2, metallic=0.92, coat=0.1)
    Pal.lens_glint = mat("Glasses.Glint", LENS_GLINT, roughness=0.15, emission=(0.82, 0.9, 1.0), emission_strength=0.85)
    Pal.stage = mat("Stage.Obsidian", hexc("#171029"), roughness=0.8, coat=0.02)
    Pal.stage_base = mat("Stage.DeepVoid", hexc("#0A0716"), roughness=0.85)
    Pal.backdrop = mat("Stage.Backdrop", hexc("#06050D"), roughness=0.96)
    Pal.trim = mat("Stage.Trim", ORANGE, roughness=0.35, metallic=0.6, emission=ORANGE, emission_strength=0.7)
    Pal.sparkle = mat("FX.Sparkle", ORANGE, roughness=0.3, metallic=0.4, emission=ORANGE, emission_strength=1.6)


# ─────────────────────────────────────────────────────────────────────────────
# Creature
# ─────────────────────────────────────────────────────────────────────────────

def make_loft(name, sections, segments=40, material=None):
    """Smooth lofted body from (z, rx, ry, cy) cross-section rings (fewer lumps, tailored suit)."""
    # Catmull-Rom resample along z for a smooth profile
    zs = [s[0] for s in sections]

    def cr(vals, t):
        # find segment containing t in z
        i = 0
        while i < len(zs) - 2 and t > zs[i + 1]:
            i += 1
        u = (t - zs[i]) / max(zs[i + 1] - zs[i], 1e-6)
        p0 = vals[max(i - 1, 0)]
        p1 = vals[i]
        p2 = vals[i + 1]
        p3 = vals[min(i + 2, len(vals) - 1)]
        return 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u ** 3)

    rxs = [s[1] for s in sections]
    rys = [s[2] for s in sections]
    cys = [s[3] if len(s) > 3 else 0.0 for s in sections]

    z_min, z_max = zs[0], zs[-1]
    steps = 34
    bm = bmesh.new()
    rings = []
    for si in range(steps + 1):
        z = z_min + (z_max - z_min) * si / steps
        rx = cr(rxs, z)
        ry = cr(rys, z)
        cy = cr(cys, z)
        ring = []
        for i in range(segments):
            a = 2 * math.pi * i / segments
            # slightly squared-off front/back for a tailored chest
            cx_ = math.cos(a)
            sy_ = math.sin(a)
            x = math.copysign(abs(cx_) ** 0.92, cx_) * rx
            y = math.copysign(abs(sy_) ** 0.92, sy_) * ry + cy
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)
    for a, b in zip(rings[:-1], rings[1:]):
        for i in range(segments):
            j = (i + 1) % segments
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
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


def make_swept_tube(name, waypoints, radial_segments=18, material=None):
    """Clean tailored sleeve tube along a smooth path with varying radius."""
    pts = [Vector(p) for p, _ in waypoints]
    radii = [r for _, r in waypoints]

    def catmull(p0, p1, p2, p3, t):
        t2, t3 = t * t, t * t * t
        return 0.5 * (
            (2 * p1) + (-p0 + p2) * t
            + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
            + (-p0 + 3 * p1 - 3 * p2 + p3) * t3
        )

    samples = []
    for seg in range(len(pts) - 1):
        p0 = pts[max(seg - 1, 0)]
        p1 = pts[seg]
        p2 = pts[seg + 1]
        p3 = pts[min(seg + 2, len(pts) - 1)]
        subs = 7
        for j in range(subs):
            if seg > 0 and j == 0:
                continue
            t = j / subs
            co = catmull(p0, p1, p2, p3, t)
            r = radii[seg] * (1 - t) + radii[seg + 1] * t
            samples.append((co, r))
    samples.append((pts[-1], radii[-1]))

    bm = bmesh.new()
    rings = []
    prev_t = None
    prev_n = None
    for idx, (co, r) in enumerate(samples):
        if idx == 0:
            t = (samples[1][0] - co).normalized()
        elif idx == len(samples) - 1:
            t = (co - samples[idx - 1][0]).normalized()
        else:
            t = (samples[idx + 1][0] - samples[idx - 1][0]).normalized()
        if prev_n is None:
            ref = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((0, 1, 0))
            n = t.cross(ref).normalized()
        else:
            n = (prev_n - t * prev_n.dot(t))
            if n.length < 1e-5:
                n = t.cross(Vector((0, 0, 1)))
            n.normalize()
        b = t.cross(n).normalized()
        prev_n = n
        ring = []
        for k in range(radial_segments):
            ang = 2 * math.pi * k / radial_segments
            pos = co + n * (math.cos(ang) * r) + b * (math.sin(ang) * r)
            ring.append(bm.verts.new(pos))
        rings.append(ring)

    for a, b in zip(rings[:-1], rings[1:]):
        for i in range(radial_segments):
            j = (i + 1) % radial_segments
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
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


def make_limb(name, waypoints, voxel=0.024, smooth_iters=10, material=None, uv=True):
    """Smooth tube-like limb from a Catmull-Rom chain of spheres."""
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

    parts = []
    idx = 0
    samples = 5
    for seg in range(len(pts) - 1):
        p0 = pts[max(seg - 1, 0)]
        p1 = pts[seg]
        p2 = pts[seg + 1]
        p3 = pts[min(seg + 2, len(pts) - 1)]
        for j in range(samples):
            if seg > 0 and j == 0:
                continue
            t = j / samples
            co = catmull(p0, p1, p2, p3, t)
            r = radii[seg] * (1 - t) + radii[seg + 1] * t
            parts.append(uv_sphere(f"p_{name}_{idx}", co, (r, r * 0.95, r), segments=20, rings=10))
            idx += 1
    parts.append(uv_sphere(f"p_{name}_{idx}", pts[-1], (radii[-1],) * 3, segments=20, rings=10))
    obj = join_objects(parts, name)
    remesh_smooth(obj, voxel=voxel, smooth_iters=smooth_iters, smooth_factor=0.68)
    if material is not None:
        if uv:
            add_planar_uv(obj)
        obj.data.materials.append(material)
    return obj


def build_dorian():
    rig = {}
    bpy.context.scene.cursor.location = (0, 0, 0)

    # ── Static lower body: shoes + pinstripe trousers ──
    for side, sx in (("L", -1), ("R", 1)):
        shoe = uv_sphere(
            f"Dorian_Shoe.{side}", (sx * 0.185, -0.08, 0.065),
            (0.16, 0.27, 0.072), material=Pal.shoe,
        )
        link(shoe)

        leg = make_lathe(
            f"Dorian_Trouser.{side}",
            [(0.12, 0.115), (0.22, 0.135), (0.45, 0.15), (0.72, 0.17), (0.88, 0.175)],
            segments=36, y_scale=0.95,
        )
        add_planar_uv(leg)
        leg.data.materials.append(Pal.suit)
        leg.location = (sx * 0.185, 0.0, 0.0)
        link(leg)

    # ── Torso pivot + jacket ──
    torso_pivot = make_empty("TorsoPivot", (0, 0, 0.78))
    rig["torso"] = torso_pivot
    rig["torso_base"] = Vector((0, 0, 0.78))

    jacket = make_loft(
        "Dorian_Jacket",
        [
            (0.62, 0.440, 0.295, 0.0),
            (0.80, 0.435, 0.290, 0.0),
            (1.00, 0.420, 0.275, 0.0),
            (1.15, 0.415, 0.270, 0.0),
            (1.28, 0.440, 0.280, 0.0),
            (1.40, 0.475, 0.285, 0.0),
            (1.50, 0.520, 0.270, 0.0),
            (1.57, 0.535, 0.255, 0.0),
            (1.625, 0.445, 0.225, 0.0),
            (1.675, 0.270, 0.180, 0.0),
            (1.710, 0.170, 0.145, 0.0),
        ],
        segments=48, material=Pal.suit,
    )
    add_planar_uv(jacket)
    link(jacket)
    set_parent_keep(jacket, torso_pivot)

    # ── White shirt V panel + collar band + neck ──
    shirt_pts = [
        (-0.165, 1.765), (0.165, 1.765), (0.120, 1.56), (0.072, 1.35),
        (0.020, 1.10), (0.0, 1.04), (-0.020, 1.10), (-0.072, 1.35), (-0.120, 1.56),
    ]
    shirt_chest = make_prism(
        "Dorian_Shirt", shirt_pts, y_center=-0.255, thickness=0.040,
        material=Pal.shirt, bevel=0.010,
    )
    link(shirt_chest)
    set_parent_keep(shirt_chest, torso_pivot)

    neck = uv_sphere("Dorian_Neck", (0, 0.0, 1.77), (0.155, 0.155, 0.19), material=Pal.skin)
    link(neck)
    set_parent_keep(neck, torso_pivot)

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.165, minor_radius=0.028, major_segments=48, minor_segments=12,
        location=(0, -0.005, 1.72),
    )
    collar = bpy.context.object
    collar.name = "Dorian_CollarBand"
    collar.scale = (1.0, 0.88, 0.82)
    collar.data.materials.append(Pal.shirt)
    for p in collar.data.polygons:
        p.use_smooth = True
    link(collar)
    set_parent_keep(collar, torso_pivot)

    # ── Lapels (pinstripe panels) ──
    lapel_left = make_prism(
        "Dorian_Lapel.L",
        [
            (-0.095, 1.735), (-0.285, 1.645), (-0.330, 1.43),
            (-0.215, 1.44), (-0.045, 1.14), (-0.034, 1.35),
        ],
        y_center=-0.260, thickness=0.048, material=Pal.suit, bevel=0.014, uv=True,
    )
    lapel_right = make_prism(
        "Dorian_Lapel.R",
        [
            (0.095, 1.735), (0.285, 1.645), (0.330, 1.43),
            (0.215, 1.44), (0.045, 1.14), (0.034, 1.35),
        ],
        y_center=-0.260, thickness=0.048, material=Pal.suit, bevel=0.014, uv=True,
    )
    for lap in (lapel_left, lapel_right):
        link(lap)
        set_parent_keep(lap, torso_pivot)

    # White shirt collar points
    for side, sx in (("L", -1), ("R", 1)):
        pts = [
            (sx * 0.018, 1.79), (sx * 0.155, 1.735), (sx * 0.100, 1.62), (sx * 0.028, 1.705),
        ]
        if sx > 0:
            pts = list(reversed(pts))
        leaf = make_prism(
            f"Dorian_CollarLeaf.{side}", pts, y_center=-0.288, thickness=0.026,
            material=Pal.shirt, bevel=0.008,
        )
        link(leaf)
        set_parent_keep(leaf, torso_pivot)

    # ── Tie: knot, blade, Bitcoin glyph pattern ──
    tie_pivot = make_empty("TiePivot", (0, -0.290, 1.66), parent=torso_pivot)
    rig["tie"] = tie_pivot
    rig["tie_base"] = Vector((0, -0.290, 1.66))

    knot = uv_sphere("Dorian_TieKnot", (0, -0.288, 1.675), (0.055, 0.036, 0.060), rot=(0.1, 0, 0), material=Pal.tie)
    link(knot)
    set_parent_keep(knot, tie_pivot)

    tie_pts = [
        (-0.055, 0.0), (0.055, 0.0),
        (0.075, -0.12), (0.094, -0.34), (0.100, -0.50),
        (0.0, -0.62),
        (-0.100, -0.50), (-0.094, -0.34), (-0.075, -0.12),
    ]
    # local panel points relative to tie pivot's z=1.66; build in world z then parent
    tie_pts_world = [(x, 1.655 + dz) for x, dz in tie_pts]
    tie_blade = make_prism(
        "Dorian_TieBlade", tie_pts_world, y_center=-0.315, thickness=0.016,
        material=Pal.tie, bevel=0.007,
    )
    link(tie_blade)
    set_parent_keep(tie_blade, tie_pivot)

    # Bitcoin glyph pattern on the tie (Noto Sans has U+20BF)
    font_path = "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"
    if not os.path.exists(font_path):
        font_path = "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf"
    glyph_font = bpy.data.fonts.load(font_path)
    glyph_positions = [
        (-0.012, 1.545, 0.098), (0.015, 1.435, 0.098),
        (-0.012, 1.325, 0.098), (0.014, 1.215, 0.094),
    ]
    for i, (gx, gz, gsize) in enumerate(glyph_positions):
        curve = bpy.data.curves.new(f"Dorian_TieGlyph_{i}", "FONT")
        curve.body = "₿"
        curve.font = glyph_font
        curve.size = gsize
        curve.extrude = 0.0035
        curve.align_x = "CENTER"
        curve.align_y = "CENTER"
        g = bpy.data.objects.new(f"Dorian_TieGlyph_{i}", curve)
        bpy.context.collection.objects.link(g)
        g.location = (gx, -0.327, gz)
        g.rotation_euler = (math.pi / 2, 0, 0)
        g.data.materials.append(Pal.tie_orange)
        bpy.context.view_layer.objects.active = g
        g.select_set(True)
        bpy.ops.object.convert(target="MESH")
        g = bpy.context.object
        g.select_set(False)
        link(g)
        set_parent_keep(g, tie_pivot)

    # ── Suit buttons on lower jacket ──
    for i, bz in enumerate((0.90, 0.78)):
        btn = uv_sphere(f"Dorian_Button_{i}", (0.055, -0.268, bz), (0.028, 0.018, 0.028), material=Pal.plum)
        link(btn)
        set_parent_keep(btn, torso_pivot)

    # ── Crossed arms: tailored sleeves, white cuffs, one visible green hand (like the reference) ──
    arm_a_wp = [
        ((-0.455, 0.0, 1.47), 0.082),
        ((-0.495, -0.03, 1.34), 0.078),
        ((-0.480, -0.10, 1.19), 0.074),
        ((-0.370, -0.24, 1.115), 0.070),
        ((-0.120, -0.335, 1.095), 0.066),
        ((0.120, -0.375, 1.125), 0.063),
        ((0.330, -0.362, 1.195), 0.060),
    ]
    arm_b_wp = [
        ((0.455, 0.0, 1.47), 0.082),
        ((0.495, -0.025, 1.35), 0.078),
        ((0.480, -0.085, 1.23), 0.074),
        ((0.370, -0.215, 1.235), 0.070),
        ((0.120, -0.325, 1.245), 0.066),
        ((-0.120, -0.370, 1.255), 0.063),
        ((-0.330, -0.382, 1.245), 0.060),
    ]
    arm_a = make_swept_tube("Dorian_ArmA", arm_a_wp, material=Pal.suit)
    arm_b = make_swept_tube("Dorian_ArmB", arm_b_wp, material=Pal.suit)
    for arm in (arm_a, arm_b):
        add_planar_uv(arm)
        link(arm)
        set_parent_keep(arm, torso_pivot)

    def add_cuff(name, prev_pt, end_pt, depth=0.032, offset=0.014):
        start = Vector(prev_pt)
        end = Vector(end_pt)
        tangent = (end - start).normalized()
        c = end + tangent * offset
        bpy.ops.mesh.primitive_cylinder_add(vertices=36, radius=0.0635, depth=depth, location=c)
        cuff = bpy.context.object
        cuff.name = f"Dorian_Cuff.{name}"
        cuff.rotation_euler = tangent.to_track_quat("Z", "Y").to_euler()
        cuff.data.materials.append(Pal.shirt)
        for p in cuff.data.polygons:
            p.use_smooth = True
        link(cuff)
        set_parent_keep(cuff, torso_pivot)

    add_cuff("A", (-0.120, -0.375, 1.125), (0.330, -0.362, 1.195))
    add_cuff("B", (0.120, -0.325, 1.245), (-0.330, -0.382, 1.245), depth=0.022, offset=0.002)

    # Visible green hand resting on the opposite bicep, four fingers pointing up (like the reference)
    hand_pieces = [
        uv_sphere("p_palm", (0.392, -0.352, 1.212), (0.050, 0.038, 0.062), rot=(0.10, 0.20, 0.12)),
    ]
    finger_specs = [
        (0.352, -0.356, 1.268, 0.014, 0.052, -0.18),
        (0.378, -0.352, 1.286, 0.015, 0.060, -0.10),
        (0.405, -0.346, 1.288, 0.015, 0.058, -0.02),
        (0.431, -0.338, 1.272, 0.013, 0.048, 0.06),
    ]
    for i, (fx, fy, fz, fr, fl, rt) in enumerate(finger_specs):
        hand_pieces.append(uv_sphere(f"p_finger{i}", (fx, fy, fz), (fr, 0.024, fl), rot=(0.08, 0, rt)))
    hand_pieces.append(uv_sphere("p_thumb", (0.352, -0.328, 1.212), (0.017, 0.024, 0.040), rot=(0.0, 0.35, 0.22)))
    hand = join_objects(hand_pieces, "Dorian_Hand.A")
    remesh_smooth(hand, voxel=0.007, smooth_iters=3, smooth_factor=0.55)
    hand_pivot = Vector((0.392, -0.352, 1.212))
    hand.data.transform(
        Matrix.Translation(hand_pivot + Vector((0.012, 0.0, 0.030)))
        @ Matrix.Scale(1.16, 4)
        @ Matrix.Translation(-hand_pivot)
    )
    hand.data.materials.append(Pal.skin)
    link(hand)
    set_parent_keep(hand, torso_pivot)

    # ── Head pivot + sculpted aged face (closer to the reference likeness) ──
    head_pivot = make_empty("HeadPivot", (0, 0, 1.70), parent=torso_pivot)
    head_pivot.scale = (0.80, 0.84, 0.98)
    rig["head"] = head_pivot
    rig["head_base"] = Vector((0, 0, 1.70))
    rig["head_base_scale"] = Vector((0.80, 0.84, 0.98))

    head_parts = [
        uv_sphere("p_skull", (0, 0.02, 2.24), (0.415, 0.385, 0.455)),
        uv_sphere("p_forehead", (0, -0.05, 2.40), (0.36, 0.30, 0.235)),
        uv_sphere("p_jaw", (0, -0.02, 2.02), (0.35, 0.335, 0.295)),
        uv_sphere("p_jowlL", (-0.200, -0.095, 1.975), (0.160, 0.175, 0.175)),
        uv_sphere("p_jowlR", (0.200, -0.095, 1.975), (0.160, 0.175, 0.175)),
        uv_sphere("p_sagL", (-0.145, -0.200, 1.935), (0.090, 0.130, 0.100)),
        uv_sphere("p_sagR", (0.145, -0.200, 1.935), (0.090, 0.130, 0.100)),
        uv_sphere("p_cheekL", (-0.245, -0.15, 2.185), (0.14, 0.14, 0.13)),
        uv_sphere("p_cheekR", (0.245, -0.15, 2.185), (0.14, 0.14, 0.13)),
        uv_sphere("p_chin", (0, -0.195, 1.900), (0.168, 0.16, 0.118)),
        uv_sphere("p_brow", (0, -0.265, 2.34), (0.315, 0.125, 0.08)),
        uv_sphere("p_glabella", (0, -0.30, 2.30), (0.13, 0.105, 0.095)),
        # broad, prominent nose like Dorian's (flatter tip, wider alar base)
        uv_sphere("p_nasion", (0, -0.305, 2.340), (0.095, 0.105, 0.100)),
        uv_sphere("p_nosebridge", (0, -0.345, 2.290), (0.075, 0.095, 0.155)),
        uv_sphere("p_nosemid", (0, -0.405, 2.205), (0.095, 0.115, 0.100)),
        uv_sphere("p_nosetip", (0, -0.475, 2.142), (0.118, 0.092, 0.088)),
        uv_sphere("p_alarL", (-0.108, -0.438, 2.105), (0.078, 0.082, 0.062)),
        uv_sphere("p_alarR", (0.108, -0.438, 2.105), (0.078, 0.082, 0.062)),
        uv_sphere("p_columella", (0, -0.455, 2.080), (0.050, 0.050, 0.040)),
    ]
    head = join_objects(head_parts, "Dorian_Head")
    remesh_smooth(head, voxel=0.0135, smooth_iters=6, smooth_factor=0.58)
    head.data.materials.append(Pal.skin)
    link(head)
    set_parent_keep(head, head_pivot)

    # Ears (small, tucked under the side hair)
    for side, sx in (("L", -1), ("R", 1)):
        ear = uv_sphere(
            f"Dorian_Ear.{side}", (sx * 0.428, 0.02, 2.17),
            (0.060, 0.088, 0.122), rot=(0, sx * -0.12, 0), material=Pal.skin,
        )
        link(ear)
        set_parent_keep(ear, head_pivot)

    # ── Eyes: narrow, hooded, weary, looking straight ahead ──
    rig["eyes"] = {}
    for side, sx in (("L", -1), ("R", 1)):
        ex, ey, ez = sx * 0.168, -0.326, 2.238
        tilt = sx * 0.13
        sclera = uv_sphere(f"Dorian_Sclera.{side}", (ex, ey, ez), (0.054, 0.045, 0.030), rot=(0, tilt, 0), material=Pal.eye_white)
        iris = uv_sphere(f"Dorian_Iris.{side}", (ex, ey - 0.030, ez - 0.009), (0.040, 0.024, 0.031), rot=(0, tilt, 0), material=Pal.iris)
        pupil = uv_sphere(f"Dorian_Pupil.{side}", (ex, ey - 0.046, ez - 0.009), (0.021, 0.019, 0.021), rot=(0, tilt, 0), material=Pal.pupil)
        shine = uv_sphere(
            f"Dorian_EyeShine.{side}", (ex - 0.009, ey - 0.056, ez + 0.000),
            (0.0055, 0.004, 0.006), material=Pal.shine,
        )
        pivot = make_empty(f"EyePivot.{side}", (ex, ey, ez), parent=head_pivot)
        for o in (sclera, iris, pupil, shine):
            link(o)
            set_parent_keep(o, pivot)
        rig["eyes"][side] = {"pivot": pivot, "parts": [sclera, iris, pupil, shine]}

        # heavy drooping upper eyelid (outer corner sagging, like Dorian)
        lid = uv_sphere(
            f"Dorian_UpperLid.{side}", (ex, ey - 0.016, ez + 0.030),
            (0.096, 0.036, 0.020), rot=(0.22, sx * 0.14, 0), material=Pal.skin,
        )
        link(lid)
        set_parent_keep(lid, head_pivot)

        lid_crease = curve_tube(
            f"Dorian_LidCrease.{side}",
            [(ex - 0.080, ey - 0.042, ez + 0.048), (ex, ey - 0.056, ez + 0.058), (ex + 0.082, ey - 0.040, ez + 0.032)],
            radius=0.0030, material=Pal.wrinkle,
        )
        link(lid_crease)
        set_parent_keep(lid_crease, head_pivot)

        bag_line = curve_tube(
            f"Dorian_EyeBag.{side}",
            [(ex - 0.072, ey - 0.050, ez - 0.043), (ex, ey - 0.060, ez - 0.055), (ex + 0.074, ey - 0.048, ez - 0.048)],
            radius=0.0048, material=Pal.wrinkle,
        )
        link(bag_line)
        set_parent_keep(bag_line, head_pivot)

        # thick dark green-black brows lowered and drooping outward (Dorian's frown)
        brow = curve_tube(
            f"Dorian_Brow.{side}",
            [(sx * 0.056, -0.392, 2.340), (sx * 0.164, -0.400, 2.366), (sx * 0.272, -0.352, 2.326)],
            radius=0.028, material=Pal.brow,
        )
        link(brow)
        set_parent_keep(brow, head_pivot)

        # crow's feet
        for k in range(3):
            cf = curve_tube(
                f"Dorian_CrowsFeet.{side}.{k}",
                [
                    (sx * (0.266 + k * 0.004), -0.345, 2.235 + (k - 1) * 0.014),
                    (sx * (0.318 + k * 0.006), -0.300, 2.245 + (k - 1) * 0.026),
                ],
                radius=0.0045, material=Pal.wrinkle,
            )
            link(cf)
            set_parent_keep(cf, head_pivot)

    # ── Nose details ──
    for side, sx in (("L", -1), ("R", 1)):
        nostril = uv_sphere(
            f"Dorian_Nostril.{side}", (sx * 0.055, -0.472, 2.078),
            (0.028, 0.020, 0.015), rot=(0.40, 0, sx * 0.20), material=Pal.skin_dark,
        )
        link(nostril)
        set_parent_keep(nostril, head_pivot)

    # ── Mouth: Dorian's continuous pursed, down-turned frown ──
    upper_lip = curve_tube(
        "Dorian_UpperLip",
        [(-0.098, -0.348, 1.972), (-0.052, -0.392, 2.000), (0.0, -0.408, 2.012),
         (0.052, -0.392, 2.000), (0.098, -0.348, 1.972)],
        radius=0.0105, material=Pal.lip,
    )
    lower_lip = curve_tube(
        "Dorian_LowerLip",
        [(-0.080, -0.360, 1.930), (-0.042, -0.396, 1.944), (0.0, -0.412, 1.950),
         (0.042, -0.396, 1.944), (0.080, -0.360, 1.930)],
        radius=0.0175, material=Pal.lip,
    )
    mouth_line = curve_tube(
        "Dorian_MouthLine",
        [(-0.122, -0.346, 1.950), (-0.065, -0.394, 1.980), (0.0, -0.412, 1.990),
         (0.065, -0.394, 1.980), (0.122, -0.346, 1.950)],
        radius=0.0048, material=Pal.mouth,
    )
    for o in (upper_lip, lower_lip, mouth_line):
        link(o)
        set_parent_keep(o, head_pivot)
    philtrum = curve_tube(
        "Dorian_Philtrum",
        [(0, -0.440, 2.076), (0, -0.418, 2.046), (0, -0.405, 2.024)],
        radius=0.0035, material=Pal.wrinkle,
    )
    chin_crease = curve_tube(
        "Dorian_ChinCrease",
        [(-0.080, -0.335, 1.878), (-0.030, -0.352, 1.868), (0.0, -0.356, 1.866), (0.030, -0.352, 1.868), (0.080, -0.335, 1.878)],
        radius=0.0040, material=Pal.wrinkle,
    )
    for o in (philtrum, chin_crease):
        link(o)
        set_parent_keep(o, head_pivot)

    # a few age spots for Dorian's weathered skin
    for i, (sx_, sy_, sz_, sc_) in enumerate((
        (0.212, -0.362, 2.150, 0.014), (0.258, -0.300, 2.098, 0.011), (-0.185, -0.330, 2.318, 0.010),
    )):
        spot = uv_sphere(
            f"Dorian_AgeSpot_{i}", (sx_, sy_, sz_),
            (sc_, 0.008, sc_ * 0.8), material=Pal.wrinkle,
        )
        link(spot)
        set_parent_keep(spot, head_pivot)

    # ── Wrinkles: forehead, glabella, nasolabial, jowl creases, neck ──
    wrinkle_specs = [
        # forehead creases
        ([(-0.270, -0.255, 2.392), (-0.090, -0.358, 2.402), (0.090, -0.358, 2.402), (0.270, -0.255, 2.392)], 0.0075),
        ([(-0.260, -0.235, 2.444), (-0.085, -0.333, 2.451), (0.085, -0.333, 2.451), (0.260, -0.235, 2.444)], 0.0070),
        ([(-0.245, -0.215, 2.488), (-0.080, -0.312, 2.494), (0.080, -0.312, 2.494), (0.245, -0.215, 2.488)], 0.0065),
        ([(-0.210, -0.198, 2.528), (-0.070, -0.286, 2.533), (0.070, -0.286, 2.533), (0.210, -0.198, 2.528)], 0.0055),
    ]
    w_index = 0
    for pts, rad in wrinkle_specs:
        w = curve_tube(f"Dorian_ForeheadLine_{w_index}", pts, radius=rad, material=Pal.crease)
        link(w)
        set_parent_keep(w, head_pivot)
        w_index += 1
    for side, sx in (("L", -1), ("R", 1)):
        for pts, rad, tag, mat_ in (
            ([(sx * 0.020, -0.406, 2.392), (sx * 0.030, -0.404, 2.318)], 0.0050, "Glabella", Pal.crease),
            (
                [(sx * 0.098, -0.468, 2.118), (sx * 0.138, -0.420, 2.070), (sx * 0.170, -0.365, 2.010), (sx * 0.164, -0.345, 1.968)],
                0.0064, "Nasolabial", Pal.crease,
            ),
            ([(sx * 0.172, -0.338, 2.046), (sx * 0.214, -0.285, 1.996)], 0.0042, "CheekFold", Pal.wrinkle),
            ([(sx * 0.132, -0.350, 1.962), (sx * 0.142, -0.330, 1.898)], 0.0044, "Marionette", Pal.wrinkle),
        ):
            w = curve_tube(f"Dorian_{tag}.{side}", pts, radius=rad, material=mat_)
            link(w)
            set_parent_keep(w, head_pivot)
    for i, nz in enumerate((1.80, 1.76)):
        cr = curve_tube(
            f"Dorian_NeckCrease_{i}",
            [(-0.105, -0.100, nz), (0.0, -0.158, nz - 0.010), (0.105, -0.100, nz)],
            radius=0.0045, material=Pal.wrinkle,
        )
        link(cr)
        set_parent_keep(cr, torso_pivot)

    # ── Thin round wire glasses (like the green Dorian reference image) ──
    for side, sx in (("L", -1), ("R", 1)):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.116, minor_radius=0.0075, major_segments=72, minor_segments=12,
            location=(sx * 0.170, -0.438, 2.238),
            rotation=(math.pi / 2, 0, 0),
        )
        ring = bpy.context.object
        ring.name = f"Dorian_GlassesRing.{side}"
        ring.scale = (1.02, 1.0, 0.96)
        ring.data.materials.append(Pal.frame)
        for p in ring.data.polygons:
            p.use_smooth = True
        link(ring)
        set_parent_keep(ring, head_pivot)

        temple = curve_tube(
            f"Dorian_GlassesTemple.{side}",
            [(sx * 0.286, -0.432, 2.242), (sx * 0.330, -0.26, 2.238), (sx * 0.402, -0.02, 2.190)],
            radius=0.0062, material=Pal.frame,
        )
        link(temple)
        set_parent_keep(temple, head_pivot)

        glint = curve_tube(
            f"Dorian_LensGlint.{side}",
            [
                (sx * 0.170 - 0.058, -0.448, 2.238 + 0.044),
                (sx * 0.170 - 0.016, -0.448, 2.238 + 0.072),
                (sx * 0.170 + 0.036, -0.448, 2.238 + 0.076),
            ],
            radius=0.0038, material=Pal.lens_glint,
        )
        link(glint)
        set_parent_keep(glint, head_pivot)

    bridge = curve_tube(
        "Dorian_GlassesBridge",
        [(-0.056, -0.438, 2.258), (0.0, -0.452, 2.280), (0.056, -0.438, 2.258)],
        radius=0.0068, material=Pal.frame,
    )
    link(bridge)
    set_parent_keep(bridge, head_pivot)

    # ── Wild orange frizz halo framing the whole head ──
    hair_pivot = make_empty("HairPivot", (0, 0.09, 2.36), parent=head_pivot)
    rig["hair"] = hair_pivot
    rig["hair_base"] = Vector((0, 0.09, 2.36))

    hair_base_parts = [
        uv_sphere("p_hair_core", (0, 0.13, 2.38), (0.33, 0.28, 0.26)),
    ]
    hair_base = join_objects(hair_base_parts, "Dorian_HairBase")
    remesh_smooth(hair_base, voxel=0.030, smooth_iters=3, smooth_factor=0.6)
    hair_base.data.materials.append(Pal.hair_base)
    link(hair_base)
    set_parent_keep(hair_base, hair_pivot)

    rng = random.Random(2140)
    hair_center = Vector((0, 0.10, 2.37))

    def hair_blocked(b):
        if b.z < 1.92:
            return True
        if b.y < -0.10 and b.z < 2.58:
            return True
        if abs(b.x) < 0.38 and b.z < 2.35:
            return True
        return False

    # short tapered tufts near the scalp for volume
    spikes = []
    attempts = 0
    while len(spikes) < 24 and attempts < 600:
        attempts += 1
        az = rng.uniform(-math.pi, math.pi)
        el = rng.uniform(-0.95, 1.35)
        dx = math.cos(el) * math.sin(az)
        dy = math.cos(el) * math.cos(az)
        dz = math.sin(el)
        base = hair_center + Vector((dx * 0.42, dy * 0.38, dz * 0.36))
        if hair_blocked(base):
            continue
        d = Vector((dx, dy, dz))
        d += Vector((rng.uniform(-0.9, 0.9), rng.uniform(-0.55, 0.55), rng.uniform(-0.4, 0.7)))
        d.normalize()
        length = rng.uniform(0.04, 0.07)
        r0 = rng.uniform(0.012, 0.022)
        prof = [
            (0.0, r0),
            (length * 0.4, r0 * 0.68),
            (length * 0.78, r0 * 0.28),
            (length, 0.002),
        ]
        spike = make_lathe(f"Dorian_HairSpike_{len(spikes)}", prof, segments=8, material=Pal.hair)
        spike.location = base
        spike.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
        link(spike)
        spikes.append(spike)
    frizz = join_objects(spikes, "Dorian_HairSpikes")
    set_parent_keep(frizz, hair_pivot)

    # hundreds of fine wavy curls forming the frizzy orange halo
    curl_parts = []
    attempts = 0
    while len(curl_parts) < 780 and attempts < 15000:
        attempts += 1
        az = rng.uniform(-math.pi, math.pi)
        el = rng.uniform(-0.95, 1.35)
        dx = math.cos(el) * math.sin(az)
        dy = math.cos(el) * math.cos(az)
        dz = math.sin(el)
        # most curls start at the outer halo, some inside for density
        rr = rng.uniform(0.48, 0.58)
        b = hair_center + Vector((dx * rr, dy * rr * 0.9, dz * rr * 0.88))
        if hair_blocked(b):
            continue
        d = Vector((dx, dy, dz))
        d += Vector((rng.uniform(-0.65, 0.65), rng.uniform(-0.45, 0.55), rng.uniform(-0.35, 0.65)))
        d.normalize()
        length = rng.uniform(0.10, 0.29)
        ref = Vector((0, 0, 1)) if abs(d.z) < 0.85 else Vector((1, 0, 0))
        perp = d.cross(ref).normalized()
        perp2 = d.cross(perp).normalized()
        phase = rng.uniform(0, 2 * math.pi)
        wave = rng.uniform(0.040, 0.110)
        turns = rng.uniform(1.8, 3.4)
        pts = []
        for k in range(7):
            tt = k / 6.0
            off = (
                perp * (math.sin(phase + tt * math.pi * turns) * wave * tt)
                + perp2 * (math.cos(phase * 0.7 + tt * math.pi * turns * 0.8) * wave * 0.65 * tt)
            )
            pts.append(b + d * (length * tt) + off)
        w = curve_tube(
            f"Dorian_HairCurl_{len(curl_parts)}", pts,
            radius=(rng.uniform(0.0065, 0.0105) if rng.random() < 0.30 else rng.uniform(0.0024, 0.0048)),
            material=Pal.hair, resolution=1,
        )
        link(w)
        curl_parts.append(w)
    if curl_parts:
        curl_obj = join_objects(curl_parts, "Dorian_HairCurls")
        set_parent_keep(curl_obj, hair_pivot)

    rig["hair"] = hair_pivot
    return rig


# ─────────────────────────────────────────────────────────────────────────────
# Stage / lighting / camera
# ─────────────────────────────────────────────────────────────────────────────

def build_stage():
    bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=1.55, depth=0.14, location=(0, 0, -0.07))
    top = bpy.context.object
    top.name = "Stage_Top"
    top.data.materials.append(Pal.stage)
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
    base.data.materials.append(Pal.stage_base)
    bevel = base.modifiers.new("Bevel", "BEVEL")
    bevel.width = 0.045
    bevel.segments = 5
    bpy.context.view_layer.objects.active = base
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    for p in base.data.polygons:
        p.use_smooth = True
    link(base, "Stage")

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
    backdrop.data.materials.append(Pal.backdrop)
    backdrop.hide_render = True  # pure black studio void like the reference
    link(backdrop, "Stage")

    for i, (loc, size, tilt) in enumerate((
    )):
        s = make_star(f"Sparkle_{i}", outer=size, inner=size * 0.24, points=4, thickness=size * 0.18, material=Pal.sparkle)
        s.location = loc
        s.rotation_euler = (math.radians(70), tilt, math.radians(20 + i * 35))
        link(s, "Stage")

    bpy.ops.mesh.primitive_torus_add(
        major_radius=1.695, minor_radius=0.016, major_segments=128, minor_segments=12,
        location=(0, 0, -0.150),
    )
    trim = bpy.context.object
    trim.name = "Stage_Trim"
    trim.data.materials.append(Pal.trim)
    for p in trim.data.polygons:
        p.use_smooth = True
    link(trim, "Stage")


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
    bg.inputs["Color"].default_value = (0.002, 0.002, 0.004, 1.0)
    bg.inputs["Strength"].default_value = 0.25

    add_area("Key", (-3.4, -4.8, 5.0), (0, 0, 1.42), 430, (1.0, 0.90, 0.78), 3.4)
    add_area("Fill", (4.6, -3.0, 2.4), (0, 0, 1.35), 60, (0.92, 0.72, 0.96), 4.5)
    add_area("RimOrangeR", (2.8, 4.4, 3.8), (0, 0, 1.55), 1500, (1.0, 0.40, 0.08), 2.4)
    add_area("RimOrangeL", (-4.0, 3.4, 3.2), (0, 0, 1.50), 900, (1.0, 0.43, 0.10), 2.2)
    add_area("RimViolet", (-1.5, 2.6, 5.0), (0, 0, 1.45), 170, (0.50, 0.34, 1.0), 3.0)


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
    focus.location = (0, -0.45, 2.25)
    cam_data.dof.focus_object = focus
    link(focus, "Camera")
    return cam, focus


def set_camera(cam, loc, target=(0, 0, 1.45), lens=70):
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
        scene.view_settings.view_transform = "Standard"
    except Exception as exc:
        print("view transform:", exc)
    try:
        scene.view_settings.look = "Medium High Contrast"
    except Exception as exc:
        print("look:", exc)
    scene.view_settings.exposure = 0.05


def render_to(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print("RENDERED", path)


def render_views(cam, focus):
    configure_render(1024, 96)
    cam.data.dof.use_dof = True
    set_camera(cam, (3.9, -7.5, 3.0), (0, 0, 1.42), 70)
    render_to(os.path.join(RENDERS, "dorian_hero_3q.png"))

    set_camera(cam, (0, -9.2, 2.25), (0, 0, 1.44), 70)
    render_to(os.path.join(RENDERS, "dorian_front.png"))

    set_camera(cam, (-3.9, -7.5, 3.0), (0, 0, 1.42), 70)
    render_to(os.path.join(RENDERS, "dorian_hero_3q_left.png"))


# ─────────────────────────────────────────────────────────────────────────────
# Animation
# ─────────────────────────────────────────────────────────────────────────────

def get_animated(rig):
    return {
        "torso": rig["torso"],
        "head": rig["head"],
        "tie": rig["tie"],
        "hair": rig["hair"],
        "eyeL": rig["eyes"]["L"]["pivot"],
        "eyeR": rig["eyes"]["R"]["pivot"],
    }


def base_pose(objs, rig):
    for key, o in objs.items():
        o.rotation_mode = "XYZ"
        o.rotation_euler = (0, 0, 0)
        o.scale = rig["head_base_scale"] if key == "head" else (1, 1, 1)
        if key == "torso":
            o.location = rig["torso_base"]
        if o.animation_data:
            o.animation_data.action = None


def begin_clip(objs, rig, clip_name):
    base_pose(objs, rig)
    actions = {}
    for key, o in objs.items():
        act = bpy.data.actions.new(f"Dorian_{clip_name}_{key}")
        o.animation_data_create()
        o.animation_data.action = act
        actions[key] = act
    return actions


def finish_clip(objs, rig, actions, clip_name, frame_end):
    for key, o in objs.items():
        ad = o.animation_data
        act = actions[key]
        ad.action = None
        track = ad.nla_tracks.new()
        track.name = clip_name
        strip = track.strips.new(clip_name, 1, act)
        strip.action_frame_start = 1
        strip.action_frame_end = frame_end
        strip.frame_start = 1
        strip.frame_end = frame_end
        track.mute = True
    base_pose(objs, rig)
    bpy.context.scene.frame_set(1)


def pulse(x, center, width):
    d = (x - center) / width
    if abs(d) >= 1:
        return 0.0
    return 0.5 * (1 + math.cos(math.pi * d))


def animate_idle(objs, rig, frames=36):
    actions = begin_clip(objs, rig, "Idle")
    for f in range(1, frames + 1):
        t = (f - 1) / frames
        w = 2 * math.pi * t

        torso = objs["torso"]
        breathe = math.sin(w)
        torso.location = rig["torso_base"] + Vector((0, 0, 0.010 * math.sin(w + 0.4)))
        torso.scale = (1 - 0.008 * breathe, 1 - 0.008 * breathe, 1 + 0.012 * breathe)
        torso.rotation_euler = (0.0, 0.008 * math.sin(w + 0.8), 0.0)
        torso.keyframe_insert("location", frame=f)
        torso.keyframe_insert("scale", frame=f)
        torso.keyframe_insert("rotation_euler", frame=f)

        head = objs["head"]
        head.rotation_euler = (
            0.016 * math.sin(2 * w + 0.3),
            0.022 * math.sin(w + 1.0),
            0.042 * math.sin(w + 0.2),
        )
        head.keyframe_insert("rotation_euler", frame=f)

        tie = objs["tie"]
        tie.rotation_euler = (
            0.035 * math.sin(w + 0.6),
            0.02 * math.sin(w + 0.3),
            0.03 * math.sin(w),
        )
        tie.keyframe_insert("rotation_euler", frame=f)

        hair = objs["hair"]
        hair.rotation_euler = (
            0.018 * math.sin(w + 0.5),
            0.0,
            0.022 * math.sin(w + 0.1),
        )
        hair.keyframe_insert("rotation_euler", frame=f)

        blink = pulse(t, 0.58, 0.055)
        eye_scale = max(0.08, 1.0 - 0.92 * blink)
        for eye in (objs["eyeL"], objs["eyeR"]):
            eye.scale = (1, 1, eye_scale)
            eye.keyframe_insert("scale", frame=f)

    finish_clip(objs, rig, actions, "Idle", frames)
    return "Idle", frames


def animate_greet(objs, rig, frames=24):
    actions = begin_clip(objs, rig, "Greet")
    for f in range(1, frames + 1):
        t = (f - 1) / frames
        w = 2 * math.pi * t

        # dignified hop + squash
        hop = 0.0
        if 0.18 <= t < 0.46:
            u = (t - 0.18) / 0.28
            hop = math.sin(math.pi * u)
        squash = 0.0
        squash += -0.05 * pulse(t, 0.12, 0.07)
        squash += 0.035 * pulse(t, 0.32, 0.10)
        squash += -0.055 * pulse(t, 0.50, 0.07)
        squash += 0.018 * pulse(t, 0.65, 0.06)

        torso = objs["torso"]
        torso.location = rig["torso_base"] + Vector((0, 0, 0.10 * hop))
        torso.scale = (1 - squash * 0.5, 1 - squash * 0.5, 1 + squash)
        torso.rotation_euler = (0.0, 0.04 * math.sin(w) * (0.4 + hop), 0.03 * math.sin(w))
        torso.keyframe_insert("location", frame=f)
        torso.keyframe_insert("scale", frame=f)
        torso.keyframe_insert("rotation_euler", frame=f)

        # approving double nod
        head = objs["head"]
        nod = pulse(t, 0.23, 0.14) + 0.8 * pulse(t, 0.55, 0.14)
        head.rotation_euler = (
            0.13 * nod + 0.02 * math.sin(2 * w),
            0.03 * math.sin(w + 0.2),
            0.05 * math.sin(w),
        )
        head.keyframe_insert("rotation_euler", frame=f)

        tie = objs["tie"]
        tie.rotation_euler = (0.075 * math.sin(2 * w), 0.03 * math.sin(w), 0.04 * math.sin(2 * w + 0.3))
        tie.keyframe_insert("rotation_euler", frame=f)

        hair = objs["hair"]
        hair.rotation_euler = (
            0.05 * math.sin(2 * w + 0.4),
            0.0,
            0.04 * math.sin(2 * w),
        )
        hair.keyframe_insert("rotation_euler", frame=f)

        # confident squint + blink
        squint = 0.74 + 0.05 * math.sin(w)
        blink = pulse(t, 0.66, 0.07)
        eye_z = max(0.08, squint * (1.0 - 0.92 * blink))
        for eye in (objs["eyeL"], objs["eyeR"]):
            eye.scale = (1, 1, eye_z)
            eye.keyframe_insert("scale", frame=f)

    finish_clip(objs, rig, actions, "Greet", frames)
    return "Greet", frames


def render_sprite_clip(rig, cam, clip, frames, cam_loc, cam_target, lens=80, res=512, samples=24):
    out_dir = os.path.join(FRAMES, clip)
    os.makedirs(out_dir, exist_ok=True)
    stage = bpy.data.collections.get("Stage")
    if stage:
        stage.hide_render = True
    configure_render(res, samples, transparent=True)
    cam.data.dof.use_dof = False
    set_camera(cam, cam_loc, cam_target, lens)

    objs = get_animated(rig)
    for key, o in objs.items():
        ad = o.animation_data_create()
        act = bpy.data.actions.get(f"Dorian_{clip}_{key}")
        ad.action = act
        if act and len(act.slots):
            ad.action_slot = act.slots[0]

    for f in range(1, frames + 1):
        bpy.context.scene.frame_set(f)
        render_to(os.path.join(out_dir, f"{clip}_{f:03d}.png"))

    base_pose(objs, rig)
    if stage:
        stage.hide_render = False
    return out_dir


# ─────────────────────────────────────────────────────────────────────────────
# Export
# ─────────────────────────────────────────────────────────────────────────────

def optimize_for_export():
    """Reduce polygon count for web/device delivery after renders are captured."""
    rules = (
        ("Dorian_Head", 0.26),
        ("Dorian_Jacket", 0.40),
        ("Dorian_ArmA", 0.40),
        ("Dorian_ArmB", 0.40),
        ("Dorian_HairCurls", 0.20),
        ("Dorian_HairSpikes", 0.35),
        ("Dorian_HairBase", 0.35),
        ("Dorian_Hand", 0.45),
        ("Dorian_Trouser", 0.50),
        ("Dorian_Shirt", 0.60),
        ("Dorian_Lapel", 0.60),
        ("Dorian_Ear", 0.50),
    )
    coll = bpy.data.collections.get(COLLECTION)
    if not coll:
        return
    for obj in list(coll.all_objects):
        if obj.type != "MESH":
            continue
        ratio = None
        for prefix, r in rules:
            if obj.name.startswith(prefix):
                ratio = r
                break
        if not ratio:
            continue
        mod = obj.modifiers.new("ExportDecimate", "DECIMATE")
        mod.ratio = ratio
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    print("OPTIMIZED_FOR_EXPORT")


def export_glb(rig):
    objs = get_animated(rig)
    base_pose(objs, rig)
    bpy.context.scene.frame_set(1)
    for o in objs.values():
        if o.animation_data:
            o.animation_data.action = None

    bpy.ops.object.select_all(action="DESELECT")
    coll = bpy.data.collections.get(COLLECTION)
    for o in coll.all_objects:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = rig["torso"]

    path = os.path.join(EXPORT, "dorian.glb")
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
    print("GLB_VERIFY", {
        "animations": anims,
        "nodes": len(data.get("nodes", [])),
        "meshes": len(data.get("meshes", [])),
        "images": len(data.get("images", [])),
        "version": version,
    })
    return anims


# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────

def main():
    build_palette()
    rig = build_dorian()
    build_stage()
    build_lighting()
    cam, focus = build_camera()
    configure_render()

    objs = get_animated(rig)
    animate_idle(objs, rig, 36)
    animate_greet(objs, rig, 24)
    base_pose(objs, rig)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, "dorian.blend"))

    if "beauty" in ARGS:
        render_views(cam, focus)

    if "sprites" in ARGS:
        render_sprite_clip(rig, cam, "Idle", 36, (1.7, -8.5, 2.45), (0, 0, 1.46), lens=80)
        render_sprite_clip(rig, cam, "Greet", 24, (1.7, -8.5, 2.45), (0, 0, 1.46), lens=80)

    if "export" in ARGS:
        optimize_for_export()
        glb = export_glb(rig)
        verify_glb(glb)

    print("DONE")


if __name__ == "__main__":
    main()
