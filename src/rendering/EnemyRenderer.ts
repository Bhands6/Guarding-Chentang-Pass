/**
 * 敌人渲染：按类型分 4 个 InstancedMesh，几何来自 CharacterFactory 的**卡通小人**
 * （多部件合成几何 + 顶点色），再加 1 个脚底加色光环 InstancedMesh。
 *
 * 热循环零分配：Matrix4 / Euler / Vector3 全部预分配复用；
 * 每帧只写 instanceMatrix.array → count → needsUpdate。
 * 容量固定不扩容，超出复用最旧索引（对象池语义）。
 *
 * 卡通化后的动画：几何原点在脚底，行走用「摇摆（rotation 顺序 YXZ）+ 上下 bob」
 * 表现——低多边形但不再是胶囊/方块。
 */

import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { ENEMY_TYPES, type EnemyTypeId } from '../config/enemies';
import { CharacterFactory } from './CharacterFactory';
import type { EnemySystem } from '../simulation/EnemySystem';

const TYPE_ORDER: EnemyTypeId[] = ['normal', 'fast', 'elite', 'boss'];

/** 自发光强度：夜色里保证"会发光的实体"辨识度（卡通配色本身较亮，强度略降）。 */
const ENEMY_EMISSIVE_INTENSITY = 0.9;

/** 脚底光环相对命中半径的倍数与亮度（极淡，只做分离用）。 */
const HALO_RADIUS_MUL = 2.4;
const HALO_BRIGHTNESS = 0.5;

/** 摇摆幅度（弧度）：前进方向小幅前倾 + 左右轻晃，像走路。 */
const WADDLE_PITCH = 0.07;
const WADDLE_ROLL = 0.05;
const WADDLE_SPEED = 9;

export class EnemyRenderer {
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly capacities: number[] = [];
  private readonly haloMesh: THREE.InstancedMesh;
  private readonly factory = new CharacterFactory();

  private readonly matrix = new THREE.Matrix4();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly scaleV = new THREE.Vector3();
  private readonly counters = new Int32Array(TYPE_ORDER.length);

  /** 骨骼动画层认领的敌人 id：这些敌人由 SkinnedMesh 绘制，实例层跳过。 */
  private skipIds: ReadonlySet<number> | null = null;

  setSkipIds(ids: ReadonlySet<number> | null): void {
    this.skipIds = ids;
  }

  constructor(scene: THREE.Scene) {
    for (const id of TYPE_ORDER) {
      const def = ENEMY_TYPES[id];
      const geo = this.factory.get(id);
      const mat = new THREE.MeshLambertMaterial({
        vertexColors: true,
        emissive: def.emissive,
        emissiveIntensity: ENEMY_EMISSIVE_INTENSITY,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, def.capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.renderOrder = 0;
      scene.add(mesh);
      this.meshes.push(mesh);
      this.capacities.push(def.capacity);
    }

    // 脚底光环：加色混合的极淡色圈（按敌人类型上色），让敌人从深色路面上"抠"出来
    const haloGeo = new THREE.CircleGeometry(0.5, 14);
    haloGeo.rotateX(-Math.PI / 2);
    const haloCnt = haloGeo.getAttribute('position').count;
    haloGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(haloCnt * 3).fill(1), 3));
    const haloMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    this.haloMesh = new THREE.InstancedMesh(haloGeo, haloMat, BALANCE.caps.enemies);
    this.haloMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.haloMesh.frustumCulled = false;
    this.haloMesh.count = 0;
    this.haloMesh.renderOrder = 1;
    this.haloMesh.setColorAt(0, new THREE.Color(1, 1, 1));
    scene.add(this.haloMesh);
  }

  private typeIndex(type: EnemyTypeId): number {
    switch (type) {
      case 'normal':
        return 0;
      case 'fast':
        return 1;
      case 'elite':
        return 2;
      case 'boss':
        return 3;
    }
  }

