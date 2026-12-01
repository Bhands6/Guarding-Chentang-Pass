/**
 * 全局平衡数值与关卡布局。
 *
 * 约定：所有可调数值都放在这里，simulation / rendering 层不出现裸魔数。
 * 本文件不含任何 three 依赖，纯数据。
 */

export interface Vec2 {
  x: number;
  z: number;
}

/**
 * 敌军行进路线（固定折线 + 弧长参数化，不用 A*）。
 * 从左后方的关外山道绕入，终点是城门（陈塘关）。
 * 战场范围：x ∈ [-13, 9.5]，z ∈ [-13, -3]；箭塔位于战场南侧（z 轴正方向）。
 * 布局已按 FOV 45 / 相机偏移 (0,18,14) 反算压缩，保证 16:9 与竖屏都能取全景。
 */
export const PATH_WAYPOINTS: Vec2[] = [
  { x: -13, z: -13 },
  { x: -7, z: -13 },
  { x: -7, z: -5 },
  { x: 0, z: -5 },
  { x: 0, z: -11 },
  { x: 7, z: -11 },
  { x: 7, z: -3 },
  { x: 9.5, z: -3 },
];

/** 城门（路径终点）的世界坐标。 */
export const GATE_POSITION: Vec2 = { x: 9.5, z: -3 };

export const BALANCE = {
  /** 固定模拟步长（秒）。避免高刷屏速度漂移。 */
  fixedDt: 1 / 60,
  /** 单帧最多追赶的模拟步数（8 步覆盖 2× 倍速 + ~15fps；玩法时钟另走墙钟，不受此限）。 */
  maxSubSteps: 8,

  /** 无尽关时间轴（秒）。 */
  timeline: {
    /** BOSS 敖闰出现：20 分钟。 */
    bossAt: 20 * 60,
    /** 强制结算：25 分钟。 */
    forceEndAt: 25 * 60,
  },

  /** 城墙耐久。 */
  wall: {
    maxDurability: 120,
  },

  /** 箭塔初始属性。 */
  tower: {
    /** 箭塔固定位于战场南侧，坐标见 TOWER_POSITION。 */
    baseDamage: 7,
    /** 发射间隔（秒）。 */
    baseCooldown: 0.62,
    /** 投射物速度（单位/秒）。 */
    projectileSpeed: 38,
    /** 投射物命中半径（圆-圆检测）。 */
    projectileRadius: 0.72,
    /** 投射物最大飞行距离。 */
    projectileRange: 52,
    /** 单次齐射箭矢数。 */
    projectileCount: 1,
    /** 分裂箭之间的角度间隔（弧度）。 */
    spreadRad: 0.085,
    /** 初始穿透数（可额外穿过的敌人数）。 */
    pierce: 0,
    critChance: 0.05,
    critMultiplier: 1.5,
    /** 对 BOSS 伤害倍率（BOSS 只累计伤害，不掉血）。 */
    bossDamageMultiplier: 1,
    /** 冰冻（减速至 0）触发概率与持续时间。 */
    freezeChance: 0,
    freezeDuration: 0.5,
    /** 经验倍率。 */
    xpMultiplier: 1,
    /** 每提升 1 级自动成长的单发伤害（覆盖「单发伤害」成长曲线）。 */
    damagePerLevel: 0.07,
  },

  /** 对象池 / 实例化容量（硬上限，达到后拒绝生成或复用最旧）。 */
  caps: {
    enemies: 120,
    projectiles: 200,
    particles: 500,
  },

  /** 经验曲线：xpToNext(level) = base + step * level + powScale * level^pow */
  xp: {
    base: 12,
    step: 9,
    powScale: 2.1,
    pow: 1.75,
  },

  /** 重燃币（三选一刷新次数）。 */
  reroll: {
    initial: 3,
  },

  /** 自动技能（强化印记 / 回旋之刃）基础参数。 */
  autoSkill: {
    /** 强化印记：基础间隔与每级递减。 */
    sealBaseInterval: 3.4,
    sealIntervalStep: 0.45,
    sealBaseDamage: 1.15,
    sealDamageStep: 0.32,
    sealPierce: 2,
    /** 印记数量强化：每个额外印记减少的单次目标上限（不影响）。 */
    sealExtraTargets: 1,

    /** 回旋之刃：基础间隔与每级递减。 */
    bladeBaseInterval: 4.6,
    bladeIntervalStep: 0.55,
    bladeBaseDamage: 0.9,
    bladeDamageStep: 0.28,
    bladeRange: 21,
    bladePierce: 4,
    bladeSpeed: 26,
    bladeSpreadRad: 0.16,

    /** 剑气飞行速度。 */
    sealSpeed: 30,
  },

  /** 波次强度曲线。 */
  wave: {
    /** 血量倍率 = 1 + 分钟数 * hpPerMinute */
    hpPerMinute: 0.8,
    /** 速度倍率上限。 */
    speedMaxBonus: 0.4,
    speedPerMinute: 0.02,
    /** 生成间隔 = max(minInterval, baseInterval - 分钟数 * intervalPerMinute) */
    baseInterval: 1.35,
    intervalPerMinute: 0.075,
    minInterval: 0.18,
    /** 每批数量 = 1 + floor(秒 / batchEverySeconds) */
    batchEverySeconds: 150,
    batchMax: 5,
  },

  /** 质量档位参数。 */
  quality: {
    high: { bloom: true, particleScale: 1, bloomScale: 0.5 },
    mid: { bloom: true, particleScale: 0.6, bloomScale: 0.5 },
    low: { bloom: false, particleScale: 0.3, bloomScale: 0.5 },
  },
} as const;

