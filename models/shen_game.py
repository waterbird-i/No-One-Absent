"""从项目根目录运行 blender -b --factory-startup --python-exit-code 1 -P models/shen_game.py。"""
import ast
from tempfile import mkdtemp
from math import exp
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
bpy.ops.wm.open_mainfile(filepath=str(ROOT / 'models/shen-stages-v4.blend'), use_scripts=False)
scene = bpy.data.scenes.new('Shen • Game V1')
bpy.context.window.scene = scene
bpy.context.preferences.filepaths.save_version = 0
source = [o for o in bpy.data.objects if o.name.startswith('B  ')]
rand = Random(601)


def smooth(x):
    t = max(0, min(1, x))
    return t*t*(3-2*t)


def link(name, data):
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return obj


# 从现用骨架读取静止坐标，导入后按骨名重映射，避免依赖 glTF 关节排序。
code = (ROOT / 'src/game/characters.ts').read_text()
bind = ast.literal_eval(code.split('const bind:', 1)[1].split(' = ', 1)[1].split(';', 1)[0])
rig = link('Shen', bpy.data.armatures.new('Shen'))
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
for name, parent, x, y, z in bind:
    bone = rig.data.edit_bones.new(name)
    bone.head = (x, -z, y)
    bone.tail = (x, -z, y+.06)
    if parent >= 0:
        bone.parent = rig.data.edit_bones[bind[parent][0]]
bpy.ops.object.mode_set(mode='OBJECT')
rig.display_type = 'WIRE'
rig.hide_render = True


def material(name, color, texture=None):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = mat.diffuse_color
    if texture:
        node = mat.node_tree.nodes.new('ShaderNodeTexImage')
        node.image = bpy.data.images[texture]
        mat.node_tree.links.new(node.outputs[0], shader.inputs['Base Color'])
    return mat


class Part:
    def __init__(self, name, color, texture=None):
        self.name = 'shen.' + name
        self.material = material(self.name, color, texture)
        self.xyz, self.faces, self.uv, self.weights, self.flow = [], [], [], [], []

    def finish(self):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.xyz, [], self.faces)
        mesh.update()
        uv = mesh.uv_layers.new()
        for loop, value in zip(mesh.loops, uv.data):
            value.uv = self.uv[loop.vertex_index]
        for poly in mesh.polygons:
            poly.use_smooth = True
        if self.flow:
            attr = mesh.color_attributes.new('Flow', 'FLOAT_COLOR', 'POINT')
            for v, d in zip(attr.data, self.flow):
                v.color = (*[(a+1)*.5 for a in d], 1)
        obj = link(self.name, mesh)
        mesh.materials.append(self.material)
        obj.parent = rig
        groups = {n: obj.vertex_groups.new(name=n) for n, *_ in bind}
        for i, weights in enumerate(self.weights):
            for joint, w in weights.items():
                if w > 0:
                    groups[joint].add([i], w, 'REPLACE')
        obj.modifiers.new('Shen', 'ARMATURE').object = rig
        return obj


def simplify(src, limit):
    # 在母版中只求值局部褶皱，去掉展示姿势、细分和实体化。
    bpy.context.window.scene = bpy.data.scenes[0]
    for mod in src.modifiers:
        mod.show_viewport = mod.type == 'ARMATURE' and 'Hand |' in src.name
    dec = src.modifiers.new('Web', 'DECIMATE')
    dec.ratio = min(1, limit / sum(len(p.vertices)-2 for p in src.data.polygons))
    dec.use_collapse_triangulate = True
    deps = bpy.context.evaluated_depsgraph_get()
    obj = src.evaluated_get(deps)
    return obj.to_mesh(), obj


