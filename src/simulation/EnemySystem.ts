/**
 * 敌人系统：固定容量对象池 + 弧长移动。
 * 纯逻辑层：不引用任何 3D 渲染库。
 *
 * 池语义：容量 120（BALANCE.caps.enemies），达上限拒绝生成；
 * 同类型渲染实例达上限时由渲染层复用最旧索引。
 */

import { BALANCE } from '../config/balance.ts';
import type { EnemyTypeDef, EnemyTypeId } from '../config/enemies';
import type { EventBus } from '../core/EventBus';
import type { GameState } from '../core/GameState';
import type { PathPose, PathSystem } from './PathSystem';

export interface Enemy {
  id: number;
  active: boolean;
  type: EnemyTypeId;
  isBoss: boolean;
  /** 在路径上走过的弧长。 */
  dist: number;
  hp: number;
  maxHp: number;
  speed: number;
  radius: number;
  armor: number;
  xpReward: number;
  wallDamage: number;
  /** 世界坐标与朝向（每帧由 PathSystem 反查写入）。 */
  x: number;
  z: number;
  angle: number;
  /** 冰冻计时（>0 时停止移动）。 */
  slowTimer: number;
  /** 存活时长，用于出场弹入与呼吸动画。 */
  age: number;
  /** 生成序号，用于渲染层判断“最旧”。 */
  serial: number;
}

function createEnemy(): Enemy {
  return {
    id: 0,
    active: false,
    type: 'normal',
    isBoss: false,
    dist: 0,
    hp: 0,
    maxHp: 0,
    speed: 0,
    radius: 0.4,
    armor: 0,
    xpReward: 0,
    wallDamage: 0,
    x: 0,
    z: 0,
    angle: 0,
    slowTimer: 0,
    age: 0,
    serial: 0,
  };
}

export class EnemySystem {
  readonly pool: Enemy[] = [];
  activeCount = 0;

  private nextId = 1;
  private serial = 0;
  private spawnCursor = 0;
  /** 复用的路径采样对象（每帧 120 次 posAt 不再 new）。 */
  private readonly poseScratch: PathPose = { x: 0, z: 0, angle: 0 };

  private path: PathSystem;
  private readonly bus: EventBus;

  // 注意：不用 TS 参数属性（Node 原生类型剥离不支持），显式声明 + 赋值
  constructor(path: PathSystem, bus: EventBus) {
    this.path = path;
    this.bus = bus;
    for (let i = 0; i < BALANCE.caps.enemies; i++) this.pool.push(createEnemy());
  }

  /** 换地图：整体替换路径（调用方需同时清空敌人池，避免旧敌人停留在旧路径坐标系）。 */
  setPath(path: PathSystem): void {
    this.path = path;
  }

  /** 生成敌人。达容量上限返回 null（拒绝生成，而不是无限增长）。 */
  spawn(def: EnemyTypeDef, hpMul: number, speedMul: number): Enemy | null {
    if (this.activeCount >= BALANCE.caps.enemies) return null;

    let slot: Enemy | null = null;
    const n = this.pool.length;
    for (let i = 0; i < n; i++) {
      const idx = (this.spawnCursor + i) % n;
      if (!this.pool[idx].active) {
        slot = this.pool[idx];
        this.spawnCursor = (idx + 1) % n;
        break;
      }
    }
    if (!slot) return null;

    this.initEnemy(slot, def, hpMul, speedMul, 0);
    return slot;
  }

  /** 生成 BOSS：池满时抢占最旧的普通敌人。 */
  spawnBoss(def: EnemyTypeDef, hpMul: number, speedMul: number): Enemy {
    if (this.activeCount >= BALANCE.caps.enemies) {
      let oldest: Enemy | null = null;
      for (const e of this.pool) {
        if (!e.active || e.isBoss) continue;
        if (!oldest || e.serial < oldest.serial) oldest = e;
      }
      if (oldest) {
        oldest.active = false;
        this.activeCount--;
      }
    }

    let slot: Enemy | null = null;
    for (const e of this.pool) {
      if (!e.active) {
        slot = e;
        break;
      }
    }
    if (!slot) slot = this.pool[0]; // 理论不可达

    this.initEnemy(slot, def, hpMul, speedMul, 0);
    this.bus.emit('bossSpawn', { x: slot.x, z: slot.z });
    return slot;
  }

