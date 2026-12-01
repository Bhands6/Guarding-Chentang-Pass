/**
 * 粒子池：固定 500 个实例，池满覆盖最旧（spec 六 粒子铁律）。
 *
 * 铁律：热循环零分配。
 *  - 粒子对象在构造时全部预分配
 *  - Matrix4 / Quaternion / Vector3 / 颜色分量全部复用
 *  - 每帧只写 instanceMatrix.array / instanceColor.array → count → needsUpdate
 */

import * as THREE from 'three';
import { BALANCE } from '../config/balance';

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  spin: number;
  r: number;
  g: number;
  b: number;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const GRAVITY = -9.5;

function createParticle(): Particle {
  return {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    life: 0,
    maxLife: 1,
    size: 0.2,
    spin: 0,
    r: 1,
    g: 1,
    b: 1,
  };
}

export class VFXPool {
  private readonly mesh: THREE.InstancedMesh;
  private readonly particles: Particle[] = [];
  private readonly capacity: number;

  private cursor = 0;
  private activeCount = 0;
  private rndState = 0x2545f491;

  private readonly matrix = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly scaleV = new THREE.Vector3();
  private readonly posV = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.capacity = BALANCE.caps.particles;

    const geo = new THREE.OctahedronGeometry(0.5, 0);
    // 顶点色全白：配合 InstancedMesh 的 instanceColor 做每粒子上色
    const vertCount = geo.getAttribute('position').count;
    const white = new Float32Array(vertCount * 3).fill(1);
    geo.setAttribute('color', new THREE.BufferAttribute(white, 3));

    const mat = new THREE.MeshBasicMaterial({
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      vertexColors: true,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, this.capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 3;

    // 初始化 instanceColor 缓冲（之后直接写 array，不再调用 setColorAt）
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));

    const arr = this.mesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < this.capacity; i++) {
      this.particles.push(createParticle());
      this.matrix.identity().toArray(arr, i * 16);
    }

    scene.add(this.mesh);
  }

  get active(): number {
    return this.activeCount;
  }

  /** 内部快速随机（避免 Math.random 带来的不确定性抖动）。 */
  private rand(): number {
    let x = this.rndState;
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    this.rndState = x;
    return x / 4294967296;
  }

  /** 取出一个粒子槽（池满覆盖最旧）。 */
  private acquire(): Particle {
    for (let i = 0; i < this.capacity; i++) {
      const idx = (this.cursor + i) % this.capacity;
      const p = this.particles[idx];
      if (!p.active) {
        this.cursor = (idx + 1) % this.capacity;
        return p;
      }
    }
    // 池满：覆盖 cursor 指向的最旧实例
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.capacity;
    return p;
  }

  /**
   * 生成一簇粒子。
   * @param count 数量（会被容量夹取）
   * @param speed 初速度尺度
   * @param life  存活时间
   * @param size  粒子尺寸
   */
  burst(
    x: number,
    y: number,
    z: number,
    count: number,
    color: number,
    speed: number,
    life: number,
    size: number,
  ): void {
    const n = Math.max(0, Math.min(count, this.capacity));
    if (n === 0) return;
    const cr = ((color >> 16) & 0xff) / 255;
    const cg = ((color >> 8) & 0xff) / 255;
    const cb = (color & 0xff) / 255;

    for (let i = 0; i < n; i++) {
      const p = this.acquire();
      if (!p.active) {
        p.active = true;
        this.activeCount++;
      }
      const a = this.rand() * Math.PI * 2;
      const sp = speed * (0.45 + this.rand() * 0.8);
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = Math.cos(a) * sp;
      p.vz = Math.sin(a) * sp;
      p.vy = (0.35 + this.rand() * 0.9) * speed * 0.8;
      p.maxLife = life * (0.7 + this.rand() * 0.6);
      p.life = p.maxLife;
      p.size = size * (0.6 + this.rand() * 0.8);
      p.spin = this.rand() * Math.PI;
      p.r = cr;
      p.g = cg;
      p.b = cb;
    }
  }

  /** 每帧推进并写实例矩阵（render 阶段调用，走 scaledDt 以支持 2× 倍速）。 */
  update(dt: number): void {
    if (dt <= 0 || this.activeCount === 0) {
      if (this.mesh.count !== 0 && this.activeCount === 0) this.mesh.count = 0;
      return;
    }

    const arr = this.mesh.instanceMatrix.array as Float32Array;
    const colorAttr = this.mesh.instanceColor;
    const colorArr = colorAttr ? (colorAttr.array as Float32Array) : null;

    let count = 0;

    for (let i = 0; i < this.capacity; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.activeCount = Math.max(0, this.activeCount - 1);
        continue;
      }

      p.vy += GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.05) {
        p.y = 0.05;
        p.vy *= -0.35;
        p.vx *= 0.7;
        p.vz *= 0.7;
      }

      const t = p.life / p.maxLife;
      const s = p.size * (0.25 + 0.75 * t);
      this.scaleV.set(s, s, s);
      this.posV.set(p.x, p.y, p.z);
      this.quat.setFromAxisAngle(UP_AXIS, p.spin + t * 6);
      this.matrix.compose(this.posV, this.quat, this.scaleV);
      this.matrix.toArray(arr, count * 16);

      if (colorArr) {
        const o = count * 3;
        colorArr[o] = p.r * t;
        colorArr[o + 1] = p.g * t;
        colorArr[o + 2] = p.b * t;
      }

      count++;
    }

    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (colorAttr) colorAttr.needsUpdate = true;
  }

  clear(): void {
    for (const p of this.particles) p.active = false;
    this.activeCount = 0;
    this.mesh.count = 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
