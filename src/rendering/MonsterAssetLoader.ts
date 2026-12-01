/**
 * 怪物 GLB 资源加载器（模型来源：vinish.dev 免费怪物包，CC BY 4.0，见 README Credits）。
 *
 * 管线（每个模型一次，构造期异步执行，非热路径）：
 *   1. fetch + GLTFLoader.parse 解析 GLB
 *   2. 收集所有 Mesh（含 SkinnedMesh），取**绑定姿态**的世界变换烘焙几何
 *   3. 逐顶点采样 baseColorTexture × material.color → 顶点色（之后不再需要贴图）
 *   4. 合并 + 焊接顶点（mergeVertices 生成索引）
 *   5. MeshoptSimplifier 减面到目标三角数（120 只同屏时的顶点预算）
 *   6. 归一化：XZ 居中、脚底 y=0、均匀缩放到目标身高
 *
 * 输出与 CharacterFactory 的卡通几何同规格：原点在脚底、朝向 +Z、顶点色，
 * 直接塞进 EnemyRenderer 现有的 InstancedMesh（材质不变）。
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

export interface MonsterLoadOptions {
  /** GLB 文件地址（public/ 下相对路径或绝对 URL）。 */
  url: string;
  /** 归一化后的目标身高（单位与世界一致）。 */
  targetHeight: number;
  /** 减面后的目标三角数（120 只同屏的顶点预算按此测算）。 */
  targetTriangles: number;
}

/** 把一张贴图取到 offscreen canvas 上，返回按 UV 采样的函数（贴图读不出时返回 null）。 */
function createTextureSampler(texture: THREE.Texture | null): ((u: number, v: number) => RGB) | null {
  if (!texture || !texture.image) return null;
  const image: HTMLImageElement | ImageBitmap = texture.image as HTMLImageElement | ImageBitmap;
  const w = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const h = 'naturalHeight' in image ? image.naturalHeight : image.height;
  if (!w || !h) return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(w, 256);
  canvas.height = Math.min(h, 256);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    return (u, v) => {
      const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(((u % 1) + 1) % 1 * canvas.width)));
      const y = Math.min(canvas.height - 1, Math.max(0, Math.floor((1 - ((v % 1) + 1) % 1) * canvas.height)));
      const o = (y * canvas.width + x) * 4;
      // sRGB 近似转线性：直接平方（ColorManagement 已关，够用）
      return [(data[o] / 255) ** 2.2 * 1.15, (data[o + 1] / 255) ** 2.2 * 1.15, (data[o + 2] / 255) ** 2.2 * 1.15];
    };
  } catch {
    // 跨域贴图 getImageData 会抛异常 → 退化为纯色
    return null;
  }
}

type RGB = [number, number, number];

/** 给几何写顶点色：优先采样贴图，否则用材质主色兜底。 */
function bakeVertexColors(geo: THREE.BufferGeometry, mat: THREE.Material): void {
  const std = mat as THREE.MeshStandardMaterial;
  const baseColor: RGB = std.color
    ? [std.color.r, std.color.g, std.color.b]
    : [0.7, 0.7, 0.7];
  const sample = createTextureSampler(std.map ?? null);

  const uv = geo.getAttribute('uv');
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    let c: RGB;
    if (sample && uv) {
      c = sample(uv.getX(i), uv.getY(i));
    } else {
      c = baseColor;
    }
    arr[i * 3] = c[0];
    arr[i * 3 + 1] = c[1];
    arr[i * 3 + 2] = c[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

/** 收集 GLB 场景里所有 mesh 的世界变换烘焙几何。 */
function collectBakedParts(root: Object3D): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    let geo = mesh.geometry.clone();
    // 只留 position/uv（normal 减面后重算，skin 数据丢弃——烘焙静态姿态）
    const keep = new THREE.BufferGeometry();
    keep.setAttribute('position', geo.getAttribute('position').clone());
    if (geo.getAttribute('uv')) keep.setAttribute('uv', geo.getAttribute('uv').clone());
    geo = keep.toNonIndexed();
    geo.applyMatrix4(mesh.matrixWorld);
    bakeVertexColors(geo, mesh.material as THREE.Material);
    parts.push(geo);
    void (obj as THREE.SkinnedMesh).isSkinnedMesh; // SkinnedMesh 同样按绑定姿态处理
  });
  return parts;
}

