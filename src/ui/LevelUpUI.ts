/**
 * 升级三选一：升级时暂停模拟（state.phase = 'levelup'），展示 3 张符箓卡。
 * 重燃币：消耗 1 枚重掷，次数用完按钮禁用。
 *
 * 卡面结构（对齐国风版式）：
 *   .tag   分类 · 稀有度 · 等级
 *   .name  技能名
 *   .desc  效果描述
 *   .pick  接 受 · [快捷键]
 */

import {
  CATEGORY_LABEL,
  RARITY_LABEL,
  skillLevel,
  type SkillDef,
} from '../config/skills';
import type { GameState } from '../core/GameState';
import { hide, must, setText, show } from './dom';

export class LevelUpUI {
  private readonly root = must<HTMLElement>('levelup');
  private readonly cardsEl = must<HTMLElement>('cards');
  private readonly rerollBtn = must<HTMLButtonElement>('btn-reroll');
  private readonly rerollCountEl = must<HTMLElement>('levelup-reroll-count');

  private cards: SkillDef[] = [];
  private onPick: (id: string) => void = () => {};
  private onReroll: () => void = () => {};

  constructor() {
    this.rerollBtn.addEventListener('click', () => this.onReroll());
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  show(
    state: GameState,
    cards: SkillDef[],
    onPick: (id: string) => void,
    onReroll: () => void,
  ): void {
    this.cards = cards;
    this.onPick = onPick;
    this.onReroll = onReroll;

    this.cardsEl.replaceChildren();
    cards.forEach((def, i) => {
      const cur = skillLevel(state, def.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `card rarity-${def.rarity}`;
      const levelText = cur === 0 ? '新' : `Lv.${cur}→${cur + 1}`;
      btn.innerHTML =
        `<span class="tag">${CATEGORY_LABEL[def.category]} · ${RARITY_LABEL[def.rarity]} · ${levelText}</span>` +
        `<span class="name">${def.name}</span>` +
        `<span class="desc">${def.desc}</span>` +
        `<span class="pick">接 受 · [${i + 1}]</span>`;
      btn.addEventListener('click', () => this.onPick(def.id));
      this.cardsEl.appendChild(btn);
    });

    this.refreshReroll(state);
    show(this.root);
  }

  /** 刷新重燃币显示与按钮可用性（重掷后调用）。 */
  refreshReroll(state: GameState): void {
    setText(this.rerollCountEl, state.rerolls.toString());
    const disabled = state.rerolls <= 0;
    this.rerollBtn.disabled = disabled;
    this.rerollBtn.title = disabled ? '重燃币已耗尽' : '消耗 1 枚重燃币重新随机三张卡';
  }

  /** 键盘 1/2/3 选择。 */
  pickByIndex(index: number): void {
    const def = this.cards[index];
    if (def) this.onPick(def.id);
  }

  requestReroll(): void {
    if (this.rerollBtn.disabled) return;
    this.onReroll();
  }

  hide(): void {
    hide(this.root);
    this.cards = [];
  }
}
