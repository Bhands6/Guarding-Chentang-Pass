/**
 * 波次导演：按守卫时长推进敌人强度，并在 20:00 触发 BOSS、25:00 强制结算。
 * 纯逻辑层：不引用任何 3D 渲染库。
 *
 * BOSS 出现后立刻停止普通刷怪（spec 2.2）。
 */

import {
  BALANCE,
  enemyTypeWeights,
  spawnBatchCount,
  spawnInterval,
  waveHpMultiplier,
  waveSpeedMultiplier,
} from '../config/balance.ts';
import { ENEMY_TYPES, POOL_ORDER, type EnemyTypeDef, type EnemyTypeId } from '../config/enemies.ts';
import type { EventBus } from '../core/EventBus';
import type { GameState } from '../core/GameState';
import type { Rng } from '../core/Rng';
import type { EnemySystem } from './EnemySystem';

export class WaveDirector {
  private spawnTimer = 0;

  private readonly enemies: EnemySystem;
  private readonly bus: EventBus;
  private readonly rng: Rng;

  constructor(enemies: EnemySystem, bus: EventBus, rng: Rng) {
    this.enemies = enemies;
    this.bus = bus;
    this.rng = rng;
  }

  reset(): void {
    this.spawnTimer = 0;
  }

  update(dt: number, state: GameState): void {
    if (state.phase === 'gameover') return;

    // ---------- 25:00 强制结算 ----------
    if (state.time >= BALANCE.timeline.forceEndAt) {
      state.gameOverReason = 'time';
      this.bus.emit('gameOver', { reason: 'time' });
      return;
    }

    // ---------- 20:00 BOSS 登场，并停止普通刷怪 ----------
    if (!state.bossSpawned && state.time >= BALANCE.timeline.bossAt) {
      this.spawnBoss(state);
      return; // 本帧不再刷小怪
    }

    if (state.bossSpawned) {
      // BOSS 已登场：不再刷新普通怪
      return;
    }

    // ---------- 普通刷怪 ----------
    const interval = spawnInterval(state.time);
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;
    this.spawnTimer = Math.max(interval, 0.02);

    const batch = spawnBatchCount(state.time);
    const hpMul = waveHpMultiplier(state.time);
    const speedMul = waveSpeedMultiplier(state.time);

    for (let i = 0; i < batch; i++) {
      const def = this.pickType(state.time);
      const enemy = this.enemies.spawn(def, hpMul, speedMul);
      if (!enemy) break; // 达到容量上限：拒绝生成，等待自然消化
    }
  }

  private pickType(elapsed: number): EnemyTypeDef {
    const [wNormal, wFast, wElite] = enemyTypeWeights(elapsed);
    const r = this.rng.next() * (wNormal + wFast + wElite);
    let idx: EnemyTypeId;
    if (r < wNormal) idx = POOL_ORDER[0];
    else if (r < wNormal + wFast) idx = POOL_ORDER[1];
    else idx = POOL_ORDER[2];
    return ENEMY_TYPES[idx];
  }

  private spawnBoss(state: GameState): void {
    const def = ENEMY_TYPES.boss;
    // BOSS 血量不参与判定；速度不吃波次倍率（否则会提前抵达城门）
    this.enemies.spawnBoss(def, 1, 1);
    state.bossSpawned = true;
    state.bossAlive = true;
    state.bossDamageAccumulator = 0;
    // spawnBoss 内部已发出 bossSpawn 事件（带坐标）
  }
}