  sync(enemies: EnemySystem): void {
    const n = this.meshes.length;
    for (let i = 0; i < n; i++) this.counters[i] = 0;

    const haloArr = this.haloMesh.instanceMatrix.array as Float32Array;
    const haloColorAttr = this.haloMesh.instanceColor;
    const haloColorArr = haloColorAttr ? (haloColorAttr.array as Float32Array) : null;
    let haloCount = 0;

    for (const e of enemies.pool) {
      if (!e.active) continue;
      // 骨骼动画层认领的敌人由 SkinnedMesh 绘制，这里跳过（含光环）
      if (this.skipIds?.has(e.id)) continue;

      const ti = this.typeIndex(e.type);
      const mesh = this.meshes[ti];
      const cap = this.capacities[ti];

      let slot = this.counters[ti];
      if (slot >= cap) {
        // 容量满：复用最旧索引（对象池语义）
        slot = slot % cap;
      } else {
        this.counters[ti] = slot + 1;
      }

      const def = ENEMY_TYPES[e.type];
      const popT = Math.min(1, e.age / 0.22);
      const pop = popT < 1 ? 0.55 + 0.45 * popT : 1;
      const bob = Math.sin(e.age * WADDLE_SPEED + e.serial) * 0.055;

      // 摇摆走路：yaw = 路径朝向，pitch/roll 随步伐小幅摆动
      const wobble = Math.sin(e.age * WADDLE_SPEED + e.serial) ;
      this.euler.set(wobble * WADDLE_PITCH, e.angle, wobble * WADDLE_ROLL);
      this.matrix.makeRotationFromEuler(this.euler);

      // 卡通几何按最终尺寸制作、原点在脚底：uniform 缩放只做出场弹入
      this.scaleV.set(pop, pop, pop);
      this.matrix.scale(this.scaleV);
      this.matrix.setPosition(e.x, Math.max(0, bob), e.z);
      this.matrix.toArray(mesh.instanceMatrix.array as Float32Array, slot * 16);

      // 脚底光环（加色、按敌人类型上色）
      if (haloCount < BALANCE.caps.enemies) {
        const hr = e.radius * HALO_RADIUS_MUL * pop;
        this.matrix.makeScale(hr, 1, hr);
        this.matrix.setPosition(e.x, 0.035, e.z);
        this.matrix.toArray(haloArr, haloCount * 16);

        if (haloColorArr) {
          const o = haloCount * 3;
          const cr = ((def.color >> 16) & 0xff) / 255;
          const cg = ((def.color >> 8) & 0xff) / 255;
          const cb = (def.color & 0xff) / 255;
          haloColorArr[o] = cr * HALO_BRIGHTNESS;
          haloColorArr[o + 1] = cg * HALO_BRIGHTNESS;
          haloColorArr[o + 2] = cb * HALO_BRIGHTNESS;
        }
        haloCount++;
      }
    }

    for (let i = 0; i < n; i++) {
      const mesh = this.meshes[i];
      const count = Math.min(this.counters[i], this.capacities[i]);
      mesh.count = count;
      if (count > 0) mesh.instanceMatrix.needsUpdate = true;
    }

    this.haloMesh.count = haloCount;
    if (haloCount > 0) {
      this.haloMesh.instanceMatrix.needsUpdate = true;
      if (haloColorAttr) haloColorAttr.needsUpdate = true;
    }
  }

  /** 换几何：GLB 怪物烘焙完成后替换卡通几何（InstancedMesh 实例缓冲保留）。 */
  setCharacterGeometry(type: EnemyTypeId, geo: THREE.BufferGeometry): void {
    const mesh = this.meshes[this.typeIndex(type)];
    const old = mesh.geometry;
    mesh.geometry = geo;
    if (old !== geo) old.dispose();
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
    this.haloMesh.geometry.dispose();
    (this.haloMesh.material as THREE.Material).dispose();
    this.haloMesh.dispose();
    this.factory.dispose();
  }
}
