/**
 * 骨骼动画敌人层：给预算内的敌人挂**真正的 GLB 骨骼动画**（Walk / Idle 剪辑）。
 *
 * 架构（与烘焙 InstancedMesh 层配合）：
 *  - 每张图的敌人大都 ≤ 预算（26/16/0 按画质档），这些敌人各分得一只
 *    SkinnedMesh 克隆（SkeletonUtils.clone，独享骨架），逐只播放走路动画；
 *  - 超出预算的敌人由 EnemyRenderer 的烘焙实例层兜底（无动画但不掉帧）；
 *  - `claimed` 暴露本层认领的敌人 id，烘焙层跳过它们避免双重绘制。
 *
 * 动画规则：
 *  - 行走播 Walk 剪辑，混合器时间轴 × 状态倍速（暂停/2× 自动同步）；
 *  - 冰冻/减速中的敌人切 Idle；
 *  - 剪辑时间尺度按敌人速度缩放（快 oath 走得快）。
 */

import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { EnemySystem } from '../simulation/EnemySystem';
import type { Enemy } from '../simulation/EnemySystem';
import type { EnemyTypeId } from '../config/enemies';

interface MonsterTemplate {
  /** 归一化后的模板（脚底 y=0、XZ 居中、缩放到位），克隆用。 */
  template: THREE.Object3D;
  walk?: THREE.AnimationClip;
  idle?: THREE.AnimationClip;
}

interface Rig {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  walk?: THREE.AnimationAction;
  idle?: THREE.AnimationAction;
  /** 当前绑定的敌人 id（-1 = 空闲）。 */
  enemyId: number;
}

const TYPE_ORDER: EnemyTypeId[] = ['normal', 'fast', 'elite', 'boss'];

function findClip(clips: THREE.AnimationClip[], keyword: string): THREE.AnimationClip | undefined {
  const kw = keyword.toLowerCase();
  return clips.find((c) => c.name.toLowerCase() === kw) ?? clips.find((c) => c.name.toLowerCase().includes(kw));
}

export class AnimatedEnemyLayer {
  private readonly root = new THREE.Group();
  private readonly templates = new Map<EnemyTypeId, MonsterTemplate>();
  private readonly pools = new Map<EnemyTypeId, Rig[]>();
  private readonly rosters = new Map<EnemyTypeId, Enemy[]>();
  private readonly claimed = new Set<number>();
  private readonly caps: Record<EnemyTypeId, number>;

  constructor(scene: THREE.Scene, caps: Record<EnemyTypeId, number>) {
    this.caps = caps;
    for (const type of TYPE_ORDER) {
      this.pools.set(type, []);
      this.rosters.set(type, []);
    }
    this.root.name = 'animated-enemies';
    scene.add(this.root);
  }

  /** 本帧认领的敌人 id（烘焙实例层据此跳过绘制）。 */
  get claimedIds(): ReadonlySet<number> {
    return this.claimed;
  }

  /**
   * 注册一个怪物模板（GLB 场景 + 动画剪辑），并归一化到目标身高。
   * 模板保持未克隆状态；克隆骨架在 update 里按需惰性创建。
   */
  registerSource(
    type: EnemyTypeId,
    gltfScene: THREE.Object3D,
    clips: THREE.AnimationClip[],
    targetHeight: number,
  ): void {
    gltfScene.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(gltfScene);
    const size = box.getSize(new THREE.Vector3());
    const scale = targetHeight / Math.max(0.01, size.y);
    const cx = (box.min.x + box.max.x) / 2;
    const cz = (box.min.z + box.max.z) / 2;

    const inner = gltfScene;
    inner.position.set(-cx * scale, -box.min.y * scale, -cz * scale);

    const template = new THREE.Group();
    template.add(inner);
    template.scale.setScalar(scale);

    // 材质修正：GLB 的 Standard 材质在无环境贴图的光照下会发黑，压成漫反射观感
    template.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        if (std.isMeshStandardMaterial) {
          std.metalness = 0;
          std.roughness = 1;
          std.needsUpdate = true;
        }
      }
    });

    this.templates.set(type, {
      template,
      walk: findClip(clips, 'walk'),
      idle: findClip(clips, 'idle') ?? findClip(clips, 'run'),
    });
  }

  /** 每帧调用（render 阶段，dt 已含全局倍速）。 */
  update(dt: number, enemies: EnemySystem): void {
    this.claimed.clear();

    // 按类型收集存活敌人（按 serial 稳定排序），复用数组避免每帧分配
    for (const type of TYPE_ORDER) {
      const roster = this.rosters.get(type)!;
      roster.length = 0;
    }
    for (const e of enemies.pool) {
      if (!e.active) continue;
      this.rosters.get(e.type)!.push(e);
    }
    for (const type of TYPE_ORDER) {
      this.rosters.get(type)!.sort((a, b) => a.serial - b.serial);
    }

    for (const type of TYPE_ORDER) {
      const template = this.templates.get(type);
      const rigs = this.pools.get(type)!;
      const roster = this.rosters.get(type)!;
      const cap = Math.min(this.caps[type], roster.length);

      // 惰性建骨架：需要几只建几只（不超过该类型上限）
      if (template && rigs.length < cap) {
        for (let i = rigs.length; i < cap; i++) rigs.push(this.createRig(template));
      }

      // 稳定分配：第 i 老的敌人绑定第 i 个骨架
      for (let i = 0; i < rigs.length; i++) {
        const rig = rigs[i];
        const e = roster[i];
        if (!e) {
          this.release(rig);
          continue;
        }
        this.claimed.add(e.id);
        rig.enemyId = e.id;
        rig.root.visible = true;
        rig.root.position.set(e.x, 0, e.z);
        rig.root.rotation.y = e.angle;

        // 冰冻切 Idle；Walk 剪辑速度随敌人移速缩放
        const frozen = e.slowTimer > 0;
        if (rig.walk) rig.walk.setEffectiveWeight(frozen ? 0 : 1);
        if (rig.idle) rig.idle.setEffectiveWeight(frozen ? 1 : 0);
        rig.mixer.timeScale = Math.min(1.5, Math.max(0.7, e.speed / 3));
        rig.mixer.update(dt);
      }
    }

    void dt;
  }

  private createRig(template: MonsterTemplate): Rig {
    const obj = cloneSkeleton(template.template);
    const mixer = new THREE.AnimationMixer(obj);
    const rig: Rig = { root: obj as THREE.Group, mixer, enemyId: -1 };

    if (template.walk) {
      rig.walk = mixer.clipAction(template.walk);
      rig.walk.setEffectiveWeight(1);
      rig.walk.play();
    }
    if (template.idle) {
      rig.idle = mixer.clipAction(template.idle);
      rig.idle.setEffectiveWeight(0);
      rig.idle.play();
    }

    rig.root.visible = false;
    this.root.add(rig.root);
    return rig;
  }

  private release(rig: Rig): void {
    if (rig.enemyId === -1 && !rig.root.visible) return;
    rig.enemyId = -1;
    rig.root.visible = false;
  }

  dispose(): void {
    for (const rigs of this.pools.values()) {
      for (const rig of rigs) {
        rig.mixer.stopAllAction();
        rig.root.traverse((obj) => {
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
    this.pools.clear();
    this.templates.clear();
  }
}