def transfer(part, src, limit, kind):
    m, evaluated = simplify(src, limit)
    offset = len(part.xyz)
    tex = [(0, 0)]*len(m.vertices)
    if m.uv_layers:
        for loop, data in zip(m.loops, m.uv_layers[0].data):
            tex[loop.vertex_index] = tuple(data.uv)
    side = 'L' if src.name.endswith('.L') else 'R'
    wrist = 'windowHand' if side == 'L' else 'grip'
    if kind == 'hand':
        # 指节已经在母版中摆好，先应用掌指骨，再消除整本书的旋转和平移。
        grip = src.parent.pose.bones['grip']
        m.transform(grip.bone.matrix_local @ grip.matrix.inverted())
    for v, uv in zip(m.vertices, tex):
        x, y, h = v.co
        x = -x
        if kind == 'face':
            x -= .013
            y += .018
            skin = {'head': 1}
        elif kind == 'neck':
            t = smooth((h-1.565)/.096)
            x -= .013*t
            y += .018*t
            skin = {'torso': 1-t, 'head': t}
        elif kind == 'hand':
            x *= 1.09
            y = (y+.172)*1.04-.184
            h = .917+(h-.855)*(1.025-.45*smooth((h-.855)/.096))
            skin = {wrist: 1}
        elif kind == 'sleeve':
            t = smooth((1.215-h)/.25)
            x *= 1+.115*t
            y -= .021*t
            h += .05*t
            shoulder = smooth((h-1.36)/.15)
            elbow = smooth((1.33-h)/.21)
            skin = {'torso': shoulder, 'arm'+side: (1-shoulder)*(1-elbow),
                    'forearm'+side: elbow*(1-t), wrist: elbow*t}
        else:
            top = smooth((h-.94)/.22)
            walk = .44*smooth((.93-h)/.67)*smooth(abs(x)/.16)
            skin = {'torso': top, 'pelvis': 1-top-walk, 'legL' if x < 0 else 'legR': walk}
        part.xyz.append((x, y, h))
        part.weights.append(skin)
        part.uv.append(uv)
    # 游戏侧采用左手坐标，镜像后保持外法线朝外。
    part.faces.extend(tuple(offset+i for i in reversed(p.vertices[:])) for p in m.polygons)
    evaluated.to_mesh_clear()
    bpy.context.window.scene = scene


face = Part('portrait', (.53, .44, .38), 'shen-ivory.png')
dress = Part('dress', (.019, .023, .027))
trim = Part('trim', (.04, .045, .04))
neck = Part('neck', (.24, .21, .21))
hands = [Part(name, (.44, .39, .34)) for name in ('windowHand', 'hands')]
for src in source:
    key = src.name[3:].split(' ')[0]
    if key == 'Portrait':
        transfer(face, src, 9300, 'face')
    elif key == '01':
        transfer(dress, src, 6900, 'dress')
    elif key == 'Sleeve':
        transfer(dress, src, 2150, 'sleeve')
    elif key == 'Neck':
        transfer(neck, src, 630, 'neck')
    elif key == 'Hand':
        transfer(hands[int(src.name.endswith('.R'))], src, 3200, 'hand')
    elif key in ('Frog', 'Button', 'Overlap'):
        transfer(trim, src, 125 if key != 'Overlap' else 260, 'dress')
for part in [dress, trim, neck, *hands]:
    part.finish()
head = face.finish()
head.shape_key_add(name='Basis')
smile = head.shape_key_add(name='Smile')
for v in smile.data:
    x, y, h = v.co
    if y < -.025:
        v.co.z += .0048*exp(-((abs(x+.013)-.018)/.011)**2-((h-1.659)/.012)**2)

# 将原生发束采样为发片，保留分缝与鬓角，消除静态歪头姿势在发梢留下的偏移。
base = Part('hair', (.007, .009, .012))
veil = Part('filaments', (.015, .018, .021))


