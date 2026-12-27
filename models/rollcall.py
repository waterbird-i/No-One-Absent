"""Run in Blender 4.5 from the project root. The face looks along -Y."""
import bpy, math, random, os
from mathutils import Vector
from math import sin, cos, pi
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = random.Random(713)
def paint(name, rgb, glow=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = (*rgb,1)
    p.inputs['Roughness'].default_value = .79
    p.inputs['Emission Color'].default_value = (*rgb,1)
    p.inputs['Emission Strength'].default_value = glow
    return m
ink = paint('India ink', (.003,.005,.008))
hair = paint('Wet hair', (.012,.018,.022))
bone = paint('Porcelain', (.78,.75,.62), .27)
ash = paint('Bone', (.35,.39,.33),.14)
blood = paint('Seal wax', (.51,.011,.008),.4)
ember = paint('Witness', (1,.035,.016), 4)
def finish(name,m):
    o = bpy.context.object
    o.name = name
    o.data.materials.append(m)
    for f in o.data.polygons: f.use_smooth = True
    return o
def ball(name,p,s,m,tilt=0,n=16):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=n,ring_count=n//2,location=p)
    o = finish(name,m)
    o.scale = s
    o.rotation_euler.y = tilt
    return o
def line(name,points,radii,m,n=7):
    # Tapered ribbon or strand following a path
    verts=[]; faces=[]
    for i,pt in enumerate(points):
        axis=(Vector(points[min(i+1,len(points)-1)])-Vector(points[max(0,i-1)])).normalized()
        a=axis.orthogonal().normalized() if not i else (a-axis*axis.dot(a)).normalized()
        b=axis.cross(a)
        for j in range(n):
            t=2*pi*j/n
            verts.append(Vector(pt)+radii[i]*(a*cos(t)+b*sin(t)))
            if i:
                u=i*n+j; v=i*n+(j+1)%n
                faces.append((u-n,v-n,v,u))
    faces.extend([tuple(reversed(range(n))),tuple(range(len(verts)-n,len(verts)))])
    data=bpy.data.meshes.new(name)
    data.from_pydata(verts,[],faces)
    data.materials.append(m)
    for f in data.polygons: f.use_smooth=True
    obj=bpy.data.objects.new(name,data)
    bpy.context.collection.objects.link(obj)
ball('Crown',(0,.032,.02),(.119,.11,.149),ink,n=32)
face=ball('Mask',(0,-.026,0),(.094,.082,.129),bone,n=48)
for v in face.data.vertices:
    v.co.x*=1+.25*min(0,v.co.z)
ball('Neck',(0,.02,-.174),(.047,.053,.115),ash)
ball('Mantle',(0,.05,-.286),(.245,.104,.105),ink)
line('Robe',[(0,.05,-.25),(0,.05,-.4),(0,.10,-.68),(0,.12,-1.05)],[.17,.134,.15,.22],ink,24)
line('Collar',[(0,.02,-.143),(0,.02,-.155),(0,.02,-.22),(0,.02,-.29)],[.064,.062,.068,.111],hair,20)
for i in range(6):
    z=-.25-i*.043
    ball('Button',(0,-.123,z),(.005,.005,.006),blood,n=10)
for sign in [-1,1]:
    x=sign*.04
    ball('Socket',(x,-.099,.019),(.030,.008,.013),ink,-sign*.14)
    ball('Pupil',(x,-.108,.019),(.003,.002,.004),ember,n=12)
    line('Tear',[(x,-.1,.014),(x,-.103,-.008),(x*.91,-.099,-.044),(x*1.05,-.086,-.071)],[.004,.002,.0015,0],blood)
    line('Crack',[(x,-.101,.027),(x*.72,-.099,.05),(x*.82,-.093,.065),(x*.48,-.083,.09)],[.002,.001,.001,0],ink)
    for i in range(46):
        a=rng.uniform(-.64,1.45); r=rng.uniform(.102,.127)
        u=sign*r*cos(a); y=r*sin(a)
        z=rng.uniform(-.69,-.24)
        line('Locks',[(sign*.022,.012,.146),(u*.72,y-.005,.116),(u,y,.06),
                      (u*1.05,y,-.06),(u*1.22,y-.038,-.189),(u*1.55,y-.066,z)],
             [.008,.017,.015,.009,.008,0],hair if i%4==0 else ink)
    for i in range(9):
        xx=sign*rng.uniform(.019,.104)
        line('Bangs',[(sign*.01,0,.148),(xx*.64,-.079,.108),(xx,-.112,.065),(xx*1.18,-.118,rng.uniform(-.068,.054))],[.009,.012,.006,0],ink)
    line('Sleeve',[(sign*.15,.04,-.27),(sign*.246,0,-.315),(sign*.28,-.04,-.47),(sign*.215,-.145,-.30)],[.076,.05,.045,.049],ink,14)
    line('Wrist',[(sign*.215,-.145,-.32),(sign*.183,-.146,-.21),(sign*.167,-.148,-.136)],[.02,.013,.021],ash)
    ball('Palm',(sign*.17,-.15,-.129),(.035,.015,.05),ash)
    for j in range(5):
        u=sign*(.137+j*.015)
        tip=-.02-.014*abs(j-2)
        line('Finger',[(u,-.15,-.127),(u,-.159,-.086),(u*1.05,-.161,tip),(u*1.00,-.18,tip+.025)],
             [.008,.006,.0045,.002],bone)
        line('Nail',[(u,-.18,tip+.025),(u*.96,-.188,tip+.04)],[.003,0],ink)
    for i in range(4):
        d=.045+i*.026
        line('Red thread',[(sign*.184,-.167,-d),(0,-.18,-d-.03),(-sign*.18,-.168,-.136+i*.024)],[.00085]*3,blood,5)
ball('Silence',(0,-.099,-.057),(.013,.007,.024),ink)
for i in range(4):
    z=-.041-i*.009
    line('Stitch',[(-.021,-.1,z),(.021,-.105,z-.006)],[.0015]*2,blood)
bpy.ops.object.select_all(action='SELECT')
bpy.context.view_layer.objects.active=face
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
bpy.ops.object.join()
face.name='RollCall'
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('models/rollcall.blend'))
bpy.ops.export_scene.gltf(filepath=os.path.abspath('public/rollcall.glb'),export_format='GLB',export_yup=True)