  private initEnemy(
    e: Enemy,
    def: EnemyTypeDef,
    hpMul: number,
    speedMul: number,
    startDist: number,
  ): void {
    e.id = this.nextId++;
    e.serial = this.serial++;
    e.active = true;
    e.type = def.id;
    e.isBoss = def.isBoss;
    e.dist = startDist;
    e.maxHp = def.maxHp * hpMul;
    e.hp = e.maxHp;
    e.speed = def.speed * speedMul;
    e.radius = def.radius;
    e.armor = def.armor;
    e.xpReward = def.xp;
    e.wallDamage = def.wallDamage;
    e.slowTimer = 0;
    e.age = 0;
    const pose = this.path.posAt(Math.max(0, startDist), this.poseScratch);
    e.x = pose.x;
    e.z = pose.z;
    e.angle = pose.angle;
    this.activeCount++;
  }

  update(dt: number, state: GameState): void {
    const total = this.path.getTotalLength();
    // 箭塔就是进攻终点：怪物走到塔基边缘即停下攻城（不再穿进塔里）
    const stopDist = Math.max(0, total - 1.6);

    for (const e of this.pool) {
      if (!e.active) continue;

      e.age += dt;

      let moveSpeed = e.speed;
      if (e.slowTimer > 0) {
        e.slowTimer -= dt;
        moveSpeed = 0;
      }
      e.dist += moveSpeed * dt;

      const pose = this.path.posAt(e.dist, this.poseScratch);
      e.x = pose.x;
      e.z = pose.z;
      e.angle = pose.angle;

      if (e.dist >= stopDist) this.leak(e, state);
    }
  }

  /**
   * 攻城：怪物走到箭塔基边即扣城防耐久；BOSS 走到塔边直接失败。
   *
   * 注意：BOSS 速度 0.12，随机地图路径全长 95~154，抵达需要 790~1280 秒，
   * 而 25:00 强制结算在 20:00 之后只有 300 秒，所以 BOSS 正常情况下必然
   * 走不到塔前 —— 下面这条分支是**安全网**（防速度/路径/结算时间被调参后
   * 出现"BOSS 抵门却不判负"的漏洞），不是一条正常可达的失败路径。
   * 若后续把 BOSS 做成会推近的威胁，这里就是正确的落点，不需要改。
   */
  private leak(e: Enemy, state: GameState): void {
    e.active = false;
    this.activeCount = Math.max(0, this.activeCount - 1);

    this.bus.emit('wallHit', { x: e.x, z: e.z, damage: e.wallDamage });

    if (e.isBoss) {
      state.bossAlive = false;
      state.wallDurability = 0;
      state.gameOverReason = 'boss';
      this.bus.emit('gameOver', { reason: 'boss' });
      return;
    }

    state.wallDurability -= e.wallDamage;
    if (state.wallDurability <= 0) {
      state.wallDurability = 0;
      if (state.phase !== 'gameover') {
        state.gameOverReason = 'wall';
        this.bus.emit('gameOver', { reason: 'wall' });
      }
    }
  }

  /** 击杀结算：加经验、记战绩、发事件。 */
  kill(e: Enemy, state: GameState): void {
    if (!e.active) return;
    e.active = false;
    this.activeCount = Math.max(0, this.activeCount - 1);
    if (e.isBoss) {
      // BOSS 语义上不会死亡；此处仅作防御
      state.bossAlive = false;
      return;
    }
    state.kills++;
    state.xp += e.xpReward * state.stats.xpMultiplier;
    this.bus.emit('enemyKilled', { x: e.x, z: e.z, type: e.type });
  }

  getBoss(): Enemy | null {
    for (const e of this.pool) {
      if (e.active && e.isBoss) return e;
    }
    return null;
  }

  /** 随机存活敌人（供自动技能锁定）。 */
  randomActive(rng: { int(max: number): number }): Enemy | null {
    if (this.activeCount === 0) return null;
    const start = rng.int(this.pool.length);
    const n = this.pool.length;
    for (let i = 0; i < n; i++) {
      const e = this.pool[(start + i) % n];
      if (e.active) return e;
    }
    return null;
  }

  clear(): void {
    for (const e of this.pool) e.active = false;
    this.activeCount = 0;
    this.nextId = 1;
    this.serial = 0;
    this.spawnCursor = 0;
  }
}
