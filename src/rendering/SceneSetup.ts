/**
 * 场景搭建：渲染器 / 相机 / 灯光 / 地面 / 城门 / 后处理。
 *
 * 视觉与性能约束：
 *  - 相机：PerspectiveCamera FOV 45，斜俯视，按战场包围盒自适应（见 CameraFit）
 *  - 后处理：EffectComposer + UnrealBloomPass，渲染尺寸 = 渲染尺寸 1/2
 *  - 不开 shadowMap（假阴影改为脚底加色光环，见 EnemyRenderer）
 *  - 移动端像素比 Math.min(devicePixelRatio, 1.5)
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BLOOM,
  CAMERA_FAR,
  CAMERA_FIT,
  CAMERA_FOV,
  CAMERA_NEAR,
  FOG,
  GATE_PART,
  GATE_POSITION,
  MAX_PIXEL_RATIO,
} from '../config/balance';
import type { QualityLevel } from '../core/GameState';
import { fitCameraToBox, type Aabb, type CameraFitResult } from './CameraFit';

export interface SceneSetupOptions {
  canvas: HTMLCanvasElement;
  /** 战场包围盒（路径 + 城门 + 箭塔），相机按它自适应取景。 */
  bounds: Aabb;
  /** 城门朝向（弧度），使门楼正对路径来向。 */
  gateAngle: number;
  quality: QualityLevel;
}

function createGroundTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // 贴图自己承载明度（#1c263c），材质 color 归一为 0xffffff。
    // 反例：map(#131a26, 7%) × color(0x7d8ca8, 49%) ≈ 3.6% → 纯黑，两个都压暗是错的。
    ctx.fillStyle = '#1c263c';
    ctx.fillRect(0, 0, size, size);
    // 细网格
    ctx.strokeStyle = 'rgba(150,190,240,0.28)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= size; i += size / 4) {
      ctx.beginPath();
      ctx.moveTo(i + 0.5, 0);
      ctx.lineTo(i + 0.5, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i + 0.5);
      ctx.lineTo(size, i + 0.5);
      ctx.stroke();
    }
    // 粗网格（每 4 格一条暖色）
    ctx.strokeStyle = 'rgba(206,152,88,0.16)';
    ctx.beginPath();
    ctx.moveTo(0.5, 0);
    ctx.lineTo(0.5, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 0.5);
    ctx.lineTo(size, 0.5);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(48, 48);
  tex.anisotropy = 1;
  return tex;
}

export class SceneSetup {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly composer: EffectComposer;

  private readonly bloomPass: UnrealBloomPass;
  private readonly groundTexture: THREE.Texture;
  private readonly ground: THREE.Mesh;
  private readonly gate: THREE.Group;
  private readonly fog: THREE.Fog;
  private bounds: Aabb;
  private fit: CameraFitResult;
  private pixelRatio = 1;
  private quality: QualityLevel;
  private cssWidth = 1;
  private cssHeight = 1;

