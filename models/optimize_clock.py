"""Run from project root after decoding the meshopt GLB as described in README.
Keep the original Tripo mesh and texture files intact.
"""
import bpy
import sys
from pathlib import Path
from mathutils import Vector

source = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
out = Path("public/clock-h25.glb").resolve()
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.import_scene.gltf(filepath=str(source))
bpy.ops.object.select_all(action="DESELECT")
parts = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
if not parts:
    raise RuntimeError("No meshes in Tripo GLB")
for part in parts:
    part.select_set(True)
bpy.context.view_layer.objects.active = max(parts, key=lambda p: len(p.data.vertices))
bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
if len(parts) > 1:
    bpy.ops.object.join()
obj = bpy.context.object
obj.name = "TwinBellH25"
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
print("Source dimensions", tuple(obj.dimensions))
# Pivot at the middle of the feet for the shivering animation.
bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
obj.scale = (0.145 / obj.dimensions.z,) * 3
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
bb = [Vector(corner) for corner in obj.bound_box]
center = sum(bb, Vector((0, 0, 0))) / 8
center.z = min(v.z for v in bb)
obj.location = -center
bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
print("Original faces", len(obj.data.polygons))
if len(obj.data.polygons) > 10000:
    dec = obj.modifiers.new("Web", "DECIMATE")
    dec.ratio = 10000 / len(obj.data.polygons)
    dec.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=dec.name)
print("Web faces", len(obj.data.polygons))
for p in obj.data.polygons:
    p.use_smooth = True
for mat in obj.data.materials:
    if not mat or not mat.use_nodes:
        continue
    nodes = mat.node_tree.nodes
    shader = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    for key in ["Metallic", "Roughness", "Normal"]:
        for link in list(shader.inputs[key].links):
            mat.node_tree.links.remove(link)
    shader.inputs["Metallic"].default_value = .10
    shader.inputs["Roughness"].default_value = .56
    color = shader.inputs["Base Color"]
    if color.is_linked:
        mat.node_tree.links.new(color.links[0].from_socket, shader.inputs["Emission Color"])
        shader.inputs["Emission Strength"].default_value = .22
    for n in list(nodes):
        if n.type == "TEX_IMAGE" and n.image:
            img = n.image
            print("Map", img.name, tuple(img.size))
            if max(img.size) > 512:
                factor = 512 / max(img.size)
                img.scale(*(max(1, round(v * factor)) for v in img.size))
                img.pack()
bpy.ops.wm.save_as_mainfile(filepath=str(Path("models/clock-h25.blend").resolve()))
bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", use_selection=True,
                          export_image_format="JPEG", export_jpeg_quality=88)
print("Web GLB", out.stat().st_size)
