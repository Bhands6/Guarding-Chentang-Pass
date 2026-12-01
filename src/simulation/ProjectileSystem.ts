/**
 * 投射物系统：固定容量对象池（200）+ 纯逻辑圆-圆命中检测。
 * 纯逻辑层：不引用任何 3D 渲染库。
 *
 * 三类投射物：
 *   arrow — 箭塔普攻，直线飞行，命中消耗穿透次数
 *   seal  — 强化印记剑气，直线、高穿透
 *   blade — 回旋之刃，飞出一段距离后掉头返回箭塔（往返穿透）
 */

import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import type { GameState } from '../core/GameState';
import type { DamageSystem } from './DamageSystem';
import type { Enemy, EnemySystem } from './EnemySystem';

export type ProjectileKind = 'arrow' | 'seal' | 'blade';

export interface Projectile {
  active: boolean;
  kind: ProjectileKind;
  x: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  /** 已飞行距离。 */
  traveled: number;
  /** 出程最大距离。 */
  range: number;
  damage: number;
  /** 还能穿透的敌人数量。 */
  pierce: number;
  radius: number;
  /** 回旋刃：0 = 出程，1 = 返程。 */
  phase: number;
  /** 自转角度（仅渲染用，逻辑层只累加）。 */
  spin: number;
  age: number;
  serial: number;
  /** 已命中的敌人 id（避免同一投射物反复命中同一敌人）。 */
  readonly hitIds: Int32Array;
  hitCount: number;
}

const MAX_HITS_PER_PROJECTILE = 12;

function createProjectile(): Projectile {
  return {
    active: false,
    kind: 'arrow',
    x: 0,
    z: 0,
    vx: 0,
    vz: 0,
    speed: 0,
    traveled: 0,
    range: 0,
    damage: 0,
    pierce: 0,
    radius: 0.5,
    phase: 0,
    spin: 0,
    age: 0,
    serial: 0,
    hitIds: new Int32Array(MAX_HITS_PER_PROJECTILE),
    hitCount: 0,
  };
}

export class ProjectileSystem {
  readonly pool: Projectile[] = [];
  activeCount = 0;

  private serial = 0;
  private cursor = 0;
  /** 池满时用于“复用最旧”的统计。 */
  private overflowReuse = 0;

  constructor(
    private readonly damage: DamageSystem,
    private readonly bus: EventBus,
  ) {
    for (let i = 0; i < BALANCE.caps.projectiles; i++) this.pool.push(createProjectile());
  }

  get reusedCount(): number {
    return this.overflowReuse;
  }

  /** 取一个空闲槽；池满则覆盖最旧的（对象池语义，拒绝无限增长）。 */
  private acquire(): Projectile {
    const n = this.pool.length;
    for (let i = 0; i < n; i++) {
      const idx = (this.cursor + i) % n;
      const p = this.pool[idx];
      if (!p.active) {
        this.cursor = (idx + 1) % n;
        return p;
      }
    }
    // 全满：复用最旧
    let oldest = this.pool[0];
    for (const p of this.pool) {
      if (p.serial < oldest.serial) oldest = p;
    }
    this.overflowReuse++;
    return oldest;
  }

  private reset(p: Projectile, kind: ProjectileKind): void {
    p.active = true;
    p.kind = kind;
    p.traveled = 0;
    p.phase = 0;
    p.spin = 0;
    p.age = 0;
    p.hitCount = 0;
    p.serial = this.serial++;
  }

  /** 箭塔自动射击：按 cooldown 触发，齐射 projectileCount 支箭。 */
  updateTowerFire(dt: number, state: GameState): void {
    state.fireCooldown -= dt;
    if (state.fireCooldown > 0) return;
    // 允许在严重掉帧时补发，但最多补 2 次，避免一次性刷屏
    state.fireCooldown = Math.max(state.fireCooldown + state.stats.cooldown, 0.02);

    const stats = state.stats;
    const count = Math.max(1, Math.round(stats.projectileCount));
    const spread = BALANCE.tower.spreadRad;
    const baseAngle = state.towerAngle;
    const offsetStart = -((count - 1) * spread) / 2;

    for (let i = 0; i < count; i++) {
      const angle = baseAngle + offsetStart + i * spread;
      this.spawn(
        'arrow',
        state.towerX + Math.sin(angle) * 1.2,
        state.towerZ + Math.cos(angle) * 1.2,
        angle,
        stats.projectileSpeed,
        stats.damage,
        stats.pierce,
        stats.projectileRadius,
        stats.projectileRange,
      );
    }

    // 开火事件：渲染层据此播放后坐力（不改变任何规则数值）
    this.bus.emit('towerFire', { x: state.towerX, z: state.towerZ, count });
  }