  constructor(opts: SceneSetupOptions) {
    // 关闭色彩管理：直接使用十六进制原色，Bloom 阈值可预测
    THREE.ColorManagement.enabled = false;

    this.quality = opts.quality;

    this.renderer = new THREE.WebGLRenderer({
      canvas: opts.canvas,
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    // 移动端像素比钳制
    this.pixelRatio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setClearColor(0x0a1018, 1);
    // 不开 shadowMap：全部用假阴影
    this.renderer.shadowMap.enabled = false;
    // 手动统计整帧 draw calls（EffectComposer 内部有多次 render，autoReset 会只剩最后一个 pass）
    this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    // 雾色贴合抬亮后的地面（否则远处地面会被"雾成纯黑"，读不出空气感）
    this.fog = new THREE.Fog(0x0a1018, 44, 116);
    this.scene.fog = this.fog;

    this.bounds = opts.bounds;
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, CAMERA_NEAR, CAMERA_FAR);
    this.fit = fitCameraToBox(this.bounds, 1, {
      fovDeg: CAMERA_FOV,
      elevationDeg: CAMERA_FIT.elevationDeg,
      margin: CAMERA_FIT.margin,
      azimuthStepDeg: CAMERA_FIT.azimuthStepDeg,
      azimuthMinDeg: CAMERA_FIT.azimuthMinDeg,
      azimuthMaxDeg: CAMERA_FIT.azimuthMaxDeg,
      minDistance: CAMERA_FIT.minDistance,
      maxDistance: CAMERA_FIT.maxDistance,
    });
    this.applyCameraFit();

    // ---------- 灯光 ----------
    // 环境压到 0.5：半球光接管了"天光/地反"的层次，避免整体发灰
    this.scene.add(new THREE.AmbientLight(0x24344f, 0.5));

    // 半球光：天顶偏冷蓝、地面反馈近黑，把地形层次拉开一档
    this.scene.add(new THREE.HemisphereLight(0x2b4168, 0x0a0d14, 0.85));

    const keyLight = new THREE.DirectionalLight(0xffd2a0, 1.3);
    keyLight.position.set(-16, 26, 12);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x3f74d8, 0.55);
    rimLight.position.set(18, 12, -18);
    this.scene.add(rimLight);

    // ---------- 地面 ----------
    this.groundTexture = createGroundTexture();
    const groundGeo = new THREE.PlaneGeometry(220, 220);
    const groundMat = new THREE.MeshLambertMaterial({
      map: this.groundTexture,
      // color 归一为白：地面明度完全由贴图决定，避免 map × color 相乘压暗
      color: 0xffffff,
    });
    this.ground = new THREE.Mesh(groundGeo, groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.02;
    this.ground.matrixAutoUpdate = false;
    this.ground.updateMatrix();
    this.scene.add(this.ground);

    // ---------- 城门门楼（3~4 个 Box 组合） ----------
    this.gate = this.buildGate(opts.gateAngle);
    this.scene.add(this.gate);

    // ---------- 后处理 ----------
    this.composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(256, 256),
      BLOOM.strength,
      BLOOM.radius,
      BLOOM.threshold,
    );
    this.composer.addPass(this.bloomPass);
    this.applyQuality(opts.quality);
  }

