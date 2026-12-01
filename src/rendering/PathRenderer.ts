/**
 * 路径渲染：沿 Waypoint 生成带状 Mesh（半透明 + 发光边缘）。
 * 只做静态几何，不含每帧逻辑。
 */

import * as THREE from 'three';
import type { PathSample, PathSystem } from '../simulation/PathSystem';

/**
 * 路径配色（读作石路，不是光管）：
 *  - 主路面 0x1e2739 @0.62：与深色地表的明度差约 2 倍，够辨识但不抢戏
 *  - 中心线 0x2f7fa0 @0.42：亮度峰值 ~0.63，低于 Bloom 阈值 0.9，绝不会出白芯
 */
const ROAD_COLOR = 0x1e2739;
const ROAD_OPACITY = 0.62;
const CENTER_COLOR = 0x2f7fa0;
const CENTER_OPACITY = 0.42;

export class PathRenderer {
  private readonly group = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(scene: THREE.Scene, path: PathSystem) {
    scene.add(this.group);
    this.build(path);
  }

  /**
   * 换地图：清空旧带状网格并按新路径重建。
   * 几何/材质全部 dispose，不泄漏；只在开局时调用（非热路径）。
   */
  rebuild(path: PathSystem): void {
    this.group.clear();
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
    this.geometries.length = 0;
    this.materials.length = 0;
    this.build(path);
  }

  private build(path: PathSystem): void {
    const samples = path.sample(0.8);

    // 主路面：中性深石板色，不做加色混合、不参与 Bloom
    // → 读作「地面上的石路」，而不是霓虹光管
    this.group.add(this.buildRibbon(samples, 1.95, ROAD_COLOR, ROAD_OPACITY, 0.015, false));

    // 中心薄线：低亮度（低于 Bloom 阈值 0.9），只做方向提示
    this.group.add(this.buildRibbon(samples, 0.34, CENTER_COLOR, CENTER_OPACITY, 0.022, false));

    // 末端石板：1.2 宽浅色收尾，把"路通进门里"的关系做实（门洞不做大）
    this.group.add(this.buildEndSlab(path));
  }

  /**
   * 路径末端石板：1.2 宽、浅色，铺在门洞正前方。
   * 俯视角下门洞只露上半截，靠这块板把视线从路面引到门里。
   */
  private buildEndSlab(path: PathSystem): THREE.Mesh {
    const total = path.getTotalLength();
    // 6 单位长：竖屏机位下门楼背墙会遮掉末端约 3 单位，太短就完全看不到了
    const length = 6;
    const pose = path.posAt(Math.max(0, total - length / 2));

    const geo = new THREE.PlaneGeometry(1.2, length);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x9aa8bd,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.y = pose.angle;
    // y=0.040：与主路面(0.015)保持 0.025 的 y 差（≥0.02，避免 z-fighting），
    // 且本身 depthWrite:false + renderOrder 2，不会与路面抢深度
    mesh.position.set(pose.x, 0.04, pose.z);
    mesh.renderOrder = 2;
    this.geometries.push(geo);
    this.materials.push(mat);
    return mesh;
  }

  private buildRibbon(
    samples: PathSample[],
    width: number,
    color: number,
    opacity: number,
    y: number,
    additive: boolean,
  ): THREE.Mesh {
    const n = samples.length;
    const positions = new Float32Array(n * 2 * 3);
    const half = width / 2;

    for (let i = 0; i < n; i++) {
      const s = samples[i];
      const lx = s.x + s.nx * half;
      const lz = s.z + s.nz * half;
      const rx = s.x - s.nx * half;
      const rz = s.z - s.nz * half;
      const o = i * 6;
      positions[o] = lx;
      positions[o + 1] = y;
      positions[o + 2] = lz;
      positions[o + 3] = rx;
      positions[o + 4] = y;
      positions[o + 5] = rz;
    }

    const indices = new Uint16Array((n - 1) * 6);
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2;
      const o = i * 6;
      indices[o] = a;
      indices[o + 1] = a + 1;
      indices[o + 2] = a + 2;
      indices[o + 3] = a + 1;
      indices[o + 4] = a + 3;
      indices[o + 5] = a + 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeBoundingSphere();

    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
    });

    this.geometries.push(geo);
    this.materials.push(mat);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 1;
    return mesh;
  }

  dispose(): void {
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}