  spawn(
    kind: ProjectileKind,
    x: number,
    z: number,
    angle: number,
    speed: number,
    damage: number,
    pierce: number,
    radius: number,
    range: number,
  ): Projectile {
    const p = this.acquire();
    const wasActive = p.active;
    this.reset(p, kind);
    p.x = x;
    p.z = z;
    p.speed = speed;
    p.vx = Math.sin(angle) * speed;
    p.vz = Math.cos(angle) * speed;
    p.damage = damage;
    p.pierce = pierce;
    p.radius = radius;
    p.range = range;
    // 池满复用最旧实例时，活跃数不变
    if (!wasActive) this.activeCount++;
    return p;
  }

  /** 强化印记：向指定点发射剑气。 */
  spawnSeal(fromX: number, fromZ: number, targetX: number, targetZ: number, damage: number, pierce: number): void {
    const dx = targetX - fromX;
    const dz = targetZ - fromZ;
    const len = Math.hypot(dx, dz);
    const angle = len > 1e-5 ? Math.atan2(dx / len, dz / len) : 0;
    const speed = BALANCE.autoSkill.sealSpeed;
    this.spawn('seal', fromX, fromZ, angle, speed, damage, pierce, 0.9, 60);
  }

  /** 回旋之刃：向当前朝向掷出，飞到 range 后返回。 */
  spawnBlade(state: GameState, angleOffset: number, damage: number, pierce: number): void {
    const a = BALANCE.autoSkill;
    const angle = state.towerAngle + angleOffset;
    const p = this.spawn(
      'blade',
      state.towerX + Math.sin(angle) * 1.2,
      state.towerZ + Math.cos(angle) * 1.2,
      angle,
      a.bladeSpeed,
      damage,
      pierce,
      1.0,
      a.bladeRange,
    );
    p.spin = angle;
  }

  update(dt: number, state: GameState, enemies: EnemySystem): void {
    const total = enemies.pool.length;

    for (const p of this.pool) {
      if (!p.active) continue;

      p.age += dt;
      p.spin += dt * 16;

      // 回旋刃返程：朝箭塔方向持续修正
      if (p.kind === 'blade' && p.phase === 1) {
        const dx = state.towerX - p.x;
        const dz = state.towerZ - p.z;
        const len = Math.hypot(dx, dz);
        if (len < 1.6) {
          this.deactivate(p);
          continue;
        }
        const inv = 1 / len;
        p.vx = dx * inv * p.speed;
        p.vz = dz * inv * p.speed;
      }

      const stepX = p.vx * dt;
      const stepZ = p.vz * dt;
      p.x += stepX;
      p.z += stepZ;
      p.traveled += Math.hypot(stepX, stepZ);

      // ---------- 圆-圆命中检测 ----------
      for (let i = 0; i < total; i++) {
        const e = enemies.pool[i];
        if (!e.active) continue;

        const dx = e.x - p.x;
        const dz = e.z - p.z;
        const rr = e.radius + p.radius;
        if (dx * dx + dz * dz > rr * rr) continue;
        if (this.alreadyHit(p, e)) continue;

        this.markHit(p, e);
        this.damage.hit(e, p.damage);
        if (p.pierce <= 0) {
          this.deactivate(p);
          break;
        }
        p.pierce--;
      }
      if (!p.active) continue;

      // ---------- 出程结束 ----------
      if (p.phase === 0 && p.traveled >= p.range) {
        if (p.kind === 'blade') {
          p.phase = 1;
          p.traveled = 0;
          p.hitCount = 0; // 返程可以再命中同一批敌人
        } else {
          this.deactivate(p);
        }
      }
    }
  }

  private alreadyHit(p: Projectile, e: Enemy): boolean {
    for (let i = 0; i < p.hitCount; i++) {
      if (p.hitIds[i] === e.id) return true;
    }
    return false;
  }

  private markHit(p: Projectile, e: Enemy): void {
    if (p.hitCount < p.hitIds.length) {
      p.hitIds[p.hitCount++] = e.id;
    }
  }

  private deactivate(p: Projectile): void {
    p.active = false;
    this.activeCount = Math.max(0, this.activeCount - 1);
  }

  clear(): void {
    for (const p of this.pool) p.active = false;
    this.activeCount = 0;
    this.serial = 0;
    this.cursor = 0;
    this.overflowReuse = 0;
  }
}