/** 箭塔位置（战场南侧固定点，位于画面下方前景）。 */
export const TOWER_POSITION: Vec2 = { x: 2, z: 0 };

/** 箭塔占地盒（用于相机取景与碰撞感）。高度约 1.8，避免占屏过大。 */
export const TOWER_SIZE = { radius: 1.35, height: 1.85 } as const;

/**
 * 城门门楼尺寸（局部：X = 门面宽度方向，Z = 进深方向，Y = 高度）。
 *
 * 尺寸约束来自产线实拍复核（CTG-3D-003 返工）：门楼是"目标物"不是"通行物"，
 * 必须在竖屏里读成一个小型关隘，而不是横跨战场的牌楼。
 *   投影总宽 ≤7、总高 ≤6.5、单坡宽 ≤4.6、坡度 22°、檐口外挑 ≤0.35、脊高 ≤0.35、板厚 0.28~0.32
 */
export const GATE_SIZE = { halfWidth: 2.22, halfDepth: 0.85, height: 4.55 } as const;

export const GATE_PART = {
  pillarHeight: 3.17,
  pillarHalfSpan: 1.69,
  pillarThickness: 0.64,
  /** 檐口高度（= 柱顶 + 门楣）。 */
  eaveY: 3.58,
  /**
   * 屋顶半宽 2.045 → 投影总宽 4.42（产线定稿 4.4~4.6，实测像素占比 27.8% ≤28%）。
   * 除宽度外，坡 22°、檐口外挑 0.20、脊 0.26、板厚 0.28 全部保持定稿值。
   */
  roofHalfWidth: 2.045,
  roofDepth: 1.4,
  roofPitchDeg: 22,
  roofThickness: 0.28,
  ridgeHeight: 0.26,
  /** 门洞暖光 1.9×2.4 @0.70 / 0xffa84a（终点唯一视觉锚点，宁可略亮）。 */
  glowWidth: 1.9,
  glowHeight: 2.4,
  glowColor: 0xffa84a,
  glowOpacity: 0.7,
  /** 屋顶压暗降饱和，暗场里不再像帐篷。 */
  roofColor: 0x4a2318,
  /** 背面封内腔的城墙面。 */
  wallColor: 0x2a3040,
  /** 柱身/门楣（合并进同一 mesh，用顶点色区分）。 */
  stoneColor: 0x77808f,
  woodColor: 0x8f6a3c,
} as const;

/** 敌人视觉高度上界（用于相机取景包围盒）。 */
export const ENEMY_VISUAL_HEIGHT = 4.6;

/** 相机基础参数（spec 4.1）。机位不再写死 offset，而是按包围盒自适配，见 CameraFit。 */
export const CAMERA_FOV = 45;
export const CAMERA_NEAR = 0.1;
export const CAMERA_FAR = 120;

/** 相机自适应取景参数。 */
export const CAMERA_FIT = {
  /**
   * 仰角（斜俯视，45~55 区间，不做上帝视角）。
   * 取区间下限 45°：仰角越高，坡屋顶的"屋面"在屏幕上的投影越大，
   * 45° 是「屋顶投影占比」与「斜俯视观感」的平衡点（实测见 CTG-3D-003 报告）。
   */
  elevationDeg: 45,
  /** 每个方向保留的安全边距（8%）。 */
  margin: 0.08,
  azimuthMinDeg: 0,
  azimuthMaxDeg: 90,
  azimuthStepDeg: 5,
  minDistance: 8,
  maxDistance: 150,
} as const;

/** 雾：随相机距离联动，避免拉远后把战场雾掉。 */
export const FOG = {
  near: 0.5,
  far: 3.0,
} as const;

/** 后处理 Bloom：只服务真正的发光体（灯笼/门洞/剑气/粒子/BOSS）。 */
export const BLOOM = {
  strength: 0.55,
  radius: 0.3,
  threshold: 0.9,
} as const;

/** 移动端像素比钳制。 */
export const MAX_PIXEL_RATIO = 1.5;

/** 升到下一级所需经验。 */
export function xpToNextLevel(level: number): number {
  const { base, step, powScale, pow } = BALANCE.xp;
  return Math.round(base + step * level + powScale * Math.pow(level, pow));
}

/** 波次血量倍率。 */
export function waveHpMultiplier(elapsed: number): number {
  return 1 + (elapsed / 60) * BALANCE.wave.hpPerMinute;
}

/** 波次速度倍率（带上限）。 */
export function waveSpeedMultiplier(elapsed: number): number {
  return 1 + Math.min(BALANCE.wave.speedMaxBonus, (elapsed / 60) * BALANCE.wave.speedPerMinute);
}

/** 当前生成间隔（秒）。 */
export function spawnInterval(elapsed: number): number {
  const w = BALANCE.wave;
  return Math.max(w.minInterval, w.baseInterval - (elapsed / 60) * w.intervalPerMinute);
}

/** 当前每批生成数量。 */
export function spawnBatchCount(elapsed: number): number {
  const w = BALANCE.wave;
  return Math.min(w.batchMax, 1 + Math.floor(elapsed / w.batchEverySeconds));
}

/**
 * 敌人类型权重（普通 / 快速 / 精英）。
 * 精英在 100 秒后开始出现，随时间提高占比上限。
 */
export function enemyTypeWeights(elapsed: number): [number, number, number] {
  const elite = elapsed < 100 ? 0 : Math.min(0.26, (elapsed - 100) / 1500);
  const fast = Math.min(0.42, 0.1 + elapsed / 900);
  const normal = Math.max(0.06, 1 - fast - elite);
  return [normal, fast, elite];
}
