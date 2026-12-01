/**
 * 伤害系统：暴击判定、护甲减免、冰冻触发，以及 **BOSS 独立分支**。
 *
 * BOSS 语义（spec 5.4，易翻车点 2）：
 *   - 不修改 hp
 *   - 不触发 die()/kill()
 *   - 伤害只写入 state.bossDamageAccumulator（乘 bossDamageMultiplier）
 *   - 抵门仍然判定失败（由 EnemySystem.leak 处理）
 */

import type { EventBus } from '../core/EventBus';
import type { GameState } from '../core/GameState';
import type { Rng } from '../core/Rng';
import type { Enemy, EnemySystem } from './EnemySystem';

export interface DamageResult {
  amount: number;
  crit: boolean;
}

export class DamageSystem {
  private readonly state: GameState;
  private readonly enemies: EnemySystem;
  private readonly bus: EventBus;
  private readonly rng: Rng;

  constructor(state: GameState, enemies: EnemySystem, bus: EventBus, rng: Rng) {
    this.state = state;
    this.enemies = enemies;
    this.bus = bus;
    this.rng = rng;
  }

  /** 掷暴击。返回本次实际伤害。 */
  roll(base: number): DamageResult {
    const stats = this.state.stats;
    const crit = this.rng.next() < stats.critChance;
    const amount = crit ? base * stats.critMultiplier : base;
    return { amount, crit };
  }

  /**
   * 对单个敌人结算伤害。返回最终写入的伤害值（0 表示被护甲完全吸收）。
   * 命中事件由调用方（ProjectileSystem）负责发，或由此处统一发。
   */
  hit(e: Enemy, base: number, emitEvent = true): number {
    if (!e.active) return 0;

    const roll = this.roll(base);
    let amount = roll.amount;

    // ---------- BOSS 独立分支：只累计伤害，不改 hp，不触发 die ----------
    if (e.isBoss) {
      const finalAmount = amount * this.state.stats.bossDamageMultiplier;
      this.state.bossDamageAccumulator += finalAmount;
      if (emitEvent) {
        this.bus.emit('bossDamage', { amount: finalAmount, x: e.x, z: e.z });
        this.bus.emit('enemyHit', { x: e.x, z: e.z, crit: roll.crit, type: e.type });
      }
      return finalAmount;
    }

    // ---------- 普通敌人 ----------
    amount *= 1 - e.armor;
    e.hp -= amount;

    // 冰冻（减速至 0）
    const stats = this.state.stats;
    if (stats.freezeChance > 0 && this.rng.next() < stats.freezeChance) {
      e.slowTimer = Math.max(e.slowTimer, stats.freezeDuration);
    }

    if (emitEvent) {
      this.bus.emit('enemyHit', { x: e.x, z: e.z, crit: roll.crit, type: e.type });
    }

    if (e.hp <= 0) {
      this.enemies.kill(e, this.state);
    }
    return amount;
  }

  /** 范围伤害（供将来的爆炸技能扩展，当前未使用但保持接口完整）。 */
  hitRadius(x: number, z: number, radius: number, base: number): number {
    const r2 = radius * radius;
    let total = 0;
    for (const e of this.enemies.pool) {
      if (!e.active) continue;
      const dx = e.x - x;
      const dz = e.z - z;
      if (dx * dx + dz * dz <= r2) total += this.hit(e, base);
    }
    return total;
  }
}
