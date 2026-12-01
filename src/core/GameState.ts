/**
 * 全局游戏状态：纯数据容器，禁止引入 three 或任何渲染/UI 概念。
 * 渲染层只读取本状态做同步，输入层只写入 towerAngle / timeScale / quality。
 */

// 显式 .ts 扩展名：零依赖测试用 node --experimental-strip-types 直接跑 TS，需要真实路径
import { BALANCE, TOWER_POSITION, xpToNextLevel } from '../config/balance.ts';

export type GamePhase = 'menu' | 'playing' | 'levelup' | 'paused' | 'gameover';

export type GameOverReason = 'wall' | 'boss' | 'time';

export type QualityLevel = 'high' | 'mid' | 'low';

/** 箭塔战斗属性（技能通过 apply 直接修改这里）。 */
export interface TowerStats {
  damage: number;
  /** 发射间隔（秒），攻速技能会乘性减少。 */
  cooldown: number;
  projectileSpeed: number;
  projectileRadius: number;
  projectileRange: number;
  projectileCount: number;
  pierce: number;
  critChance: number;
  critMultiplier: number;
  bossDamageMultiplier: number;
  freezeChance: number;
  freezeDuration: number;
  xpMultiplier: number;
}

export interface GameState {
  phase: GamePhase;
  /** 守卫时长（秒），模拟时间，仅 playing 时推进。 */
  time: number;
  level: number;
  xp: number;
  xpToNext: number;
  kills: number;

  wallDurability: number;
  wallMaxDurability: number;

  /** 箭塔朝向（弧度）：方向向量 = (sin a, cos a)。无插值，跟手。 */
  towerAngle: number;
  towerX: number;
  towerZ: number;

  stats: TowerStats;
  /** 已习技能等级，id -> level。 */
  skillLevels: Record<string, number>;

  /** 重燃币剩余数量。 */
  rerolls: number;

  /** BOSS 是否已登场 / 是否仍在场。 */
  bossSpawned: boolean;
  bossAlive: boolean;
  /** 对 BOSS 的累计伤害（乘 bossDamageMultiplier）。 */
  bossDamageAccumulator: number;

  timeScale: number;
  quality: QualityLevel;

  gameOverReason: GameOverReason | null;

  /** 待处理的升级次数（一次击杀可能连升多级）。 */
  pendingLevels: number;
  /** 技能池耗尽后的溢出补偿等级数（每级 +10% 伤害）。 */
  overflowLevels: number;

  /** 箭塔自动射击冷却计时。 */
  fireCooldown: number;
}

export function createTowerStats(): TowerStats {
  const t = BALANCE.tower;
  return {
    damage: t.baseDamage,
    cooldown: t.baseCooldown,
    projectileSpeed: t.projectileSpeed,
    projectileRadius: t.projectileRadius,
    projectileRange: t.projectileRange,
    projectileCount: t.projectileCount,
    pierce: t.pierce,
    critChance: t.critChance,
    critMultiplier: t.critMultiplier,
    bossDamageMultiplier: t.bossDamageMultiplier,
    freezeChance: t.freezeChance,
    freezeDuration: t.freezeDuration,
    xpMultiplier: t.xpMultiplier,
  };
}

export function createGameState(): GameState {
  return {
    phase: 'playing',
    time: 0,
    level: 1,
    xp: 0,
    xpToNext: xpToNextLevel(1),
    kills: 0,

    wallDurability: BALANCE.wall.maxDurability,
    wallMaxDurability: BALANCE.wall.maxDurability,

    // 初始朝向：朝北（路径方向）
    towerAngle: 0,
    towerX: TOWER_POSITION.x,
    towerZ: TOWER_POSITION.z,

    stats: createTowerStats(),
    skillLevels: {},

    rerolls: BALANCE.reroll.initial,

    bossSpawned: false,
    bossAlive: false,
    bossDamageAccumulator: 0,

    timeScale: 1,
    quality: 'high',

    gameOverReason: null,

    pendingLevels: 0,
    overflowLevels: 0,

    fireCooldown: 0,
  };
}

/** 就地重置（避免重新分配，保持系统持有的引用有效）。 */
export function resetGameState(state: GameState): void {
  Object.assign(state, createGameState());
}
