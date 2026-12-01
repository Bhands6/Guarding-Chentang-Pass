/**
 * 轻量类型化事件总线：simulation 发事件，rendering / ui 订阅。
 * 用回调而非 three 的 EventDispatcher，保持 simulation 层零 three 依赖。
 */

import type { EnemyTypeId } from '../config/enemies';
import type { GameOverReason } from './GameState';

export interface GameEvents {
  /** 箭塔开火（渲染层用来做后坐力/枪口反馈）。 */
  towerFire: { x: number; z: number; count: number };
  /** 命中敌人（用于命中火花）。 */
  enemyHit: { x: number; z: number; crit: boolean; type: EnemyTypeId };
  /** 敌人死亡（用于消散粒子）。 */
  enemyKilled: { x: number; z: number; type: EnemyTypeId };
  /** 敌人抵门扣耐久。 */
  wallHit: { x: number; z: number; damage: number };
  /** BOSS 登场。 */
  bossSpawn: { x: number; z: number };
  /** 对 BOSS 造成伤害（只累计，不影响 hp）。 */
  bossDamage: { amount: number; x: number; z: number };
  /** GLB 怪物模型加载完成（调试/验收用）。 */
  monsterModelLoaded: { type: EnemyTypeId };
  /** 升级。 */
  levelUp: { level: number };
  /** 结算。 */
  gameOver: { reason: GameOverReason };
  /** 选定技能。 */
  skillPicked: { id: string };
  /** 重新开局。 */
  restart: Record<string, never>;
}

type Listener<T> = (payload: T) => void;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyListener = Listener<any>;

export class EventBus {
  private readonly map = new Map<keyof GameEvents, Set<AnyListener>>();

  on<K extends keyof GameEvents>(type: K, listener: Listener<GameEvents[K]>): () => void {
    let set = this.map.get(type);
    if (!set) {
      set = new Set();
      this.map.set(type, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
    const set = this.map.get(type);
    if (!set || set.size === 0) return;
    for (const listener of set) listener(payload);
  }

  clear(): void {
    this.map.clear();
  }
}