def card(part, path, width, section, lane):
    start = len(part.xyz)
    for i, p in enumerate(path):
        x, y, h = p
        t = i/(len(path)-1)
        direction = (path[min(i+1, len(path)-1)]-path[max(0, i-1)]).normalized()
        across = Vector((1, 0, 0))
        if section <= 4:
            normal = Vector((x+.013, y-.018, max(0, h-1.7)))
            across = normal.cross(direction).normalized()
            if i and across.dot(previous) < 0:
                across.negate()
        previous = across
        radius = width*(1-.97*smooth((t-.69)/.31))
        lock = smooth((1.632-h)/.2)
        tail = smooth((1.42-h)/.52)
        parting = smooth((1.8-h)/.08)*smooth((h-1.54)/.15) if section in (1, 4, 5, 6, 7) else 0
        weights = {'head': (1-lock)*(1-parting), 'fringe' if section in (1, 6) else 'temple': (1-lock)*parting,
                   'locks': lock*(1-tail), 'endsL' if x > 0 else 'endsR': lock*tail}
        for side in (-1, 1):
            part.xyz.append(p+side*radius*across)
            part.uv.append(((lane+.5+side*.455)/8, 1-t))
            part.weights.append(weights)
            part.flow.append((direction.x, direction.z, -direction.y))
        if i:
            j = start+2*i
            part.faces.append((j-2, j-1, j+1, j))


for src in source:
    if src.type != 'CURVES':
        continue
    region = int(src.name.split('• ')[1][:2])
    curves = src.data.curves
    for layer, counts in [(base, [34, 25, 25, 19]), (veil, [32, 16, 16, 19, 14, 10, 10, 10, 8])]:
        if region > len(counts):
            continue
        for index in rand.sample(range(len(curves)), counts[region-1]):
            curve = curves[index]
            path = []
            rows = 23 if region <= 4 else 13
            for j in range(rows+1):
                t = j/rows
                x, y, h = curve.points[round(t*(len(curve.points)-1))].position
                fall = max(0, 1.64-h)
                x += .316*fall
                y += (.115 if region == 1 else -.104)*fall
                if region <= 4:
                    y += (-.024 if region == 1 else .045)*smooth(fall/.24)
                if region in (1, 5, 6, 7) and y < -.07:
                    y -= .008*smooth((1.808-h)/.072)*smooth((h-1.56)/.09)
                path.append(Vector((-x-.013, y+.018, h+.004)))
            width = .012 if layer == base else .008 if region < 6 else .0026
            card(layer, path, width*rand.uniform(.72, 1.22), region, index % 8)
base.finish()
veil.finish()
scene.display.shading.color_type = 'MATERIAL'
scene.display.shading.light = 'STUDIO'
scene.world = bpy.data.worlds.new('Studio')
bpy.context.view_layer.update()
library_file = str(Path(mkdtemp(prefix='shen-game-')) / 'shen-geometry.blend')
bpy.data.libraries.write(library_file, {scene}, compress=True)
bpy.ops.export_scene.gltf(filepath=str(ROOT / 'public/shen-game.glb'), use_active_scene=True,
                          export_animations=False, export_materials='NONE', export_vertex_color='ACTIVE',
                          export_active_vertex_color_when_no_material=True, export_yup=True, export_format='GLB')

# 将独立场景装入带工作区的空工程。保存的游戏版不携带 V4 的相机、灯光和离线发丝。
game_file = str(ROOT / 'models/shen-game.blend')
bpy.ops.wm.read_factory_settings(use_empty=True)
with bpy.data.libraries.load(library_file, link=False) as (library, target):
    target.objects = library.objects
scene = bpy.context.scene
scene.name = 'Shen • Game V1'
for obj in target.objects:
    scene.collection.objects.link(obj)
    if obj.type == 'ARMATURE':
        obj.hide_set(True)
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        space = area.spaces.active
        space.overlay.show_overlays = False
        space.shading.color_type = 'TEXTURE'
        space.shading.light = 'STUDIO'
        view = space.region_3d
        view.view_rotation = (.70710678, .70710678, 0, 0)
        view.view_location = (0, 0, .92)
        view.view_distance = 2.15
        view.view_perspective = 'ORTHO'
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=game_file, compress=True)
