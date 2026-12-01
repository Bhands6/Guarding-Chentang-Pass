/**
 * 卡通敌人几何工厂（社区需求 #1：怪物要"卡通小人"，不要单几何体模型）。
 *
 * 做法：每个敌人类型 = 多个基础几何（球/盒/锥/柱）按关节拼装 —— 圆身、大脑袋、
 * 白眼珠黑瞳、前伸的臂、斗笠/盔缨 —— 再 merge 成**单个** BufferGeometry，颜色烘进顶点色。
 *
 * 关键约束：
 *  - 仍然保持「一个类型一个 InstancedMesh」的架构，draw calls 不变（4 个敌人 mesh）；
 *  - 几何原点在**脚底**、朝向 +Z（与 makeRotationY(angle) 约定一致），
 *    所以 EnemyRenderer 的 y 偏移只剩 bob，不再需要 footOffset；
 *  - 全部在构造期执行，热循环零分配不变。
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { EnemyTypeId } from '../config/enemies';

type RGB = [number, number, number];

/** 造一个几何体：应用位移/旋转/缩放，并把颜色烘进顶点色。 */
function part(
  geo: THREE.BufferGeometry,
  hex: number,
  pos: RGB,
  rot?: RGB,
  scale?: RGB,
): THREE.BufferGeometry {
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rot?.[0] ?? 0, rot?.[1] ?? 0, rot?.[2] ?? 0),
  );
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    q,
    new THREE.Vector3(scale?.[0] ?? 1, scale?.[1] ?? 1, scale?.[2] ?? 1),
  );
  geo.applyMatrix4(m);

  const r = ((hex >> 16) & 0xff) / 255;
  const g = ((hex >> 8) & 0xff) / 255;
  const b = (hex & 0xff) / 255;
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = r;
    arr[i * 3 + 1] = g;
    arr[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

export class CharacterFactory {
  private readonly cache = new Map<EnemyTypeId, THREE.BufferGeometry>();

  /** 取该类型的合成几何（带缓存；几何由调用方 dispose 时走 EnemyRenderer.dispose）。 */
  get(type: EnemyTypeId): THREE.BufferGeometry {
    let geo = this.cache.get(type);
    if (!geo) {
      geo = this.build(type);
      this.cache.set(type, geo);
    }
    return geo;
  }

  dispose(): void {
    this.cache.forEach((g) => g.dispose());
    this.cache.clear();
  }

  // ------------------------------------------------------------------
  //  下面是四个卡通小人的拼装（坐标：y=0 脚底，+Z 为脸朝向）
  // ------------------------------------------------------------------

  private build(type: EnemyTypeId): THREE.BufferGeometry {
    const parts =
      type === 'normal'
        ? this.stoneSoldier()
        : type === 'fast'
          ? this.windWraith()
          : type === 'elite'
            ? this.armoredGuard()
            : this.dragonKing();

    const merged = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (!merged) throw new Error(`CharacterFactory: ${type} 合并失败`);
    merged.computeBoundingSphere();
    return merged;
  }

  private sph(r: number, hex: number, pos: RGB, scale?: RGB): THREE.BufferGeometry {
    return part(new THREE.SphereGeometry(r, 10, 8), hex, pos, undefined, scale);
  }

  private bx(w: number, h: number, d: number, hex: number, pos: RGB, rot?: RGB): THREE.BufferGeometry {
    return part(new THREE.BoxGeometry(w, h, d), hex, pos, rot);
  }

  private cn(r: number, h: number, hex: number, pos: RGB, rot?: RGB): THREE.BufferGeometry {
    return part(new THREE.ConeGeometry(r, h, 8), hex, pos, rot);
  }

  private cyl(rt: number, rb: number, h: number, hex: number, pos: RGB): THREE.BufferGeometry {
    return part(new THREE.CylinderGeometry(rt, rb, h, 8), hex, pos);
  }

  /** 一对卡通眼睛：白眼珠 + 黑瞳（瞳贴在眼珠前方 +Z）。 */
  private eyes(
    list: THREE.BufferGeometry[],
    y: number,
    z: number,
    spread: number,
    r: number,
    white = 0xf5f2ea,
    pupil = 0x14100c,
  ): void {
    for (const sx of [-1, 1]) {
      list.push(this.sph(r, white, [sx * spread, y, z]));
      list.push(this.sph(r * 0.52, pupil, [sx * spread, y, z + r * 0.72]));
    }
  }

  /** 石俑兵：圆袍小僵尸 —— 斗笠 + 前伸双臂 + 大脑袋，冷白偏蓝。 */
  private stoneSoldier(): THREE.BufferGeometry[] {
    const robe = 0x8fa8d8;
    const robeDark = 0x43598c;
    const skin = 0xeadbc4;
    const hat = 0x2f3d5e;
    const dark = 0x161e2e;
    const p: THREE.BufferGeometry[] = [];

    // 短腿
    p.push(this.bx(0.16, 0.36, 0.18, dark, [-0.15, 0.18, 0]));
    p.push(this.bx(0.16, 0.36, 0.18, dark, [0.15, 0.18, 0]));
    // 圆袍身体
    p.push(this.sph(0.3, robe, [0, 0.78, 0], [1, 1.25, 0.9]));
    // 前伸双臂（僵尸式）
    p.push(this.bx(0.13, 0.13, 0.46, skin, [-0.24, 0.94, 0.22]));
    p.push(this.bx(0.13, 0.13, 0.46, skin, [0.24, 0.94, 0.22]));
    // 袖口
    p.push(this.sph(0.11, robeDark, [-0.24, 0.94, 0.42]));
    p.push(this.sph(0.11, robeDark, [0.24, 0.94, 0.42]));
    // 大脑袋
    p.push(this.sph(0.26, skin, [0, 1.36, 0]));
    this.eyes(p, 1.4, 0.2, 0.1, 0.06);
    // 斗笠：帽檐 + 帽顶
    p.push(this.cyl(0.34, 0.34, 0.05, hat, [0, 1.56, 0]));
    p.push(this.cn(0.24, 0.28, hat, [0, 1.72, 0]));
    return p;
  }

  /** 疾风傀：尖帽幽灵 —— 锥形下摆 + 小披风翅 + 飘带，青绿。 */
  private windWraith(): THREE.BufferGeometry[] {
    const body = 0x58e0c4;
    const crest = 0x1f7a68;
    const p: THREE.BufferGeometry[] = [];

    // 锥形下摆（尖朝下）
    p.push(this.cn(0.3, 0.85, body, [0, 0.62, 0], [Math.PI, 0, 0]));
    // 圆头身
    p.push(this.sph(0.26, body, [0, 1.15, 0], [1, 1.1, 0.95]));
    // 尖帽（略后仰）
    p.push(this.cn(0.16, 0.36, crest, [0, 1.52, -0.03], [-0.35, 0, 0]));
    // 小翅膀
    p.push(this.bx(0.36, 0.05, 0.16, crest, [-0.33, 1.02, -0.05], [0, 0, 0.5]));
    p.push(this.bx(0.36, 0.05, 0.16, crest, [0.33, 1.02, -0.05], [0, 0, -0.5]));
    // 飘带
    p.push(this.bx(0.12, 0.05, 0.55, crest, [0, 0.98, -0.42]));
    this.eyes(p, 1.2, 0.2, 0.09, 0.055);
    return p;
  }

  /** 甲胄卫：重甲武卒 —— 护肩 + 胸甲 + 双角盔 + 拳头，暖橙。 */
  private armoredGuard(): THREE.BufferGeometry[] {
    const armor = 0xd08a3c;
    const armorDark = 0x6e3d12;
    const skin = 0xe6c193;
    const horn = 0x2c2016;
    const dark = 0x241608;
    const p: THREE.BufferGeometry[] = [];

    // 粗腿
    p.push(this.bx(0.24, 0.5, 0.26, armorDark, [-0.22, 0.25, 0]));
    p.push(this.bx(0.24, 0.5, 0.26, armorDark, [0.22, 0.25, 0]));
    // 腰带
    p.push(this.bx(0.8, 0.14, 0.5, dark, [0, 0.72, 0]));
    // 躯干甲
    p.push(this.bx(0.92, 0.78, 0.56, armor, [0, 1.14, 0]));
    p.push(this.bx(0.62, 0.32, 0.12, armorDark, [0, 1.22, 0.3]));
    // 护肩 + 垂臂 + 拳头
    p.push(this.sph(0.21, armor, [-0.52, 1.52, 0]));
    p.push(this.sph(0.21, armor, [0.52, 1.52, 0]));
    p.push(this.bx(0.17, 0.52, 0.17, armorDark, [-0.54, 1.06, 0]));
    p.push(this.bx(0.17, 0.52, 0.17, armorDark, [0.54, 1.06, 0]));
    p.push(this.sph(0.15, skin, [-0.54, 0.74, 0]));
    p.push(this.sph(0.15, skin, [0.54, 0.74, 0]));
    // 头 + 盔
    p.push(this.sph(0.24, skin, [0, 1.8, 0]));
    p.push(this.sph(0.26, armor, [0, 1.94, 0], [1, 0.72, 1]));
    // 盔檐阴影条
    p.push(this.bx(0.36, 0.09, 0.08, dark, [0, 1.82, 0.2]));
    this.eyes(p, 1.78, 0.23, 0.09, 0.05);
    // 双角
    p.push(this.cn(0.07, 0.32, horn, [-0.2, 2.08, 0], [0, 0, 0.5]));
    p.push(this.cn(0.07, 0.32, horn, [0.2, 2.08, 0], [0, 0, -0.5]));
    return p;
  }

  /** 敖闰：龙君 —— 大身躯 + 长吻 + 双角 + 背棘 + 尾巴，紫鳞金瞳。 */
  private dragonKing(): THREE.BufferGeometry[] {
    const main = 0x9440d8;
    const belly = 0xd9baff;
    const horn = 0x2c1850;
    const dark = 0x2a0f4e;
    const p: THREE.BufferGeometry[] = [];

    // 四肢（粗短）
    p.push(this.bx(0.5, 0.8, 0.6, dark, [-0.62, 0.4, 0.35]));
    p.push(this.bx(0.5, 0.8, 0.6, dark, [0.62, 0.4, 0.35]));
    p.push(this.bx(0.45, 0.7, 0.55, dark, [-0.55, 0.35, -0.55]));
    p.push(this.bx(0.45, 0.7, 0.55, dark, [0.55, 0.35, -0.55]));
    // 躯干 + 腹部
    p.push(this.sph(1.15, main, [0, 1.95, 0], [1, 1, 1.2]));
    p.push(this.sph(0.8, belly, [0, 1.72, 0.5], [1, 0.9, 0.8]));
    // 背棘（沿背脊三枚）
    p.push(this.cn(0.14, 0.42, horn, [0, 3.02, -0.25], [-0.55, 0, 0]));
    p.push(this.cn(0.13, 0.38, horn, [0, 2.62, -0.72], [-0.55, 0, 0]));
    p.push(this.cn(0.12, 0.34, horn, [0, 2.24, -1.12], [-0.55, 0, 0]));
    // 头 + 吻
    p.push(this.sph(0.72, main, [0, 3.05, 0.95]));
    p.push(this.bx(0.55, 0.3, 0.75, main, [0, 2.92, 1.72]));
    // 双角（后掠）
    p.push(this.cn(0.13, 1.0, horn, [-0.34, 3.6, 0.55], [-0.7, 0, 0.35]));
    p.push(this.cn(0.13, 1.0, horn, [0.34, 3.6, 0.55], [-0.7, 0, -0.35]));
    // 金瞳
    this.eyes(p, 3.16, 1.42, 0.28, 0.15, 0xffe27a, 0x2a0f4e);
    // 尾巴（后摆锥）
    p.push(this.cn(0.45, 1.7, main, [0, 1.2, -1.9], [1.95, 0, 0]));
    return p;
  }
}
