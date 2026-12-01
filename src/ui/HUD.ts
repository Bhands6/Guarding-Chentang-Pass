/**
 * HUD：顶部长条（时辰 / 修为+经验条 / 历练 / 斩妖 / 敖闰创伤 / 暂停·倍速）
 *      底部长条（城防血条 / 重燃币 / 已习 / 性能计数 / 操作提示）。
 *
 * 只在数值变化时写 DOM，避免每帧触发重排。
 */

import { skillSummary } from '../config/skills';
import type { GameState } from '../core/GameState';
import { formatNumber, formatTime, must, setText } from './dom';

export class HUD {
  private readonly timeEl = must<HTMLElement>('hud-time');
  private readonly levelEl = must<HTMLElement>('hud-level');
  private readonly xpFill = must<HTMLElement>('hud-xp-fill');
  private readonly xpText = must<HTMLElement>('hud-xp');
  private readonly killsEl = must<HTMLElement>('hud-kills');
  private readonly bossChip = must<HTMLElement>('hud-boss-chip');
  private readonly bossEl = must<HTMLElement>('hud-boss');
  private readonly wallFill = must<HTMLElement>('hud-wall-fill');
  private readonly wallText = must<HTMLElement>('hud-wall-text');
  private readonly rerollEl = must<HTMLElement>('hud-reroll');
  private readonly skillsEl = must<HTMLElement>('hud-skills');
  private readonly perfEl = must<HTMLElement>('hud-perf');
  private readonly bossBanner = must<HTMLElement>('hud-boss-banner');
  private readonly tipEl = must<HTMLElement>('hud-tip');
  private readonly pauseBtn = must<HTMLButtonElement>('btn-pause');
  private readonly speedBtn = must<HTMLButtonElement>('btn-speed');

  private tipTimer = 0;
  private tipHidden = false;

  /** 按钮点击回调（由 main 注入）。 */
  onTogglePause: () => void = () => {};
  onToggleSpeed: () => void = () => {};

  constructor() {
    this.pauseBtn.addEventListener('click', () => this.onTogglePause());
    this.speedBtn.addEventListener('click', () => this.onToggleSpeed());
  }

  update(state: GameState, dt: number, fps: number, drawCalls: number): void {
    setText(this.timeEl, formatTime(state.time));
    setText(this.levelEl, state.level.toString());
    setText(this.killsEl, state.kills.toString());
    setText(this.rerollEl, state.rerolls.toString());
    setText(this.skillsEl, skillSummary(state));

    const xpPct = Math.max(0, Math.min(100, (state.xp / Math.max(1, state.xpToNext)) * 100));
    this.xpFill.style.width = `${xpPct.toFixed(1)}%`;
    setText(this.xpText, `${Math.floor(state.xp)}/${state.xpToNext}`);

    const wallPct = Math.max(
      0,
      Math.min(100, (state.wallDurability / Math.max(1, state.wallMaxDurability)) * 100),
    );
    this.wallFill.style.width = `${wallPct.toFixed(1)}%`;
    setText(this.wallText, `${Math.ceil(state.wallDurability)}`);

    this.bossChip.classList.toggle('hidden', !state.bossSpawned);
    if (state.bossSpawned) {
      setText(this.bossEl, formatNumber(state.bossDamageAccumulator));
    }

    this.bossBanner.classList.toggle('hidden', !state.bossAlive);

    setText(this.perfEl, `${fps.toFixed(0)} fps · ${drawCalls} calls`);
    this.pauseBtn.textContent = state.phase === 'paused' ? '继续' : '暂停';
    this.speedBtn.textContent = state.timeScale >= 2 ? '2×' : '1×';
    this.speedBtn.classList.toggle('active', state.timeScale >= 2);

    // 开局提示 6 秒后淡出
    if (!this.tipHidden && state.phase === 'playing') {
      this.tipTimer += dt;
      if (this.tipTimer > 6 || state.time > 6) {
        this.tipEl.classList.add('fade');
        this.tipHidden = true;
      }
    }
  }
}
