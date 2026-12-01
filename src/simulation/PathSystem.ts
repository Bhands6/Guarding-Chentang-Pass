/**
 * 路径系统：固定 Waypoint 折线 + 弧长参数化（spec 5.1）。
 * 纯数学，不引用任何 3D 渲染库。
 *
 * 敌人只保存 distOnPath，每帧 += speed * dt，位置由 posAt 反查。
 */

import type { Vec2 } from '../config/balance';

export interface PathPose {
  x: number;
  z: number;
  /** 朝向弧度：方向向量 = (sin angle, cos angle)。 */
  angle: number;
}

export interface PathSample extends PathPose {
  /** 该采样点的横向法线（用于生成带状 Mesh）。 */
  nx: number;
  nz: number;
}

export class PathSystem {
  private readonly points: Vec2[];
  /** 每个顶点对应的累计弧长。 */
  private readonly cumulative: number[];
  private readonly segmentDirs: Vec2[] = [];
  private readonly totalLength: number;

  constructor(waypoints: Vec2[]) {
    if (waypoints.length < 2) throw new Error('PathSystem 至少需要 2 个 waypoint');

    this.points = waypoints.map((p) => ({ x: p.x, z: p.z }));
    this.cumulative = [0];

    let acc = 0;
    for (let i = 0; i < this.points.length - 1; i++) {
      const a = this.points[i];
      const b = this.points[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      acc += len;
      this.cumulative.push(acc);
      this.segmentDirs.push(len > 1e-6 ? { x: dx / len, z: dz / len } : { x: 0, z: 1 });
    }
    this.totalLength = acc;
  }

  getTotalLength(): number {
    return this.totalLength;
  }

  getWaypoints(): readonly Vec2[] {
    return this.points;
  }

  /**
   * 弧长 -> 位置 + 朝向。越界自动夹取（起点/终点）。
   *
   * 热路径零分配：传入 `out` 复用对象即可（EnemySystem 每帧对 120 个敌人调用，
   * 原来每次都 new 一个对象 = 7200 次/秒垃圾，见 CTG-3D-003 顺带项）。
   * 不传 `out` 时行为与旧版一致（返回新对象），供一次性调用方使用。
   */
  posAt(dist: number, out?: PathPose): PathPose {
    const o = out ?? { x: 0, z: 0, angle: 0 };

    if (dist <= 0) {
      const d = this.segmentDirs[0];
      o.x = this.points[0].x;
      o.z = this.points[0].z;
      o.angle = Math.atan2(d.x, d.z);
      return o;
    }
    if (dist >= this.totalLength) {
      const last = this.points[this.points.length - 1];
      const d = this.segmentDirs[this.segmentDirs.length - 1];
      o.x = last.x;
      o.z = last.z;
      o.angle = Math.atan2(d.x, d.z);
      return o;
    }

    const segCount = this.segmentDirs.length;
    for (let i = 0; i < segCount; i++) {
      const segStart = this.cumulative[i];
      const segEnd = this.cumulative[i + 1];
      if (dist <= segEnd) {
        const segLen = segEnd - segStart;
        const t = segLen > 1e-6 ? (dist - segStart) / segLen : 0;
        const a = this.points[i];
        const b = this.points[i + 1];
        const d = this.segmentDirs[i];
        o.x = a.x + (b.x - a.x) * t;
        o.z = a.z + (b.z - a.z) * t;
        o.angle = Math.atan2(d.x, d.z);
        return o;
      }
    }

    const last = this.points[this.points.length - 1];
    o.x = last.x;
    o.z = last.z;
    o.angle = 0;
    return o;
  }

  /** 以固定间距采样（供渲染层生成带状 Mesh）。 */
  sample(spacing: number): PathSample[] {
    const step = Math.max(0.25, spacing);
    const out: PathSample[] = [];
    const count = Math.max(2, Math.ceil(this.totalLength / step) + 1);
    for (let i = 0; i < count; i++) {
      const dist = Math.min(this.totalLength, (i / (count - 1)) * this.totalLength);
      const pose = this.posAt(dist === 0 ? 0.0001 : dist);
      const d = { x: Math.sin(pose.angle), z: Math.cos(pose.angle) };
      // 横向法线（左法线）
      out.push({ x: pose.x, z: pose.z, angle: pose.angle, nx: d.z, nz: -d.x });
    }
    return out;
  }

  /** 路径包围盒中心（相机 lookAt 目标）。 */
  getBoundingCenter(): Vec2 {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of this.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
  }
}
