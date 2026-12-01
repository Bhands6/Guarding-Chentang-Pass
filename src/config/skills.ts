/**
 * 技能表：数据驱动，纯逻辑（只改 GameState）。
 *
 * 10 个技能（spec 5.3 最小技能集）：
 *   分裂箭 / 穿透 / 攻速 / 暴击 / 强化印记 / 印记数量强化 /
 *   回旋之刃 / 回旋数量强化 / 冰冻 / 对 BOSS 增伤
 *
 * 依赖门槛：印记数量强化需要「强化印记」已习得；回旋数量强化需要「回旋之刃」已习得。
 * 依赖未满足时不会进入随机池（见 availableSkills）。
 *
 * 注：spec 5.3 的签名是 apply(state)，这里扩展为 apply(state, level)，
 *     因为多数技能的增益随等级变化，需要知道新等级。
 */

import type { GameState } from '../core/GameState';

export type SkillRarity = 'common' | 'rare' | 'epic' | 'legend';
export type SkillCategory = 'basicAttack' | 'autoSkill' | 'attribute';

export interface SkillDef {
  id: string;
  name: string;
  /** 卡牌描述，用 {v} 占位无意义，直接写死数值文案。 */
  desc: string;
  rarity: SkillRarity;
  category: SkillCategory;
  maxLevel: number;
  /** 前置技能 id（该技能等级必须 > 0 才能进入随机池）。 */
  requires?: string;
  apply(state: GameState, level: number): void;
}

export const SKILLS: SkillDef[] = [
  {
    id: 'split_arrow',
    name: '分裂箭',
    desc: '每次齐射的箭矢 +1，以扇形散开。',
    rarity: 'common',
    category: 'basicAttack',
    maxLevel: 4,
    apply(state) {
      state.stats.projectileCount += 1;
    },
  },
  {
    id: 'pierce',
    name: '穿透',
    desc: '箭矢可额外穿透 1 名敌人。',
    rarity: 'common',
    category: 'basicAttack',
    maxLevel: 4,
    apply(state) {
      state.stats.pierce += 1;
    },
  },
  {
    id: 'attack_speed',
    name: '疾风连射',
    desc: '发射间隔缩短 16%。',
    rarity: 'rare',
    category: 'basicAttack',
    maxLevel: 5,
    apply(state) {
      state.stats.cooldown *= 0.84;
    },
  },
  {
    id: 'crit',
    name: '破军之势',
    desc: '暴击率 +7%，暴击伤害 +15%。',
    rarity: 'rare',
    category: 'attribute',
    maxLevel: 6,
    apply(state) {
      state.stats.critChance = Math.min(0.85, state.stats.critChance + 0.07);
      state.stats.critMultiplier += 0.15;
    },
  },
  {
    id: 'seal',
    name: '强化印记',
    desc: '周期性向随机敌人发射元素剑气，可穿透。等级越高越频繁、越痛。',
    rarity: 'epic',
    category: 'autoSkill',
    maxLevel: 4,
    apply(state, level) {
      // 首级点亮自动技能计时；后续等级由 SkillSystem 按等级换算频率与伤害
      if (level === 1) state.skillLevels.seal = 1;
    },
  },
  {
    id: 'seal_count',
    name: '印记数量强化',
    desc: '每次印记额外锁定 1 名敌人（需已习得强化印记）。',
    rarity: 'epic',
    category: 'autoSkill',
    maxLevel: 3,
    requires: 'seal',
    apply(state, level) {
      if (level === 1) state.skillLevels.seal_count = 1;
    },
  },
  {
    id: 'blade',
    name: '回旋之刃',
    desc: '向当前朝向掷出回旋刃，穿刺往返。等级越高越频繁、越痛。',
    rarity: 'epic',
    category: 'autoSkill',
    maxLevel: 4,
    apply(state, level) {
      if (level === 1) state.skillLevels.blade = 1;
    },
  },
  {
    id: 'blade_count',
    name: '回旋数量强化',
    desc: '每次额外掷出 1 柄回旋刃（需已习得回旋之刃）。',
    rarity: 'legend',
    category: 'autoSkill',
    maxLevel: 2,
    requires: 'blade',
    apply(state, level) {
      if (level === 1) state.skillLevels.blade_count = 1;
    },
  },
  {
    id: 'freeze',
    name: '寒潭冰咒',
    desc: '命中时有概率将敌人冻住 0.5 秒（几率 +12%，时长 +0.35 秒）。',
    rarity: 'rare',
    category: 'attribute',
    maxLevel: 5,
    apply(state) {
      state.stats.freezeChance = Math.min(0.6, state.stats.freezeChance + 0.12);
      state.stats.freezeDuration += 0.35;
    },
  },
  {
    id: 'boss_slay',
    name: '屠龙之意',
    desc: '对 BOSS 的伤害倍率 +30%。',
    rarity: 'legend',
    category: 'attribute',
    maxLevel: 5,
    apply(state) {
      state.stats.bossDamageMultiplier += 0.3;
    },
  },
];

export const SKILL_BY_ID: Record<string, SkillDef> = Object.fromEntries(
  SKILLS.map((s) => [s.id, s]),
) as Record<string, SkillDef>;

export const RARITY_WEIGHT: Record<SkillRarity, number> = {
  common: 1,
  rare: 0.62,
  epic: 0.34,
  legend: 0.16,
};

export const RARITY_LABEL: Record<SkillRarity, string> = {
  common: '凡 品',
  rare: '珍 品',
  epic: '秘 品',
  legend: '绝 品',
};

export const CATEGORY_LABEL: Record<SkillCategory, string> = {
  basicAttack: '普攻强化',
  autoSkill: '自动技能',
  attribute: '属性功能',
};

export function skillLevel(state: GameState, id: string): number {
  return state.skillLevels[id] ?? 0;
}

/**
 * 当前可进入随机池的技能：
 * - 未满级
 * - 前置依赖已习得（门槛过滤，spec 五.1 易翻车点）
 */
export function availableSkills(state: GameState): SkillDef[] {
  return SKILLS.filter((def) => {
    if (skillLevel(state, def.id) >= def.maxLevel) return false;
    if (def.requires && skillLevel(state, def.requires) <= 0) return false;
    return true;
  });
}

/** 按稀有度权重抽 count 张不重复的卡。 */
export function rollCards(
  state: GameState,
  count: number,
  rng: { next(): number },
): SkillDef[] {
  const pool = availableSkills(state).slice();
  const out: SkillDef[] = [];
  while (out.length < count && pool.length > 0) {
    let total = 0;
    for (const def of pool) total += RARITY_WEIGHT[def.rarity];
    let r = rng.next() * total;
    let picked = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      r -= RARITY_WEIGHT[pool[i].rarity];
      if (r <= 0) {
        picked = i;
        break;
      }
    }
    out.push(pool.splice(picked, 1)[0]);
  }
  return out;
}

/** 应用技能，返回应用后的等级（0 表示失败）。 */
export function applySkill(state: GameState, id: string): number {
  const def = SKILL_BY_ID[id];
  if (!def) return 0;
  const current = skillLevel(state, id);
  if (current >= def.maxLevel) return current;
  const next = current + 1;
  state.skillLevels[id] = next;
  def.apply(state, next);
  return next;
}

/** HUD 用：已习技能摘要。 */
export function skillSummary(state: GameState): string {
  const parts: string[] = [];
  for (const def of SKILLS) {
    const lv = skillLevel(state, def.id);
    if (lv > 0) parts.push(`${def.name}${lv}`);
  }
  return parts.length > 0 ? parts.join(' · ') : '—';
}
