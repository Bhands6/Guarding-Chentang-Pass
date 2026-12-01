/**
 * 箭塔渲染：Cylinder 底座 + Box 炮管，随 towerAngle 旋转。
 * 朝向直接写 rotation.y（无插值），保证鼠标/触摸跟手无延迟。
 *
 * 尺寸：总高约 1.75 单位。
 * 瞄准指引分两级（取代原先那条横穿全场的 34 单位长线）：
 *   1) 炮口短箭头（长 1.7，随 yaw 转）——表示"当前朝向"
 *   2) 从炮口起、贴地、到 projectileRange 的极淡虚线（opacity 0.075）——表示"射程"
 */

import * as THREE from 'three';
import { BALANCE, TOWER_POSITION } from '../config/balance';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** 炮口位置（yaw 局部坐标）+ yaw 枢轴高度，用于把虚线起点对齐到炮口世界高度。 */
const MUZZLE_Y = 0.28;
const MUZZLE_Z = 1.62;
const YAW_Y = 1.25;
/** 箭头锥尖的局部 z（= 杆末端 + 锥长），虚线起点与之重合。 */
const ARROW_TIP_Z = MUZZLE_Z + 1.7;

export class TowerRenderer {
  private readonly root = new THREE.Group();
  private readonly aimPivot = new THREE.Group();
  private readonly yaw = new THREE.Group();
  private readonly barrel: THREE.Mesh;
  private readonly barrelRestZ: number;
  private recoil = 0;
  private lastAngle = Number.NaN;

  constructor(scene: THREE.Scene) {
    const stoneMat = new THREE.MeshLambertMaterial({ color: 0x5b6478, emissive: 0x141a28 });
    const woodMat = new THREE.MeshLambertMaterial({ color: 0x8a6438, emissive: 0x201405 });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffb04a });

    // 底座 Cylinder（0 ~ 0.9）
    const baseGeo = new THREE.CylinderGeometry(0.95, 1.2, 0.9, 10, 1);
    const base = new THREE.Mesh(baseGeo, stoneMat);
    base.position.y = 0.45;
    this.root.add(base);

    // 中层石台（0.9 ~ 1.25）
    const midGeo = new THREE.CylinderGeometry(0.76, 0.9, 0.35, 10, 1);
    const mid = new THREE.Mesh(midGeo, stoneMat);
    mid.position.y = 1.075;
    this.root.add(mid);

    // 旋转部（yaw）
    this.yaw.position.y = YAW_Y;
    this.root.add(this.yaw);

    // 炮塔身：1.25 ~ 1.75
    const bodyGeo = new THREE.BoxGeometry(1.1, 0.5, 1.15);
    const body = new THREE.Mesh(bodyGeo, woodMat);
    body.position.set(0, 0.25, 0);
    this.yaw.add(body);

    // 炮管 Box（朝 +Z，即塔的正面）
    const barrelGeo = new THREE.BoxGeometry(0.28, 0.28, 1.5);
    this.barrel = new THREE.Mesh(barrelGeo, stoneMat);
    this.barrelRestZ = 0.82;
    this.barrel.position.set(0, MUZZLE_Y, this.barrelRestZ);
    this.yaw.add(this.barrel);

    // 炮口发光块（靠 Bloom 出一点暖光）
    const tipGeo = new THREE.BoxGeometry(0.34, 0.34, 0.16);
    const tip = new THREE.Mesh(tipGeo, glowMat);
    tip.position.set(0, MUZZLE_Y, this.barrelRestZ + 0.72);
    this.yaw.add(tip);

    // ---- 一级指引：炮口短箭头（杆 + 锥，合并成 1 个 draw call） ----
    const shaft = new THREE.BoxGeometry(0.09, 0.09, 1.2);
    shaft.translate(0, MUZZLE_Y, MUZZLE_Z + 0.6);
    const head = new THREE.ConeGeometry(0.26, 0.5, 6);
    head.rotateX(Math.PI / 2); // 锥尖指向 +Z
    head.translate(0, MUZZLE_Y, MUZZLE_Z + 1.45);
    const arrowGeo = mergeGeometries([shaft, head], false);
    shaft.dispose();
    head.dispose();
    if (arrowGeo) {
      const arrowMat = new THREE.MeshBasicMaterial({ color: 0xe09a42 });
      const arrow = new THREE.Mesh(arrowGeo, arrowMat);
      arrow.renderOrder = 2;
      this.yaw.add(arrow);
    }

    this.root.position.set(TOWER_POSITION.x, 0, TOWER_POSITION.z);
    scene.add(this.root);

    // ---- 二级指引：从箭头尖起、落到地面、再贴地到射程的极淡虚线 ----
    // 起点与箭头尖同点同高：图上读作"从炮口射出的一条射线"。
    // 之前直接从地面的炮口投影起画，虽然 XZ 上共线，但离地 1.5 单位 → 屏幕上看像两条平行线。
    const GROUND_DROP_Z = MUZZLE_Z + 7;
    const lineRange = MUZZLE_Z + BALANCE.tower.projectileRange;
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(
        new Float32Array([
          0, MUZZLE_Y + YAW_Y, ARROW_TIP_Z,
          0, 0.02, GROUND_DROP_Z,
          0, 0.02, lineRange,
        ]),
        3,
      ),
    );
    const lineMat = new THREE.LineDashedMaterial({
      color: 0xffb060,
      dashSize: 0.62,
      gapSize: 0.95,
      transparent: true,
      opacity: 0.075,
      depthWrite: false,
    });
    const rangeLine = new THREE.Line(lineGeo, lineMat);
    rangeLine.computeLineDistances();
    rangeLine.renderOrder = 2;
    this.aimPivot.add(rangeLine);
    this.aimPivot.position.set(TOWER_POSITION.x, 0, TOWER_POSITION.z);
    scene.add(this.aimPivot);
  }

  /** 直接写入朝向（跟手，无插值）。 */
  setAngle(angle: number): void {
    if (angle === this.lastAngle) return;
    this.lastAngle = angle;
    this.yaw.rotation.y = angle;
    this.aimPivot.rotation.y = angle;
  }

  /** 换地图：整体搬移箭塔与瞄准指引枢轴。 */
  setPosition(x: number, z: number): void {
    this.root.position.set(x, 0, z);
    this.aimPivot.position.set(x, 0, z);
  }

  /** 开火后坐力（由 main 订阅 towerFire 事件触发）。 */
  kick(): void {
    this.recoil = 0.2;
  }

  update(dt: number): void {
    if (this.recoil <= 0) return;
    this.recoil = Math.max(0, this.recoil - dt * 1.6);
    this.barrel.position.z = this.barrelRestZ - this.recoil;
  }

  get position(): THREE.Vector3 {
    return this.root.position;
  }

  /** 供调试/验收取包围盒。 */
  get object3d(): THREE.Object3D {
    return this.root;
  }

  dispose(): void {
    for (const group of [this.root, this.aimPivot]) {
      group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry.dispose();
          const mat = mesh.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        }
      });
    }
  }
}