/** 减面：焊接顶点 → Meshopt 简化 → 按用到的顶点压缩。 */
async function simplifyGeometry(
  geo: THREE.BufferGeometry,
  targetTriangles: number,
): Promise<THREE.BufferGeometry> {
  await MeshoptSimplifier.ready;

  const welded = mergeVertices(geo, 1e-4);
  welded.computeVertexNormals();
  const indexAttr = welded.getIndex();
  if (!indexAttr) return welded; // 已无索引（极小模型），原样返回

  const positions = welded.getAttribute('position').array as Float32Array;
  const indices = new Uint32Array(indexAttr.array as ArrayLike<number>);
  const targetIndexCount = Math.max(3, Math.floor((targetTriangles * 2) / 3) * 3);

  const [outIndices] = MeshoptSimplifier.simplify(
    indices,
    new Float32Array(positions),
    3,
    targetIndexCount,
    0.02,
    ['LockBorder'],
  );

  // 按简化后的索引压缩顶点
  const remap = new Map<number, number>();
  const newIndex: number[] = [];
  for (let i = 0; i < outIndices.length; i++) {
    const old = outIndices[i];
    let mapped = remap.get(old);
    if (mapped === undefined) {
      mapped = remap.size;
      remap.set(old, mapped);
    }
    newIndex.push(mapped);
  }

  const srcPos = welded.getAttribute('position');
  const srcCol = welded.getAttribute('color');
  const outPos = new Float32Array(remap.size * 3);
  const outCol = new Float32Array(remap.size * 3);
  for (const [old, nw] of remap) {
    outPos[nw * 3] = srcPos.getX(old);
    outPos[nw * 3 + 1] = srcPos.getY(old);
    outPos[nw * 3 + 2] = srcPos.getZ(old);
    outCol[nw * 3] = srcCol.getX(old);
    outCol[nw * 3 + 1] = srcCol.getY(old);
    outCol[nw * 3 + 2] = srcCol.getZ(old);
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  out.setAttribute('color', new THREE.BufferAttribute(outCol, 3));
  out.setIndex(new THREE.BufferAttribute(new Uint32Array(newIndex), 1));
  out.computeVertexNormals();
  return out;
}

/** 归一化：XZ 居中、脚底落地、均匀缩放到目标身高。 */
function normalizeGeometry(geo: THREE.BufferGeometry, targetHeight: number): void {
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const size = new THREE.Vector3();
  bb.getSize(size);
  const scale = targetHeight / Math.max(0.01, size.y);
  const cx = (bb.min.x + bb.max.x) / 2;
  const cz = (bb.min.z + bb.max.z) / 2;
  geo.translate(-cx, -bb.min.y, -cz);
  geo.scale(scale, scale, scale);
  geo.computeBoundingSphere();
}

// three 的 Object3D 类型引用（避免额外 import 噪音）
type Object3D = THREE.Object3D;

export interface MonsterAsset {
  /** 减面 + 顶点色烘焙几何（给 InstancedMesh 兜底层）。 */
  baked: THREE.BufferGeometry;
  /** GLB 原始场景（给骨骼动画层克隆）。 */
  source: THREE.Object3D;
  /** 动画剪辑（Idle / Walk / Run / Attack / Roar / Die）。 */
  clips: THREE.AnimationClip[];
}

/** 单个怪物的完整加载管线。失败时抛错，由调用方决定回退策略。 */
export async function loadMonsterAsset(opts: MonsterLoadOptions): Promise<MonsterAsset> {
  const loader = new GLTFLoader();
  const res = await fetch(opts.url);
  if (!res.ok) throw new Error(`GLB 下载失败 ${res.status}: ${opts.url}`);
  const buffer = await res.arrayBuffer();
  const gltf = await loader.parseAsync(buffer, '');

  // ---------- 烘焙几何（InstancedMesh 兜底层用） ----------
  const parts = collectBakedParts(gltf.scene);
  if (parts.length === 0) throw new Error(`GLB 内没有网格: ${opts.url}`);
  const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false)!;
  parts.forEach((g) => {
    if (g !== merged) g.dispose();
  });

  const triCount = (merged.getIndex()?.count ?? merged.getAttribute('position').count) / 3;
  const simplified =
    triCount > opts.targetTriangles
      ? await simplifyGeometry(merged, opts.targetTriangles)
      : merged;
  if (simplified !== merged) merged.dispose();

  normalizeGeometry(simplified, opts.targetHeight);

  return {
    baked: simplified,
    source: gltf.scene,
    clips: gltf.animations,
  };
}
