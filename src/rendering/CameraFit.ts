/**
 * 相机自适应取景（纯数学，零 three 依赖，可单独测试）。
 *
 * 问题：固定 offset (0,18,14) + FOV45 时，水平视角在竖屏只 ~28°，
 *       而战场 x 跨度 ~24 单位，路径/城门会被裁出画面。
 *
 * 解法：
 *  1. 取「路径 waypoints + 城门 + 箭塔」的世界包围盒（8 角点）。
 *  2. 固定仰角（斜俯视 45~55°），在方位角 [0°, 90°] 内按步长搜索。
 *  3. 对每个方位角解析求出「让 8 个角点全部落入 NDC 且留 margin 边距」的最小相机距离：
 *       角点相对中心的偏移 d，t = d·(-u)（沿视线方向的深度分量），
 *       x = d·right，y = d·up，depth = t + distance。
 *       约束 |x|/depth <= limitX 与 |y|/depth <= limitY，
 *       即 distance >= |x|/limitX - t 且 distance >= |y|/limitY - t。
 *       对所有角点取最大值即为该方位角所需距离。
 *  4. 取所需距离最小的方位角作为最终机位（构图最省距离 → 主体最大）。
 */

import { ENEMY_VISUAL_HEIGHT, GATE_SIZE, TOWER_SIZE } from '../config/balance';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Aabb {
  min: Vec3;
  max: Vec3;
}

export interface CameraFitOptions {
  /** 垂直 FOV（度）。 */
  fovDeg: number;
  /** 仰角（度）：视线与水平面夹角，spec 要求 45~55。 */
  elevationDeg: number;
  /** 单边安全边距比例（0.08 = 每个方向留 8%）。 */
  margin: number;
  /** 方位角搜索步长（度）。 */
  azimuthStepDeg: number;
  azimuthMinDeg: number;
  azimuthMaxDeg: number;
  /** 最小机位距离（避免包围盒极小时贴脸）。 */
  minDistance?: number;
  /** 最大机位距离（防御性上限）。 */
  maxDistance?: number;
}

export interface CameraFitResult {
  /** 选中的方位角（度）。0 = 相机在 +Z 侧（南），90 = 相机在 +X 侧（东）。 */
  azimuthDeg: number;
  /** 相机到包围盒中心的距离。 */
  distance: number;
  /** 注视点（包围盒中心）。 */
  center: Vec3;
  /** 相机世界坐标。 */
  position: Vec3;
  /** 包围盒对角线长度（供雾/远裁剪面联动）。 */
  diagonal: number;
  /** 该方位角下 8 角点的最大 NDC 绝对值（用于自检边距）。 */
  maxNdc: number;
}

const DEG = Math.PI / 180;

export function boxCorners(box: Aabb): Vec3[] {
  const { min, max } = box;
  const out: Vec3[] = [];
  for (const x of [min.x, max.x]) {
    for (const y of [min.y, max.y]) {
      for (const z of [min.z, max.z]) out.push({ x, y, z });
    }
  }
  return out;
}

export function unionPoints(points: Vec3[]): Aabb {
  const min: Vec3 = { x: Infinity, y: Infinity, z: Infinity };
  const max: Vec3 = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const p of points) {
    if (p.x < min.x) min.x = p.x;
    if (p.y < min.y) min.y = p.y;
    if (p.z < min.z) min.z = p.z;
    if (p.x > max.x) max.x = p.x;
    if (p.y > max.y) max.y = p.y;
    if (p.z > max.z) max.z = p.z;
  }
  return { min, max };
}

export function boxCenter(box: Aabb): Vec3 {
  return {
    x: (box.min.x + box.max.x) / 2,
    y: (box.min.y + box.max.y) / 2,
    z: (box.min.z + box.max.z) / 2,
  };
}

export function boxDiagonal(box: Aabb): number {
  const dx = box.max.x - box.min.x;
  const dy = box.max.y - box.min.y;
  const dz = box.max.z - box.min.z;
  return Math.hypot(dx, dy, dz);
}

/**
 * 绕 Y 轴旋转的盒子 8 角点（用于城门门楼：其宽度方向不一定与 X 轴对齐）。
 * @param angle 绕 Y 轴旋转弧度（与 Object3D.rotation.y 一致）
 */
export function orientedBoxCorners(
  center: Vec3,
  angle: number,
  halfWidth: number,
  halfDepth: number,
  height: number,
): Vec3[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // rotation.y = a 时：local X -> (cos a, 0, -sin a)，local Z -> (sin a, 0, cos a)
  const ax = cos;
  const az = -sin;
  const bx = sin;
  const bz = cos;
  const out: Vec3[] = [];
  for (const sw of [-1, 1]) {
    for (const sd of [-1, 1]) {
      for (const y of [0, height]) {
        out.push({
          x: center.x + ax * halfWidth * sw + bx * halfDepth * sd,
          y,
          z: center.z + az * halfWidth * sw + bz * halfDepth * sd,
        });
      }
    }
  }
  return out;
}

