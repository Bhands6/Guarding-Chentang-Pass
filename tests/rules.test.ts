/**
 * 零依赖回归测试（node:test + node:assert，不引入 vitest/jest）。
 *
 * 跑法：npm test
 *   底层是 `node --experimental-strip-types --test tests/*.test.ts`
 *   —— Node 22 原生剥离 TS 类型，直接跑 .ts，不需要编译产物。
 *
 * 只覆盖 4 条最容易被后人改坏的规则，每条一个独立 test：
 *   1. PathSystem 弧长/端点夹取/切线角度（含负 dist 与超长）
 *   2. DamageSystem 对 BOSS 只累计伤害、不改 hp、不触发击杀
 *   3. skills 的依赖门槛与满级出池
 *   4. WaveDirector 的 BOSS 只出一次 / 停刷小怪 / 25:00 结算
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { PathSystem } from '../src/simulation/PathSystem.ts';
import { EnemySystem } from '../src/simulation/EnemySystem.ts';
import { DamageSystem } from '../src/simulation/DamageSystem.ts';
import { WaveDirector } from '../src/simulation/WaveDirector.ts';
import { EventBus } from '../src/core/EventBus.ts';
import { Rng } from '../src/core/Rng.ts';
import { createGameState } from '../src/core/GameState.ts';
import { BALANCE } from '../src/config/balance.ts';
import { ENEMY_TYPES } from '../src/config/enemies.ts';
import { SKILL_BY_ID, applySkill, availableSkills, skillLevel } from '../src/config/skills.ts';

// ---------------------------------------------------------------- 1. PathSystem
test('PathSystem: 总长 / 端点夹取 / 切线角度 / 零分配写回', () => {
  // (0,0) -> (3,0) -> (3,4)：两段 3 + 4，总长 7
  const path = new PathSystem([
    { x: 0, z: 0 },
    { x: 3, z: 0 },
    { x: 3, z: 4 },
  ]);

  assert.equal(path.getTotalLength(), 7);

  // 端点夹取：负 dist 与超长都必须夹到端点，不能出现 NaN / 越界
  const atNegative = path.posAt(-10);
  assert.deepEqual([atNegative.x, atNegative.z], [0, 0]);
  const atOver = path.posAt(1e6);
  assert.deepEqual([atOver.x, atOver.z], [3, 4]);

  // 第一段方向 +X：angle = atan2(1, 0) = PI/2
  const seg1 = path.posAt(1.5);
  assert.equal(seg1.x, 1.5);
  assert.equal(seg1.z, 0);
  assert.ok(Math.abs(seg1.angle - Math.PI / 2) < 1e-9, `seg1.angle=${seg1.angle}`);

  // 第二段方向 +Z：angle = atan2(0, 1) = 0
  const seg2 = path.posAt(5);
  assert.equal(seg2.x, 3);
  assert.equal(seg2.z, 2);
  assert.ok(Math.abs(seg2.angle) < 1e-9, `seg2.angle=${seg2.angle}`);

  // 传入 out 时必须写回同一个对象（热路径零分配契约）
  const out = { x: 0, z: 0, angle: 0 };
  const returned = path.posAt(2, out);
  assert.equal(returned, out);
  assert.equal(out.x, 2);
});

// -------------------------------------------------------------- 2. DamageSystem
test('DamageSystem: 对 BOSS 只累计伤害，不改 hp、不触发击杀', () => {
  const bus = new EventBus();
  let killEvents = 0;
  let bossDamageEvents = 0;
  bus.on('enemyKilled', () => {
    killEvents++;
  });
  bus.on('bossDamage', () => {
    bossDamageEvents++;
  });

  const state = createGameState();
  state.stats.critChance = 0; // 关掉暴击，数值可预期
  state.stats.critMultiplier = 1;
  state.stats.bossDamageMultiplier = 2;

  const path = new PathSystem([
    { x: 0, z: 0 },
    { x: 20, z: 0 },
  ]);
  const enemies = new EnemySystem(path, bus);
  const damage = new DamageSystem(state, enemies, bus, new Rng(12345));

  const boss = enemies.spawnBoss(ENEMY_TYPES.boss, 1, 1);
  const hpBefore = boss.hp;
  const killsBefore = state.kills;

  const finalDamage = damage.hit(boss, 100);

  // 100 基础伤害 × bossDamageMultiplier 2 = 200，且只进累加器
  assert.equal(finalDamage, 200);
  assert.equal(state.bossDamageAccumulator, 200);
  assert.equal(bossDamageEvents, 1);

  // 关键语义：hp 不变、没死、不算击杀
  assert.equal(boss.hp, hpBefore);
  assert.equal(boss.active, true);
  assert.equal(state.kills, killsBefore);
  assert.equal(killEvents, 0);
});

// -------------------------------------------------------------------- 3. skills
test('skills: 依赖门槛（seal_count 需先学 seal）与满级出池', () => {
  const state = createGameState();

  // 初始池里不该有依赖技能
  const initialIds = availableSkills(state).map((s) => s.id);
  assert.ok(!initialIds.includes('seal_count'), '未学 seal 时 seal_count 不能进池');
  assert.ok(!initialIds.includes('blade_count'), '未学 blade 时 blade_count 不能进池');

  // 学了 seal 之后，seal_count 才进池，blade_count 仍不进
  applySkill(state, 'seal');
  const afterSeal = availableSkills(state).map((s) => s.id);
  assert.ok(afterSeal.includes('seal_count'));
  assert.ok(!afterSeal.includes('blade_count'));

  // 点满后等级封顶且不再进池（多点了也不能溢出）
  const maxLevel = SKILL_BY_ID.seal_count.maxLevel;
  for (let i = 0; i < maxLevel + 5; i++) applySkill(state, 'seal_count');
  assert.equal(skillLevel(state, 'seal_count'), maxLevel);
  assert.ok(!availableSkills(state).map((s) => s.id).includes('seal_count'));
});

// --------------------------------------------------------------- 4. WaveDirector
test('WaveDirector: BOSS 只出一次并停刷小怪；到点强制结算', () => {
  const bus = new EventBus();
  const reasons: string[] = [];
  bus.on('gameOver', (e) => reasons.push(e.reason));

  const state = createGameState();
  const path = new PathSystem([
    { x: 0, z: 0 },
    { x: 40, z: 0 },
  ]);
  const enemies = new EnemySystem(path, bus);
  const director = new WaveDirector(enemies, bus, new Rng(7));

  const bossesActive = (): number => enemies.pool.filter((e) => e.active && e.isBoss).length;

  // 先跑几帧普通刷怪，确认有怪
  for (let i = 0; i < 120; i++) director.update(1 / 60, state);
  assert.ok(enemies.activeCount > 0, '普通波次应该刷出敌人');

  // 到 20:00：BOSS 登场
  state.time = BALANCE.timeline.bossAt;
  director.update(1 / 60, state);
  assert.equal(state.bossSpawned, true);
  assert.equal(bossesActive(), 1);

  // BOSS 之后不再刷普通怪，也不会再出第二只 BOSS
  const activeAfterBoss = enemies.activeCount;
  for (let i = 0; i < 300; i++) director.update(1 / 60, state);
  assert.equal(bossesActive(), 1, 'BOSS 只能出现一次');
  assert.equal(enemies.activeCount, activeAfterBoss, 'BOSS 出现后必须停止刷新普通怪');

  // 到 25:00：强制结算
  state.time = BALANCE.timeline.forceEndAt;
  director.update(1 / 60, state);
  assert.deepEqual(reasons, ['time']);
});
