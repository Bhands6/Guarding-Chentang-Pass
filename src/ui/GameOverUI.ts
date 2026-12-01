/**
 * 战报结算：守卫时长 + 斩妖数 + 最终修为 + 对敖闰的累计创伤。
 *
 * 语义（对齐国风版式）：
 *   - 撑满 25 分钟（reason=time）→ 大捷 ·「守卫成功」
 *   - 城墙耐久耗尽 / 敖闰抵门    → 战报 ·「陈塘关失守」
 */

import { BALANCE } from '../config/balance';
import { skillSummary } from '../config/skills';
import type { GameState } from '../core/GameState';
import { formatNumber, formatTime, hide, must, setText, show } from './dom';

interface StatItem {
  k: string;
  v: string;
  hot?: boolean;
}

export class GameOverUI {
  private readonly root = must<HTMLElement>('gameover');
  private readonly eyebrowEl = must<HTMLElement>('gameover-eyebrow');
  private readonly titleEl = must<HTMLElement>('gameover-title');
  private readonly statsEl = must<HTMLElement>('gameover-stats');
  private readonly noteEl = must<HTMLElement>('gameover-note');
  private readonly restartBtn = must<HTMLButtonElement>('btn-restart');

  onRestart: () => void = () => {};

  constructor() {
    this.restartBtn.addEventListener('click', () => this.onRestart());
  }

  show(state: GameState): void {
    const reason = state.gameOverReason;
    if (reason === 'time') {
      setText(this.eyebrowEl, '大 捷 · 战 报');
      setText(this.titleEl, '守卫成功');
      setText(
        this.noteEl,
        `撑满二十五分钟，关隘无恙，班师回营。已习符箓：${skillSummary(state)}`,
      );
    } else if (reason === 'boss') {
      setText(this.eyebrowEl, '战 报');
      setText(this.titleEl, '陈塘关失守');
      setText(
        this.noteEl,
        `龙君敖闰于 ${formatTime(BALANCE.timeline.bossAt)} 降临，破门而入，守卫失利，来日再战。已习符箓：${skillSummary(state)}`,
      );
    } else {
      setText(this.eyebrowEl, '战 报');
      setText(this.titleEl, '陈塘关失守');
      setText(
        this.noteEl,
        `城墙耐久耗尽，妖潮破关而入，守卫失利，来日再战。已习符箓：${skillSummary(state)}`,
      );
    }

    const items: StatItem[] = [
      { k: '守卫时长', v: formatTime(state.time) },
      { k: '斩妖数', v: formatNumber(state.kills) },
      { k: '最终修为', v: `第 ${state.level} 重` },
    ];
    if (state.bossDamageAccumulator > 0) {
      items.push({
        k: '重创敖闰',
        v: formatNumber(state.bossDamageAccumulator),
        hot: true,
      });
    }

    this.statsEl.replaceChildren();
    for (const item of items) {
      const div = document.createElement('div');
      div.className = item.hot ? 'item hot' : 'item';
      const k = document.createElement('i');
      k.textContent = item.k;
      const v = document.createElement('b');
      v.textContent = item.v;
      div.appendChild(k);
      div.appendChild(v);
      this.statsEl.appendChild(div);
    }

    show(this.root);
  }

  hide(): void {
    hide(this.root);
  }
}