/** 单位化的「从注视点指向相机」方向向量。 */
function directionFromAngles(azimuthDeg: number, elevationDeg: number): Vec3 {
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  const ce = Math.cos(el);
  return { x: Math.sin(az) * ce, y: Math.sin(el), z: Math.cos(az) * ce };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** 某方位角/仰角下，把 8 个角点全部框进画面所需的最小相机距离。 */
function requiredDistance(
  corners: Vec3[],
  center: Vec3,
  u: Vec3,
  limitX: number,
  limitY: number,
): number {
  // 相机基向量（与 three 的 lookAt 约定一致）：z 轴=从注视点指向相机
  const rightRaw: Vec3 = { x: u.z, y: 0, z: -u.x };
  const rLen = Math.hypot(rightRaw.x, rightRaw.z);
  const right: Vec3 =
    rLen > 1e-6 ? { x: rightRaw.x / rLen, y: 0, z: rightRaw.z / rLen } : { x: 1, y: 0, z: 0 };
  const upCam = cross(u, right);
  const forward: Vec3 = { x: -u.x, y: -u.y, z: -u.z };

  let need = 0;
  for (const c of corners) {
    const d: Vec3 = { x: c.x - center.x, y: c.y - center.y, z: c.z - center.z };
    const t = dot(d, forward);
    const x = dot(d, right);
    const y = dot(d, upCam);
    const needX = Math.abs(x) / limitX - t;
    const needY = Math.abs(y) / limitY - t;
    if (needX > need) need = needX;
    if (needY > need) need = needY;
  }
  return need;
}

/** 用给定机位把点投影成 NDC（与 three 的 Vector3.project 同定义，用于自检）。 */
export function projectToNdc(
  point: Vec3,
  center: Vec3,
  position: Vec3,
  fovDeg: number,
  aspect: number,
): { x: number; y: number } {
  // 按相机空间计算：z 轴 = normalize(position - center)（three lookAt 约定）
  const zx = position.x - center.x;
  const zy = position.y - center.y;
  const zz = position.z - center.z;
  const zLen = Math.hypot(zx, zy, zz) || 1;
  const zAxis: Vec3 = { x: zx / zLen, y: zy / zLen, z: zz / zLen };
  const rightLen = Math.hypot(zAxis.z, zAxis.x) || 1;
  const right: Vec3 = { x: zAxis.z / rightLen, y: 0, z: -zAxis.x / rightLen };
  const up = cross(zAxis, right);

  const d: Vec3 = { x: point.x - position.x, y: point.y - position.y, z: point.z - position.z };
  const depth = -dot(d, zAxis); // 相机前方为正
  const xCam = dot(d, right);
  const yCam = dot(d, up);
  const tanV = Math.tan((fovDeg * DEG) / 2);
  const tanH = tanV * aspect;
  return { x: xCam / (depth * tanH), y: yCam / (depth * tanV) };
}

/**
 * 战场包围盒：路径 waypoints + 城门门楼 + 箭塔。
 * 相机自适应取景的唯一输入——任何布局（含随机地图）改动都会自动反映到机位上。
 */
export function computeBattleBounds(
  waypoints: { x: number; z: number }[],
  tower: { x: number; z: number },
  gate: { x: number; z: number },
  gateAngle: number,
): Aabb {
  const points: Vec3[] = [];

  for (const p of waypoints) {
    points.push({ x: p.x, y: 0, z: p.z });
    points.push({ x: p.x, y: ENEMY_VISUAL_HEIGHT, z: p.z });
  }

  points.push(
    ...orientedBoxCorners(
      { x: gate.x, y: 0, z: gate.z },
      gateAngle,
      GATE_SIZE.halfWidth,
      GATE_SIZE.halfDepth,
      GATE_SIZE.height,
    ),
  );

  const tr = TOWER_SIZE.radius;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      points.push({ x: tower.x + sx * tr, y: 0, z: tower.z + sz * tr });
      points.push({
        x: tower.x + sx * tr,
        y: TOWER_SIZE.height,
        z: tower.z + sz * tr,
      });
    }
  }

  return unionPoints(points);
}

export function fitCameraToBox(box: Aabb, aspect: number, opts: CameraFitOptions): CameraFitResult {
  const safeAspect = Math.max(0.1, aspect);
  const tanV = Math.tan((opts.fovDeg * DEG) / 2);
  const tanH = tanV * safeAspect;
  const limitX = Math.max(1e-4, tanH * (1 - opts.margin));
  const limitY = Math.max(1e-4, tanV * (1 - opts.margin));

  const center = boxCenter(box);
  const corners = boxCorners(box);

  const minD = opts.minDistance ?? 6;
  const maxD = opts.maxDistance ?? 150;
  const step = Math.max(1, opts.azimuthStepDeg);

  let bestAz = opts.azimuthMinDeg;
  let bestDist = Infinity;

  for (let az = opts.azimuthMinDeg; az <= opts.azimuthMaxDeg + 1e-6; az += step) {
    const u = directionFromAngles(az, opts.elevationDeg);
    const need = requiredDistance(corners, center, u, limitX, limitY);
    if (need < bestDist) {
      bestDist = need;
      bestAz = az;
    }
  }

  const distance = Math.min(maxD, Math.max(minD, bestDist));
  const u = directionFromAngles(bestAz, opts.elevationDeg);
  const position: Vec3 = {
    x: center.x + u.x * distance,
    y: center.y + u.y * distance,
    z: center.z + u.z * distance,
  };

  // 自检：统计所有角点的最大 NDC 绝对值
  let maxNdc = 0;
  for (const c of corners) {
    const ndc = projectToNdc(c, center, position, opts.fovDeg, safeAspect);
    maxNdc = Math.max(maxNdc, Math.abs(ndc.x), Math.abs(ndc.y));
  }

  return {
    azimuthDeg: bestAz,
    distance,
    center,
    position,
    diagonal: boxDiagonal(box),
    maxNdc,
  };
}
