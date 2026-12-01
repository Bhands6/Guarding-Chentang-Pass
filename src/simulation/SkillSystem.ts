/**
 * 自动技能系统：强化印记（周期性元素剑气）与回旋之刃（朝向掷出往返刃）的计时与发射。
 * 纯逻辑层：不引用任何 3D 渲染库。
 *
 * 频率与伤害按技能等级换算（技能等级由 config/skills.ts 的 apply 写入 state.skillLevels）。
 */

import { BALANCE } from '../config/balance';
import { skillLevel } from '../config/skills';
import type { GameState } from '../core/GameState';
import type { Rng } from '../core/Rng';
import type { EnemySystem } from './EnemySystem';
import type { ProjectileSystem } from './ProjectileSystem';

export class SkillSystem {
  private sealTimer = 0;
  private bladeTimer = 0;

  constructor(private readonly rng: Rng) {}

  reset(): void {
    this.sealTimer = 0;
    this.bladeTimer = 0;
  }

  /** 强化印记当前间隔（秒）。 */
  sealInterval(state: GameState): number {
    const a = BALANCE.autoSkill;
    const lv = skillLevel(state, 'seal');
    if (lv <= 0) return Infinity;
    return Math.max(0.9, a.sealBaseInterval - (lv - 1) * a.sealIntervalStep);
  }

  /** 回旋之刃当前间隔（秒）。 */
  bladeInterval(state: GameState): number {
    const a = BALANCE.autoSkill;
    const lv = skillLevel(state, 'blade');
    if (lv <= 0) return Infinity;
    return Math.max(1.1, a.bladeBaseInterval - (lv - 1) * a.bladeIntervalStep);
  }

  update(
    dt: number,
    state: GameState,
    enemies: EnemySystem,
    projectiles: ProjectileSystem,
  ): void {
    this.updateSeal(dt, state, enemies, projectiles);
    this.updateBlade(dt, state, projectiles);
  }

  /** 强化印记：向随机敌人发射元素剑气，数量强化每级 +1 个目标。 */
  private updateSeal(
    dt: number,
    state: GameState,
    enemies: EnemySystem,
    projectiles: ProjectileSystem,
  ): void {
    const interval = this.sealInterval(state);
    if (!Number.isFinite(interval)) {
      this.sealTimer = 0;
      return;
    }
    this.sealTimer += dt;
    if (this.sealTimer < interval) return;
    this.sealTimer = 0;

    const a = BALANCE.autoSkill;
    const lv = skillLevel(state, 'seal');
    const extra = skillLevel(state, 'seal_count') * a.sealExtraTargets;
    const targets = 1 + extra;
    const damage = state.stats.damage * (a.sealBaseDamage + (lv - 1) * a.sealDamageStep);
    const pierce = a.sealPierce + lv;

    for (let i = 0; i < targets; i++) {
      const target = enemies.randomActive(this.rng);
      if (!target) break;
      projectiles.spawnSeal(state.towerX, state.towerZ, target.x, target.z, damage, pierce);
    }
  }

  /** 回旋之刃：向当前朝向掷出，数量强化每级 +1 柄。 */
  private updateBlade(dt: number, state: GameState, projectiles: ProjectileSystem): void {
    const interval = this.bladeInterval(state);
    if (!Number.isFinite(interval)) {
      this.bladeTimer = 0;
      return;
    }
    this.bladeTimer += dt;
    if (this.bladeTimer < interval) return;
    this.bladeTimer = 0;

    const a = BALANCE.autoSkill;
    const lv = skillLevel(state, 'blade');
    const count = 1 + skillLevel(state, 'blade_count');
    const damage = state.stats.damage * (a.bladeBaseDamage + (lv - 1) * a.bladeDamageStep);
    const pierce = a.bladePierce + lv * 2;
    const spread = a.bladeSpreadRad;
    const offsetStart = -((count - 1) * spread) / 2;

    for (let i = 0; i < count; i++) {
      projectiles.spawnBlade(state, offsetStart + i * spread, damage, pierce);
    }
  }
}
