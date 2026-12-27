"""A worn school desk and chair, local +Z is up, front of class is +Y.
Use one vertex-colour mesh to instance the whole set in the browser.
"""
import bpy
import math
import random
from pathlib import Path
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = random.Random(713)
wood = (0.40,0.208,0.095)
edge = (0.204,0.089,0.042)
steel = (0.08,0.128,0.126)
black = (0.018,0.019,0.018)
brass = (0.42,0.29,0.15)
def xyz(p):
    return Vector((p[0], -p[2], p[1]))
def finish(color, bevel=0):
    obj = bpy.context.object
    if bevel:
        mod = obj.modifiers.new('worn edge','BEVEL')
        mod.width = bevel
        mod.segments = 1
        bpy.ops.object.modifier_apply(modifier=mod.name)
    attr=obj.data.color_attributes.new(name='Color',type='FLOAT_COLOR',domain='POINT')
    for vert, c in zip(obj.data.vertices,attr.data):
        factor=rng.uniform(.83,1.05)
        c.color=(*(v*factor for v in color),1)
    return obj
def box(size,p,color,bevel=.002,angle=0):
    bpy.ops.mesh.primitive_cube_add(size=1,location=xyz(p))
    o=bpy.context.object
    o.scale=(size[0],size[2],size[1])
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    o.rotation_euler.x=angle
    return finish(color,bevel)
def bar(p,q,r,color,n=8):
    a=xyz(p)
    b=xyz(q)
    bpy.ops.mesh.primitive_cylinder_add(vertices=n,radius=r,depth=(b-a).length,location=(a+b)*.5)
    bpy.context.object.rotation_euler=(b-a).to_track_quat('Z','Y').to_euler()
    return finish(color)
box((.61,.032,.43),(0,.749,0),wood,.006)
box((.60,.013,.422),(0,.729,0),edge)
box((.57,.015,.387),(0,.611,-.01),edge)
box((.568,.116,.013),(0,.669,-.20),wood)
box((.585,.014,.014),(0,.61,.181),steel)
for s in (-1,1):
    x=s*.272
    box((.015,.115,.395),(s*.279,.669,-.008),edge)
    for t in (-1,1):
        z=t*.157
        bar((x,.724,z),(x,.026,z*1.14),.015,steel)
        bar((x,.031,z*1.14),(x,.002,z*1.14),.019,black)
        bar((x,.57,z*1.028),(x,.60,z*1.023),.0165,brass)
        bar((x,.763,z),(x,.766,z),.005,brass)
    bar((x,.145,-.17),(x,.145,.17),.011,steel)
    bar((s*.157,.413,.59),(s*.157,.877,.638),.012,steel)
    for t in (-1,1):
        bar((s*.154,.43,.45+t*.134),(s*.18,.019,.45+t*.164),.012,steel)
        bar((s*.18,.026,.45+t*.164),(s*.18,.001,.45+t*.164),.015,black)
    bar((s*.165,.222,.305),(s*.165,.222,.595),.009,steel)
    bar((s*.155,.416,.305),(s*.155,.416,.595),.013,steel)
bar((-.272,.36,-.171),(.272,.36,-.171),.012,steel)
bar((-.175,.14,.601),(.175,.14,.601),.009,steel)
for i in range(4):
    box((.366,.023,.084),(0,.44,.45+(i-1.5)*.086),wood,.004)
for i in range(2):
    z=.601+i*.011
    y=.759+i*.086
    box((.386,.081,.024),(0,y,z),wood,.005,.11)
    for s in (-1,1):
        bar((s*.157,y,z+.011),(s*.157,y,z+.017),.006,brass)
# Bag hook
bar((.285,.685,.1),(.32,.685,.1),.005,brass)
bar((.32,.685,.1),(.32,.70,.1),.005,brass)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
bpy.ops.object.join()
obj=bpy.context.object
obj.name='SchoolSet'
m=bpy.data.materials.new('PaintedFurniture')
m.use_nodes=True
vc=m.node_tree.nodes.new('ShaderNodeVertexColor')
vc.layer_name='Color'
m.node_tree.links.new(vc.outputs['Color'],m.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
obj.data.materials.append(m)
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(Path("models/classroom.blend").resolve()))
bpy.ops.export_scene.gltf(filepath=str(Path("public/furniture.glb").resolve()),export_format='GLB',export_yup=True)
