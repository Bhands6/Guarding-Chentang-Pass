/**
 * 主循环：固定步长模拟 + 渲染分离。
 *
 * 三条时间语义（CTG-3D-004 P1，别改坏）：
 *  1) **玩法时钟（state.time）与本循环的物理步进解耦**：玩法时钟由 main 在每帧的
 *     frame 回调里按"缩放后的墙钟 delta"累加一次，**即使本帧 0 个物理步也照加**。
 *     所以 20:00 出 BOSS / 25:00 结算 / 守卫时长成绩都严格等于真实流逝时间，
 *     不会被步数上限拖慢。
 *  2) **物理步进**用累加器做固定步长（默认 1/60），最多 maxSubSteps 步。
 *  3) 追不上时**不清零**累加器，只把超额部分截断到 MAX_BACKLOG（0.05s）：
 *     既防螺旋死亡，也不丢掉全部进度。
 */

export interface GameLoopOptions {
  fixedDt: number;
  maxSubSteps: number;
  update: (dt: number) => void;
  /** @param scaledDt 已乘倍速、且已按阶段归零的墙钟 delta，用于渲染动画与玩法时钟。 */
  render: (scaledDt: number) => void;
  getTimeScale: () => number;
  onPerf?: (fps: number) => void;
}

const FPS_SAMPLE_WINDOW = 0.5;
/** 允许留到下一帧的积压上限（秒）。 */
const MAX_BACKLOG = 0.05;

export class GameLoop {
  private readonly opts: GameLoopOptions;
  /** 可运行时调整（验收用：打到 1 步验证玩法时钟不受步数上限影响）。 */
  private maxSubSteps: number;
  private rafId = 0;
  private lastTime = 0;
  private accumulator = 0;
  private running = false;

  private fpsTimer = 0;
  private fpsFrames = 0;

  constructor(opts: GameLoopOptions) {
    this.opts = opts;
    this.maxSubSteps = opts.maxSubSteps;
  }

  /** 运行时改步数上限（调试/验收用，不参与生产逻辑）。 */
  setMaxSubSteps(n: number): void {
    this.maxSubSteps = Math.max(1, Math.floor(n));
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  /** 丢弃累积时间（例如从暂停恢复时避免补算）。 */
  resetAccumulator(): void {
    this.accumulator = 0;
    this.lastTime = performance.now();
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);

    let rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (!Number.isFinite(rawDt) || rawDt < 0) rawDt = 0;
    // 切后台回来的巨大间隔直接截断，避免一次性补算几十秒
    if (rawDt > 0.25) rawDt = 0.25;

    const scaledDt = rawDt * this.opts.getTimeScale();

    const fixedDt = this.opts.fixedDt;
    const maxSubSteps = this.maxSubSteps;
    this.accumulator += scaledDt;

    let steps = 0;
    while (this.accumulator >= fixedDt && steps < maxSubSteps) {
      this.opts.update(fixedDt);
      this.accumulator -= fixedDt;
      steps++;
    }
    // 追不上：不清零，只把超额积压截断到 MAX_BACKLOG，保留剩余进度
    if (this.accumulator > MAX_BACKLOG) this.accumulator = MAX_BACKLOG;

    // 玩法时钟与渲染动画都走 scaledDt（本帧哪怕 0 步，时钟照样推进）
    this.opts.render(scaledDt);

    // FPS 采样
    this.fpsTimer += rawDt;
    this.fpsFrames++;
    if (this.fpsTimer >= FPS_SAMPLE_WINDOW) {
      const fps = this.fpsFrames / this.fpsTimer;
      this.fpsTimer = 0;
      this.fpsFrames = 0;
      this.opts.onPerf?.(fps);
    }
  };
}
