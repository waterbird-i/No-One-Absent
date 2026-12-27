"""Prepare the two Tripo characters. Input: a decoded GLB and role; optional yaw in degrees.
Run at the repository root with Blender in background mode.
"""
import sys, math
from pathlib import Path
import bpy
from mathutils import Vector
args=sys.argv[sys.argv.index('--')+1:]
role=args[0]
assert role in ('teacher','student')
source=Path(args[1]).resolve()
yaw=float(args[2]) if len(args)>2 else 0
teacher=role=='teacher'
height=1.82 if teacher else 1.27
target=19500 if teacher else 5900
texture_size=1024 if teacher else 768
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version=0
bpy.ops.import_scene.gltf(filepath=str(source))
bpy.ops.object.select_all(action='DESELECT')
parts=[o for o in bpy.context.scene.objects if o.type=='MESH']
for part in parts:
    part.select_set(True)
bpy.context.view_layer.objects.active=max(parts,key=lambda p:len(p.data.vertices))
bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
if len(parts)>1:
    bpy.ops.object.join()
model=bpy.context.object
model.name=role.title()+'H25'
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
print('Bounds',tuple(model.dimensions),'Input',len(model.data.polygons))
model.rotation_mode='XYZ'
model.rotation_euler.z=math.radians(yaw)
model.scale=(height/model.dimensions.z,)*3
bpy.ops.object.transform_apply(location=False,rotation=True,scale=True)
box=[Vector(v) for v in model.bound_box]
mid=sum(box,Vector())/8
mid.z=min(v.z for v in box)
model.location=-mid
bpy.ops.object.transform_apply(location=True,rotation=False,scale=False)
if not teacher:
    # The generated figure leans on half a writing surface and a stool.
    # Trim these before instancing the complete Blender desk/chair set.
    import bmesh
    bm=bmesh.new()
    bm.from_mesh(model.data)
    remove=[]
    for v in bm.verts:
        x,y,z=v.co
        if ((y < -.132 and .54 < z < .698) or
            (y > -.09 and z < .454) or (y>.317 and z<.836) or (z<.564 and y>.293) or
            (abs(x)>.23 and y<-.122 and z<.71)):
            remove.append(v)
            continue
        # Raise the hands to the new 765 mm writing surface.
        v.co.z += .064*min(1,max(0,(z-.44)/.23))*min(1,max(0,(1.14-z)/.33))
        v.co.y -= .217
    bmesh.ops.delete(bm,geom=remove,context='VERTS')
    # Close the cut at the back and map to an existing swatch on the uniform.
    rim=[e for e in bm.edges if e.is_boundary and all(v.co.y>.083 and v.co.z>.42 for v in e.verts)]
    swatch=min(bm.faces,key=lambda f:(f.calc_center_median()-Vector((-.068,-.106,.923))).length_squared)
    uv=bm.loops.layers.uv.active
    cloth=swatch.loops[0][uv].uv.copy()
    fill=bmesh.ops.holes_fill(bm,edges=rim,sides=0)['faces']
    for f in fill:
        for loop in f.loops:
            loop[uv].uv=cloth
    bmesh.ops.triangulate(bm,faces=fill)
    print('Filled',len(fill))
    # Rebuild the rear of the trousers where the stool joined the clothing.
    # Sample the UV at a thigh, keep the new fabric in the same material.
    knee=min(bm.faces,key=lambda f:(f.calc_center_median()-Vector((.14,-.32,.51))).length_squared)
    navy=knee.loops[0][uv].uv.copy()
    previous=[]
    for h,width,depth in [(.449,.079,.08),(.459,.149,.116),(.50,.184,.126),(.55,.185,.127),(.609,.162,.12),(.65,.116,.09)]:
        ring=[]
        for i in range(18):
            a=2*math.pi*i/18
            ring.append(bm.verts.new((.005+width*math.cos(a),-.006+depth*math.sin(a),h)))
        if previous:
            for i in range(18):
                poly=bm.faces.new((previous[i-1],previous[i],ring[i],ring[i-1]))
                for loop in poly.loops:
                    loop[uv].uv=navy
        previous=ring
    bm.normal_update()
    bm.to_mesh(model.data)
    bm.free()
    model.data.update()
if len(model.data.polygons)>target:
    dec=model.modifiers.new('Web LOD','DECIMATE')
    dec.ratio=target/len(model.data.polygons)
    dec.use_collapse_triangulate=True
    bpy.ops.object.modifier_apply(modifier=dec.name)
for poly in model.data.polygons:
    poly.use_smooth=True
for mat in model.data.materials:
    nodes=mat.node_tree.nodes
    links=mat.node_tree.links
    bs=next(n for n in nodes if n.type=='BSDF_PRINCIPLED')
    # Keep only albedo. Specular, moonlight and the reaction to danger are done in the game.
    albedo=bs.inputs['Base Color'].links[0].from_node
    assert albedo.type=='TEX_IMAGE', albedo.type
    for n in list(nodes):
        if n.type not in ['TEX_IMAGE','BSDF_PRINCIPLED','OUTPUT_MATERIAL'] or n.type=='TEX_IMAGE' and n!=albedo:
            nodes.remove(n)
    bs.inputs['Roughness'].default_value=.94
    bs.inputs['Metallic'].default_value=0
    img=albedo.image
    img.scale(texture_size,texture_size)
    img.pack()
    print('Map',img.name,tuple(img.size))
for z in range(1,19 if teacher else 13):
    pts=[v.co for v in model.data.vertices if abs(v.co.z-z/10)<.045]
    if pts:
        print(z,*(round(f(v[j] for v in pts),3) for j in [0,1] for f in [min,max]))
bpy.ops.wm.save_as_mainfile(filepath=str(Path('models/'+role+'.blend').resolve()))
bpy.ops.export_scene.gltf(filepath=str(Path('public/'+role+'.glb').resolve()),export_format='GLB',
                          export_yup=True,export_image_format='JPEG',export_jpeg_quality=91,use_selection=True)
print('Output',len(model.data.polygons))
# Orthographic inspection views for positioning the rig. They are not shipped with the game.
scene=bpy.context.scene
scene.render.engine='BLENDER_WORKBENCH'
scene.display.shading.color_type='TEXTURE'
scene.display.shading.light='STUDIO'
scene.display.shading.show_shadows=False
scene.render.resolution_percentage=100
scene.render.resolution_x=396
scene.render.resolution_y=524
scene.render.image_settings.file_format='PNG'
bpy.ops.object.camera_add()
cam=bpy.context.object
scene.camera=cam
cam.data.type='ORTHO'
cam.data.ortho_scale=height*1.18
for i,loc in enumerate([(0,-4,0),(4,0,0),(0,4,0),(-4,0,0)]):
    cam.location=Vector(loc)+Vector((0,0,height/2))
    cam.rotation_euler=(-Vector(loc)).to_track_quat('-Z','Y').to_euler()
    scene.render.filepath=str(source.parent/(role+str(i)+'.png'))
    bpy.ops.render.render(write_still=True)
