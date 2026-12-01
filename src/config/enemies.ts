/**
 * 敌人类型表（数据驱动）。
 * 纯数据，无 three 依赖；渲染层按 type 查视觉参数。
 *
 * 视觉：每个类型对应 CharacterFactory 里的一个**卡通小人**合成几何
 * （原点在脚底、按最终尺寸制作），渲染层不再需要 shape/scale 字段。
 */

export type EnemyTypeId = 'normal' | 'fast' | 'elite' | 'boss';

export interface EnemyTypeDef {
  id: EnemyTypeId;
  name: string;
  /** 基础血量（会被波次倍率放大）。 */
  maxHp: number;
  /** 基础移动速度（单位/秒，会被波次倍率放大）。 */
  speed: number;
  /** 命中判定半径。 */
  radius: number;
  /** 护甲：伤害减免比例 0~0.9。 */
  armor: number;
  /** 击杀经验。 */
  xp: number;
  /** 抵门扣除的城墙耐久。 */
  wallDamage: number;
  /** 主色（十六进制，供脚底光环与粒子取色）。 */
  color: number;
  /** 自发光色（Lambert 材质 emissive，与顶点色叠加）。 */
  emissive: number;
  /** 该类渲染实例容量（固定，不扩容）。 */
  capacity: number;
  isBoss: boolean;
}

export const ENEMY_TYPES: Record<EnemyTypeId, EnemyTypeDef> = {
  normal: {
    id: 'normal',
    name: '石俑兵',
    maxHp: 12,
    speed: 3.0,
    radius: 0.45,
    armor: 0,
    xp: 4,
    wallDamage: 6,
    // 冷白偏蓝：深色路面上必须"抠"得出来
    color: 0xd8e2f5,
    emissive: 0x2a3a5c,
    capacity: 120,
    isBoss: false,
  },
  fast: {
    id: 'fast',
    name: '疾风傀',
    maxHp: 7,
    speed: 5.4,
    radius: 0.34,
    armor: 0,
    xp: 5,
    wallDamage: 4,
    // 青绿
    color: 0x5effd0,
    emissive: 0x155a4a,
    capacity: 60,
    isBoss: false,
  },
  elite: {
    id: 'elite',
    name: '甲胄卫',
    maxHp: 68,
    speed: 2.2,
    radius: 0.72,
    armor: 0.26,
    xp: 15,
    wallDamage: 14,
    // 暖橙
    color: 0xffb463,
    emissive: 0x5a2e08,
    capacity: 40,
    isBoss: false,
  },
  boss: {
    id: 'boss',
    name: '敖闰',
    /** BOSS 血量不参与死亡判定，此处仅作占位。 */
    maxHp: 1,
    /**
     * BOSS 行进速度刻意极慢：随机地图路径全长 89~148，20:00 登场后抵达城门
     * 需要 740~1200 秒，保证 25:00 强制结算先发生（BOSS 抵门分支只是安全网）。
     */
    speed: 0.12,
    radius: 2.4,
    armor: 0,
    xp: 0,
    /** BOSS 抵门直接失败（由 EnemySystem 走独立分支）。 */
    wallDamage: 999,
    color: 0xff6a3e,
    emissive: 0x6e1c8c,
    capacity: 4,
    isBoss: true,
  },
};

/** 按权重索引挑选类型。 */
export const POOL_ORDER: EnemyTypeId[] = ['normal', 'fast', 'elite'];

/** 渲染层用的粒子颜色（数量小，按类型映射）。 */
export const ENEMY_COLORS: Record<EnemyTypeId, number> = {
  normal: ENEMY_TYPES.normal.color,
  fast: ENEMY_TYPES.fast.color,
  elite: ENEMY_TYPES.elite.color,
  boss: ENEMY_TYPES.boss.color,
};
