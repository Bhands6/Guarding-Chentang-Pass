/**
 * 投射物渲染：箭矢 / 印记剑气 / 回旋之刃，各 1 个 InstancedMesh。
 *
 * 热循环零分配；容量固定 200（投射物）/ 40（回旋刃）。
 * 每帧只写 instanceMatrix.array → count → needsUpdate。
 */

import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { ProjectileSystem } from '../simulation/ProjectileSystem';

const BLADE_CAPACITY = 40;

export class ProjectileRenderer {
  private readonly arrowMesh: THREE.InstancedMesh;
  private readonly sealMesh: THREE.InstancedMesh;
  private readonly bladeMesh: THREE.InstancedMesh;

  private readonly matrix = new THREE.Matrix4();
  private readonly scaleV = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const cap = BALANCE.caps.projectiles;

    // 箭矢：拉伸 Box，沿飞行方向
    const arrowGeo = new THREE.BoxGeometry(0.12, 0.12, 1.0);
    const arrowMat = new THREE.MeshBasicMaterial({ color: 0xffd88a });
    this.arrowMesh = new THREE.InstancedMesh(arrowGeo, arrowMat, cap);
    this.prepare(this.arrowMesh, 0);

    // 印记剑气：发光拉伸 Box（比箭更宽更亮）
    const sealGeo = new THREE.BoxGeometry(0.3, 0.3, 1.7);
    const sealMat = new THREE.MeshBasicMaterial({
      color: 0x7fe8ff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.sealMesh = new THREE.InstancedMesh(sealGeo, sealMat, cap);
    this.prepare(this.sealMesh, 2);

    // 回旋之刃：扁平细长 Box，绕自身 Y 轴旋转
    const bladeGeo = new THREE.BoxGeometry(0.18, 0.1, 2.0);
    const bladeMat = new THREE.MeshBasicMaterial({
      color: 0xff8a3c,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.bladeMesh = new THREE.InstancedMesh(bladeGeo, bladeMat, BLADE_CAPACITY);
    this.prepare(this.bladeMesh, 2);

    scene.add(this.arrowMesh);
    scene.add(this.sealMesh);
    scene.add(this.bladeMesh);
  }

  private prepare(mesh: THREE.InstancedMesh, renderOrder: number): void {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.renderOrder = renderOrder;
  }

  sync(projectiles: ProjectileSystem): void {
    let arrowCount = 0;
    let sealCount = 0;
    let bladeCount = 0;

    const arrowArr = this.arrowMesh.instanceMatrix.array as Float32Array;
    const sealArr = this.sealMesh.instanceMatrix.array as Float32Array;
    const bladeArr = this.bladeMesh.instanceMatrix.array as Float32Array;

    for (const p of projectiles.pool) {
      if (!p.active) continue;

      if (p.kind === 'blade') {
        if (bladeCount >= BLADE_CAPACITY) continue;
        this.scaleV.set(1, 1, 1);
        this.matrix.makeRotationY(p.spin);
        this.matrix.scale(this.scaleV);
        this.matrix.setPosition(p.x, 0.75, p.z);
        this.matrix.toArray(bladeArr, bladeCount * 16);
        bladeCount++;
        continue;
      }

      const angle = Math.atan2(p.vx, p.vz);
      const y = p.kind === 'seal' ? 1.5 : 0.95;

      if (p.kind === 'seal') {
        if (sealCount >= BALANCE.caps.projectiles) continue;
        this.matrix.makeRotationY(angle);
        this.matrix.setPosition(p.x, y, p.z);
        this.matrix.toArray(sealArr, sealCount * 16);
        sealCount++;
      } else {
        if (arrowCount >= BALANCE.caps.projectiles) continue;
        this.matrix.makeRotationY(angle);
        this.matrix.setPosition(p.x, y, p.z);
        this.matrix.toArray(arrowArr, arrowCount * 16);
        arrowCount++;
      }
    }

    this.arrowMesh.count = arrowCount;
    if (arrowCount > 0) this.arrowMesh.instanceMatrix.needsUpdate = true;

    this.sealMesh.count = sealCount;
    if (sealCount > 0) this.sealMesh.instanceMatrix.needsUpdate = true;

    this.bladeMesh.count = bladeCount;
    if (bladeCount > 0) this.bladeMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of [this.arrowMesh, this.sealMesh, this.bladeMesh]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }
}