  /**
   * 门楼：两柱 + 门楣 + 两片坡屋顶 + 屋脊 + 门洞暖光 + 背面城墙 + 两盏灯笼。
   *
   * 返工要点（CTG-3D-003 第三轮）：
   *  - 尺寸：投影总宽 3.3（≤7）、总高 4.6（≤6.5）；竖屏像素宽 ≈21% 屏宽（≤22%）
   *  - 屋顶两片各绕 Z 轴 ±22°，檐口外挑 0.19，屋脊 0.26，板厚 0.28
   *  - 门洞暖光 1.34×1.73、opacity 0.55、0xff9a3c
   *  - 背面一堵 0x2a3040 城墙面封住内腔：从背面看是墙，不是屋顶内表面
   *  - 石/木/瓦/墙 用顶点色合并成 **1 个 mesh**，加暖光板 1 个 → 整座门楼 2 个 draw call
   */
  private buildGate(angle: number): THREE.Group {
    const group = new THREE.Group();
    const P = GATE_PART;

    const pitch = (P.roofPitchDeg * Math.PI) / 180;
    const rise = P.roofHalfWidth * Math.tan(pitch);
    const slopeLen = P.roofHalfWidth / Math.cos(pitch) + 0.1;

    /** 造一个已摆好位置的 Box，并把颜色烘进顶点色。 */
    const box = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      hex: number,
      rotZ = 0,
    ): THREE.BufferGeometry => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotZ !== 0) g.rotateZ(rotZ);
      g.translate(x, y, z);
      return paint(g, hex);
    };

    /** 顶点色：ColorManagement 已关，直接写十六进制分量。 */
    const paint = (geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry => {
      const r = ((hex >> 16) & 0xff) / 255;
      const gg = ((hex >> 8) & 0xff) / 255;
      const b = (hex & 0xff) / 255;
      const n = geo.getAttribute('position').count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        arr[i * 3] = r;
        arr[i * 3 + 1] = gg;
        arr[i * 3 + 2] = b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      return geo;
    };

    const ph = P.pillarHeight;
    const baseTop = 0.2;
    const wallZ = -P.roofDepth * 0.38;
    const glowZ = -P.roofDepth * 0.27;
    const lanternZ = P.roofDepth * 0.3;

    const solid: THREE.BufferGeometry[] = [];

    // 柱础 + 两柱
    for (const sx of [-1, 1]) {
      solid.push(
        box(
          P.pillarThickness * 1.7,
          baseTop,
          P.pillarThickness * 1.7,
          sx * P.pillarHalfSpan,
          baseTop / 2,
          0,
          P.stoneColor,
        ),
      );
      solid.push(
        box(
          P.pillarThickness,
          ph,
          P.pillarThickness,
          sx * P.pillarHalfSpan,
          baseTop + ph / 2,
          0,
          P.stoneColor,
        ),
      );
    }

    // 门楣
    solid.push(
      box(
        P.pillarHalfSpan * 2 + 0.42,
        0.34,
        P.pillarThickness * 1.28,
        0,
        baseTop + ph + 0.17,
        0,
        P.woodColor,
      ),
    );

    // 屋顶：两片斜面 + 屋脊
    const slopeCenterX = P.roofHalfWidth / 2;
    const slopeCenterY = P.eaveY + rise / 2;
    solid.push(
      box(slopeLen, P.roofThickness, P.roofDepth, slopeCenterX, slopeCenterY, 0, P.roofColor, -pitch),
    );
    solid.push(
      box(slopeLen, P.roofThickness, P.roofDepth, -slopeCenterX, slopeCenterY, 0, P.roofColor, pitch),
    );
    solid.push(
      box(0.24, P.ridgeHeight, P.roofDepth + 0.12, 0, P.eaveY + rise + 0.02, 0, P.roofColor),
    );

    // 背面城墙：封内腔
    const openingW = P.pillarHalfSpan * 2 - P.pillarThickness;
    solid.push(
      box(openingW + 0.08, ph + baseTop, 0.22, 0, (ph + baseTop) / 2, wallZ, P.wallColor),
    );

    // 合并成一个 mesh（顶点色区分材质）
    const solidGeo = mergeGeometries(solid, false);
    solid.forEach((g) => g.dispose());
    if (solidGeo) {
      const solidMat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x10141c });
      const solidMesh = new THREE.Mesh(solidGeo, solidMat);
      solidMesh.name = 'gate-structure';
      group.add(solidMesh);
    }

    // 发光体：门洞暖光板（双面）+ 内侧门洞 + 两盏灯笼
    // 内侧那块必须有：竖屏机位在门楼背面，只放外侧那块会被背墙挡死（实测中心像素只有 25.6，
    // 等于没亮）。内外各一块 → 从路面看是"透光的门洞"，从背面看是"城墙内壁上的门洞灯"。
    const glowGeos: THREE.BufferGeometry[] = [];
    const glowPlane = new THREE.PlaneGeometry(P.glowWidth, P.glowHeight);
    glowPlane.translate(0, P.glowHeight / 2 + 0.26, glowZ);
    glowGeos.push(glowPlane);
    const innerGlow = new THREE.PlaneGeometry(P.glowWidth, P.glowHeight);
    innerGlow.translate(0, P.glowHeight / 2 + 0.26, wallZ - 0.14);
    glowGeos.push(innerGlow);
    for (const sx of [-1, 1]) {
      const lan = new THREE.SphereGeometry(0.16, 8, 6);
      lan.translate(sx * P.pillarHalfSpan * 0.86, ph - 0.42, lanternZ);
      glowGeos.push(lan);
    }
    const glowGeo = mergeGeometries(glowGeos, false);
    glowGeos.forEach((g) => g.dispose());
    if (glowGeo) {
      const glowMat = new THREE.MeshBasicMaterial({
        color: P.glowColor,
        transparent: true,
        opacity: P.glowOpacity,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const glowMesh = new THREE.Mesh(glowGeo, glowMat);
      glowMesh.name = 'gate-glow';
      glowMesh.renderOrder = 2;
      group.add(glowMesh);
    }

    // 路径终点 = 门洞中心，朝向垂直于最后一段路径
    group.position.set(GATE_POSITION.x, 0, GATE_POSITION.z);
    group.rotation.y = angle;
    return group;
  }

  /**
   * 把 fitCameraToBox 的结果写进相机，并让雾与远裁剪面跟着机位距离联动。
   *
   * 雾的关键：near/far 必须按「机位距离 + 包围盒对角线」推导，
   * 否则竖屏拉远后整块战场会被雾吃掉。
   */
  private applyCameraFit(): void {
    const { position, center, distance, diagonal } = this.fit;

    this.camera.position.set(position.x, position.y, position.z);
    this.camera.lookAt(center.x, center.y, center.z);

    // 远裁剪面：保证最远角点在案（spec 的 far=120 作为下限保留）
    const needFar = distance + diagonal * 1.6 + 10;
    this.camera.far = Math.max(CAMERA_FAR, needFar);
    this.camera.updateProjectionMatrix();

    this.fog.near = Math.max(6, distance + diagonal * FOG.near);
    this.fog.far = Math.max(this.fog.near + 12, distance + diagonal * FOG.far);
  }

  /** resize / 旋转屏幕后重算取景。 */
  private fitCameraToViewport(): void {
    const aspect = Math.max(0.1, this.cssWidth / this.cssHeight);
    this.fit = fitCameraToBox(this.bounds, aspect, {
      fovDeg: CAMERA_FOV,
      elevationDeg: CAMERA_FIT.elevationDeg,
      margin: CAMERA_FIT.margin,
      azimuthStepDeg: CAMERA_FIT.azimuthStepDeg,
      azimuthMinDeg: CAMERA_FIT.azimuthMinDeg,
      azimuthMaxDeg: CAMERA_FIT.azimuthMaxDeg,
      minDistance: CAMERA_FIT.minDistance,
      maxDistance: CAMERA_FIT.maxDistance,
    });
    this.applyCameraFit();
  }

  /** 尺寸变化（CSS 像素）。后处理与 Bloom 固定为渲染尺寸的 1/2。 */
  setSize(cssWidth: number, cssHeight: number): void {
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);

    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.cssWidth, this.cssHeight, false);

    this.camera.aspect = this.cssWidth / this.cssHeight;
    this.camera.updateProjectionMatrix();
    this.fitCameraToViewport();

    // 硬约束：后处理（含 Bloom）渲染尺寸 = 渲染尺寸 1/2
    const w = Math.max(2, Math.floor(this.cssWidth * this.pixelRatio));
    const h = Math.max(2, Math.floor(this.cssHeight * this.pixelRatio));
    this.composer.setPixelRatio(1);
    this.composer.setSize(w/2, h/2);
  }

  /** 切换质量档位：低档关闭 Bloom。 */
  applyQuality(quality: QualityLevel): void {
    this.quality = quality;
    const low = quality === 'low';
    this.bloomPass.enabled = !low;
    this.bloomPass.strength = low ? 0 : BLOOM.strength;
    this.bloomPass.radius = BLOOM.radius;
    this.bloomPass.threshold = BLOOM.threshold;
  }

  /** 当前取景结果（验收/调试用）。 */
  getCameraFit(): CameraFitResult {
    return this.fit;
  }

  /**
   * 换地图：移动城门门楼到新路径终点，并按新战场包围盒重算机位/雾/远裁剪面。
   */
  setBattleLayout(bounds: Aabb, gateX: number, gateZ: number, gateAngle: number): void {
    this.bounds = bounds;
    this.gate.position.set(gateX, 0, gateZ);
    this.gate.rotation.y = gateAngle;
    this.fitCameraToViewport();
  }

  getQuality(): QualityLevel {
    return this.quality;
  }

  getPixelRatio(): number {
    return this.pixelRatio;
  }

  /** 设备像素比可能因缩放/换屏变化，需要时可重算。 */
  refreshPixelRatio(): void {
    this.pixelRatio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
    this.setSize(this.cssWidth, this.cssHeight);
  }

  render(): void {
    // 每帧手动清零，composer 里所有 pass 的 draw call 累加在一起
    this.renderer.info.reset();
    this.composer.render();
  }

  getDrawCalls(): number {
    return this.renderer.info.render.calls;
  }

  dispose(): void {
    this.groundTexture.dispose();
    this.ground.geometry.dispose();
    (this.ground.material as THREE.Material).dispose();
    this.gate.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        const mat = mesh.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    });
    this.composer.dispose();
    this.renderer.dispose();
  }
}
