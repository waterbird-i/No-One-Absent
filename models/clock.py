"""Rebuild the Tripo reference as a lightweight desk prop with a UV-projected dial."""
import bpy, os
from math import sin, cos, pi
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
def material(name, color, metal):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    bs=m.node_tree.nodes['Principled BSDF']
    bs.inputs['Base Color'].default_value=(*color,1)
    bs.inputs['Metallic'].default_value=metal
    bs.inputs['Roughness'].default_value=.37
    bs.inputs['Emission Color'].default_value=(*color,1)
    bs.inputs['Emission Strength'].default_value=.11
    return m
gold=material('Aged brass',(.74,.38,.09),.45)
red=material('Crimson enamel',(.60,.022,.015),.24)
black=material('Tarnish',(.057,.027,.012),.2)
dial=material('Tripo dial',(1,1,1),0)
nodes=dial.node_tree.nodes
tex=nodes.new('ShaderNodeTexImage')
tex.image=bpy.data.images.load(os.path.abspath('models/tripo-clock.webp'))
tex.image.pack()
for key in ['Base Color','Emission Color']:
    dial.node_tree.links.new(tex.outputs['Color'], nodes['Principled BSDF'].inputs[key])
nodes['Principled BSDF'].inputs['Emission Strength'].default_value=.42
nodes['Principled BSDF'].inputs['Roughness'].default_value=.94
def finish(m):
    o=bpy.context.object
    o.data.materials.append(m)
    for f in o.data.polygons: f.use_smooth=len(f.vertices)<=4
    return o
def rod(a,b,r,m,n=12):
    d=Vector(b)-Vector(a)
    bpy.ops.mesh.primitive_cylinder_add(vertices=n,radius=r,depth=d.length,location=(Vector(a)+Vector(b))*.5)
    o=finish(m)
    o.rotation_euler=d.to_track_quat('Z','Y').to_euler()
    return o
def orb(p,r,m):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16,ring_count=8,radius=r,location=p)
    finish(m)
def ring(center,r,t,m):
    bpy.ops.mesh.primitive_torus_add(major_radius=r,minor_radius=t,major_segments=56,minor_segments=8,location=center,rotation=(pi/2,0,0))
    finish(m)
# Turned case and front bezel, in millimetres.
body=rod((0,16,59),(0,-14,59),49,red,64)
for y in [13,-13]: ring((0,y,59),46,3.5,red)
rod((0,-14,59),(0,-16,59),46,gold,64)
rod((0,-16,59),(0,-17,59),44,black,64)
ring((0,-17,59),44.8,1.65,gold)
# Sample the original face ellipse directly in the Tripo reference.
bpy.ops.mesh.primitive_circle_add(vertices=64,radius=41,fill_type='NGON',location=(0,-17.3,59),rotation=(pi/2,0,0))
o=finish(dial)
uv=o.data.uv_layers.active or o.data.uv_layers.new()
w,h=tex.image.size
print('Preview',w,h)
for loop in o.data.loops:
    v=o.data.vertices[loop.vertex_index].co
    uv.data[loop.index].uv=((287+v.x/41*158)/w,1-(454-v.y/41*169)/h)
for s in [-1,1]:
    for y in [-9,9]:
        rod((s*24,y,23),(s*35,y,3),2.8,gold)
        orb((s*35,y,3),3,gold)
    # Domed bells tilted away from the hammer.
    axis=Vector((s*.45,0,.893))
    p=Vector((s*29,0,108))
    rod(p-axis*19,p+axis*17,2.5,gold)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32,ring_count=12,location=p)
    bell=finish(gold)
    for v in bell.data.vertices:
        v.co.x*=21
        v.co.y*=21
        v.co.z=max(-.2,v.co.z*13)
    bell.rotation_euler=axis.to_track_quat('Z','Y').to_euler()
    rod(p-axis,p+axis,21.3,gold,32)
    rod(p-1.2*axis,p-axis,19,black,32)
    last=(s*29,2,111)
    for i in range(13):
        a=i*pi/24
        point=(s*26*cos(a),2,115+30*sin(a))
        rod(last,point,1.65,gold,8)
        last=point
rod((0,0,105),(0,0,117),1.1,gold)
rod((-7,0,117),(7,0,117),2.4,gold)
bpy.ops.object.select_all(action='SELECT')
bpy.context.view_layer.objects.active=body
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
bpy.ops.object.join()
body.name='TwinBell'
body.scale=(.001,)*3
bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('models/clock.blend'))
bpy.ops.export_scene.gltf(filepath=os.path.abspath('public/clock.glb'),export_format='GLB',export_image_format='JPEG',export_jpeg_quality=91,export_yup=True)
