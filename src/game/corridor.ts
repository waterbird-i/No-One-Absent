import { Color3, Mesh, MeshBuilder, StandardMaterial, type Scene } from '../babylon';
import type { ClassroomLayout, Point2 } from '../core';
import { hex, Kit, vertexColorMaterial } from './lowpoly';

const clamp = (n: number) => Math.max(0, Math.min(1, n));

/** 右侧三扇内窗。门扇单独留轴，其余静态构件按材质合批。 */
export function buildCorridor(scene: Scene, l: ClassroomLayout, shell: Kit, vc: StandardMaterial) {
  const x = l.hallWallX, t = l.wallThickness, mid = x - t / 2;
  const sill = l.hallSill, low = l.hallClearBottom, high = l.hallClearTop, top = l.hallTransom;
  const width = l.hallWindowWidth;
  const frame = hex('#354941'), edge = hex('#7a8370'), rust = hex('#70452e'), enamel = hex('#30524b');
  const brass = hex('#b39a6d'), paint = hex('#aaa994'), trim = hex('#304d42');
  const backing = new Kit(scene, 'hall.back');
  const lamps = new Kit(scene, 'hall.tubes');
  const panes: Mesh[] = [];
  for (const p of l.hallPanels) {
    shell.box(paint, [t, p.top - p.bottom, p.width], [mid, (p.bottom + p.top) / 2, p.z]);
    if (p.bottom !== 0) continue;
    shell.box(enamel, [.02, sill, p.width], [x + .01, sill / 2, p.z]);
    shell.box(trim, [.03, .035, p.width], [x + .016, sill, p.z]);
    shell.box(frame, [.04, .088, p.width], [x + .021, .044, p.z]);
  }
  for (const z of l.hallWindows) {
    // 下段磨砂玻璃完全遮挡；中段没有横穿老师眼睛的假窗棂。
    shell.box(hex('#517675'), [.025, low - sill, width], [mid, (low + sill) / 2, z]);
    shell.box(edge, [.31, .042, width + .12], [x - .04, sill + .012, z]);
    for (const y of [sill + .04, low - .021, high + .021, top - .02]) {
      shell.box(frame, [.126, .042, width], [mid, y, z]);
      shell.box(edge, [.014, .009, width], [mid + .065, y + .014, z]);
    }
    for (const side of [-1, 1]) {
      const jamb = z + side * (width / 2 - .0225);
      shell.box(frame, [.215, top - sill, .045], [mid, (top + sill) / 2, jamb]);
      shell.box(edge, [.022, top - sill, .015], [x + .011, (top + sill) / 2, jamb]);
      for (let i = 0; i < 5; i++) {
        shell.box(rust, [.013, .032 + .02 * (i % 2), .009], [x + .018, low + i * .23, jamb + .006]);
      }
      shell.box(frame, [.063, top - high, .03], [mid, (top + high) / 2, z + side * .29]);
      shell.box(brass, [.067, .084, .027], [x + .012, low + .062, jamb]);
    }
    // 第二层玻璃留出干净的视线，只保留很薄的冷色反光。
    const panel = MeshBuilder.CreatePlane('hall.pane', { width, height: top - low }, scene);
    panel.rotation.y = -Math.PI / 2;
    panel.position.set(mid, (top + low) / 2, z);
    panes.push(panel);
  }
  const glass = Mesh.MergeMeshes(panes, true, true)!;
  const tint = new StandardMaterial('hall.glass', scene);
  tint.emissiveColor = hex('#58807a');
  tint.specularColor = Color3.Black();
  tint.disableLighting = true;
  tint.alpha = .073;
  glass.material = tint;
  glass.name = 'hall.glass';
  glass.isPickable = false;
  glass.freezeWorldMatrix();

  const doors = l.hallDoors.map((z, i) => {
    const h = l.hallDoorHeight, w = l.hallDoorWidth, sign = i ? -1 : 1;
    for (const side of [-1, 1]) {
      shell.box(rust, [.25, h, .064], [mid, h / 2, z + side * w / 2]);
    }
    shell.box(rust, [.25, .076, w + .064], [mid, h, z]);
    const leaf = new Kit(scene, 'hall.leaf');
    leaf.box(hex('#834933'), [.052, h - .04, w - .064], [0, h / 2, sign * w / 2]);
    for (const side of [-1, 1]) {
      leaf.box(rust, [.017, .23, w - .08], [.033 * side, .14, sign * w / 2]);
      leaf.box(frame, [.023, .52, .42], [.032 * side, 1.56, sign * w / 2]);
      leaf.box(hex('#446460'), [.012, .446, .354], [.048 * side, 1.56, sign * w / 2]);
      leaf.box(brass, [.053, .14, .047], [.051 * side, .998, sign * .846]);
      leaf.box(brass, [.042, .028, .132], [.09 * side, 1.018, sign * .803]);
    }
    const door = leaf.merge('hall.door.' + i, vc);
    door.position.set(mid, 0, z - sign * w / 2);
    door.isPickable = false;
    return { door, z, sign };
  });

  // 走廊向两端延伸。远墙保留对面班级的门、气窗、布告栏和老式灯槽。
  const back = x - 2.53, center = (x + back) / 2;
  const dark = hex('#233535'), lime = hex('#818e7f'), tile = hex('#555f55');
  backing.box(lime, [.16, l.height, 14], [back - .08, l.height / 2, 0]);
  backing.box(enamel, [.04, 1.04, 14], [back + .02, .52, 0]);
  backing.box(frame, [.07, .05, 14], [back + .046, 1.04, 0]);
  backing.box(tile, [2.54, .05, 14], [center, -.026, 0]);
  backing.box(lime, [2.54, .05, 14], [center, l.height, 0]);
  for (const side of [-1, 1]) backing.box(dark, [2.54, l.height, .1], [center, l.height / 2, side * 6.9]);
  for (let j = -10; j <= 10; j++) backing.box(frame, [2.54, .004, .009], [center, .001, .64 * j]);
  for (const z of [-3.3, 0, 3.3]) {
    backing.box(dark, [.056, 2.16, 1.04], [back + .057, 1.08, z - .84]);
    backing.box(hex('#594137'), [.037, 2.08, .914], [back + .092, 1.04, z - .84]);
    backing.box(dark, [.025, .49, .37], [back + .121, 1.55, z - .84]);
    backing.box(brass, [.062, .027, .127], [back + .138, 1, z - .51]);
    backing.box(frame, [.091, .84, 1.42], [back + .064, 1.61, z + .75]);
    backing.box(enamel, [.043, .74, 1.31], [back + .105, 1.61, z + .75]);
    for (let j = 0; j < 4; j++) {
      const paper = j === 2 ? hex('#ad795b') : hex('#bbbba3');
      backing.box(paper, [.005, .32 + (j % 2) * .085, .236], [back + .132, 1.67 - .033 * j, z + .323 + j * .28], [.032 * (j - 2), 0, 0]);
      for (let k = 0; k < 4; k++) backing.box(edge, [.002, .012, .165], [back + .136, 1.73 - .033 * j - .031 * k, z + .323 + j * .28]);
    }
    backing.box(dark, [.085, .16, 1.72], [back + .05, 2.316, z + .15]);
    lamps.box(hex('#a0d8cc'), [.022, .048, 1.54], [back + .115, 2.306, z + .15]);
    backing.box(dark, [.266, .087, 1.69], [center, 2.88, z]);
    for (const dx of [-.065, .065]) lamps.box(hex('#b8eddb'), [.048, .054, 1.5], [center + dx, 2.814, z]);
    backing.box(trim, [.19, l.height, .21], [back + .108, l.height / 2, z + 1.58]);
  }
  const walls = vertexColorMaterial(scene, 'hall.backdrop');
  const backdrop = backing.merge('hall.backdrop', walls);
  const tube = vertexColorMaterial(scene, 'hall.tube');
  tube.disableLighting = true;
  const fixtures = lamps.merge('hall.tubes', tube);
  for (const mesh of [backdrop, fixtures]) {
    mesh.isPickable = false;
    mesh.freezeWorldMatrix();
  }

  let power = 1;
  return (dt: number, teacher: Point2 | undefined, level: number, darkHall: boolean) => {
    power += ((darkHall ? 0 : 1) - power) * (1 - Math.exp(-8 * dt));
    const light = power * level;
    tube.emissiveColor.set(.65 * light, light, .92 * light);
    walls.emissiveColor.set(.013 + .19 * light, .026 + .33 * light, .029 + .295 * light);
    walls.diffuseColor.setAll(.14 + .75 * light);
    tint.alpha = .03 + .043 * light;
    for (const { door, z, sign } of doors) {
      const distance = teacher ? Math.hypot(teacher.x - mid, teacher.z - z) : Infinity;
      const open = clamp((1.25 - distance) / .79);
      door.rotation.y = -sign * 1.49 * open * open * (3 - 2 * open);
    }
  };
}
