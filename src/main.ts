/**
 * 《守卫陈塘关》入口：装配所有系统并驱动主循环。
 *
 * 每帧硬性顺序（spec 九.3）：
 *   simulation.update(dt)  →  renderer.syncInstances()  →  composer.render()
 *
 * 分层边界：
 *   simulation/** 不 import three；渲染层只读 GameState；UI 只读 GameState。
 */

import * as THREE from 'three';
import {
  BALANCE,
  xpToNextLevel,
} from './config/balance';
import { MAPS, pickMapIndex } from './config/maps';
import { ENEMY_COLORS, ENEMY_TYPES, type EnemyTypeId } from './config/enemies';
import { applySkill, rollCards } from './config/skills';
import { EventBus } from './core/EventBus';
import { GameLoop } from './core/GameLoop';
import {
  createGameState,
  resetGameState,
  type GameOverReason,
  type QualityLevel,
} from './core/GameState';
import { Rng } from './core/Rng';
import { computeBattleBounds } from './rendering/CameraFit';
import { AnimatedEnemyLayer } from './rendering/AnimatedEnemyLayer';
import { EnemyRenderer } from './rendering/EnemyRenderer';
import { loadMonsterAsset } from './rendering/MonsterAssetLoader';
import { PathRenderer } from './rendering/PathRenderer';
import { ProjectileRenderer } from './rendering/ProjectileRenderer';
import { SceneSetup } from './rendering/SceneSetup';
import { TowerRenderer } from './rendering/TowerRenderer';
import { VFXPool } from './rendering/VFXPool';
import { DamageSystem } from './simulation/DamageSystem';
import { EnemySystem } from './simulation/EnemySystem';
import { PathSystem } from './simulation/PathSystem';
import { ProjectileSystem } from './simulation/ProjectileSystem';
import { SkillSystem } from './simulation/SkillSystem';
import { WaveDirector } from './simulation/WaveDirector';
import { GameOverUI } from './ui/GameOverUI';
import { HUD } from './ui/HUD';
import { LevelUpUI } from './ui/LevelUpUI';
import { hide, must, show } from './ui/dom';

declare global {
  interface Window {
    /** 验收用：把守卫时间快进到指定秒数（例如 debugSetTime(19*60+55)）。 */
    debugSetTime?: (seconds: number) => void;
    /** 验收用：切换质量档位。 */
    debugSetQuality?: (quality: QualityLevel) => void;
    /** 调试句柄。 */
    __game?: Record<string, unknown>;
  }
}

/** 自动推断质量档位：桌面高档，移动端中/低档。 */
function detectQuality(): QualityLevel {
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const mobile = coarse || /Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i.test(navigator.userAgent);
  if (!mobile) return 'high';
  const cores = navigator.hardwareConcurrency || 4;
  return cores <= 4 ? 'low' : 'mid';
}

/**
 * 致命错误降级页：不白屏、不 alert，直接在 #app 里渲染一块统一风格的提示。
 * 覆盖三种情况：不支持 WebGL2 / 初始化异常 / 图形上下文丢失。
 */
function showFatalPanel(title: string, lines: string[]): void {
  const app = document.getElementById('app');
  if (!app) return;
  if (app.querySelector('.fatal-overlay')) return; // 只显示一次

  const overlay = document.createElement('div');
  overlay.className = 'fatal-overlay';

  const panel = document.createElement('div');
  panel.className = 'fatal-panel';

  const heading = document.createElement('h2');
  heading.className = 'fatal-title';
  heading.textContent = title;

  const list = document.createElement('ul');
  list.className = 'fatal-list';
  for (const line of lines) {
    const li = document.createElement('li');
    li.textContent = line;
    list.appendChild(li);
  }

  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn btn-restart';
  retry.textContent = '刷新页面重试';
  retry.addEventListener('click', () => location.reload());

  panel.appendChild(heading);
  panel.appendChild(list);
  panel.appendChild(retry);
  overlay.appendChild(panel);
  app.appendChild(overlay);

  // 同时停掉画布，避免残留黑块干扰阅读
  const canvas = document.getElementById('game-canvas');
  if (canvas) canvas.style.display = 'none';
}

/** WebGL2 能力探测：先探再 new WebGLRenderer，避免构造函数直接抛异常。 */
function hasWebGL2(): boolean {
  // 调试开关：?forcefail=webgl2 用于自测降级页（不参与生产逻辑）
  if (/[?&]forcefail=webgl2/.test(location.search)) return false;
  try {
    const probe = document.createElement('canvas');
    const ctx = probe.getContext('webgl2');
    return ctx !== null && ctx !== undefined;
  } catch {
    return false;
  }
}

/**
 * 战场包围盒：路径 waypoints + 城门门楼 + 箭塔。
 * 相机自适应取景的唯一输入，任何一处布局改动都会自动反映到机位上。
 * 具体推导见 rendering/CameraFit.ts。
 */

function boot(): void {
  const canvas = must<HTMLCanvasElement>('game-canvas');
  const pauseOverlay = must<HTMLElement>('pause-overlay');
  const startOverlay = must<HTMLElement>('start-overlay');
  const startBtn = must<HTMLButtonElement>('btn-start');

  // 图形上下文丢失（驱动崩溃 / 显存不足 / 系统休眠）——不能让玩家对着黑屏
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    showFatalPanel('图形上下文丢失，请刷新页面', [
      'GPU 驱动重置或显存不足导致渲染中断，游戏已停止',
      '刷新页面即可重新开始（本作不存档）',
      '若反复出现，请关闭其他占用显卡的标签页或程序',
    ]);
  });

  // ---------------- 逻辑层 ----------------
  const state = createGameState();
  state.quality = detectQuality();
  // 开场先停在主菜单：场景照常渲染（相机/灯光/门楼可见），模拟不推进
  state.phase = 'menu';

  const bus = new EventBus();
  const rng = new Rng((Date.now() ^ 0x5f3759df) >>> 0);

  // ---------------- 随机地图 ----------------
  // ?map=0..4 可强制指定；否则用逻辑层 rng 均匀随机（每次开局换一张）。
  const forcedMapQuery = new URLSearchParams(location.search).get('map');
  const forcedMap =
    forcedMapQuery !== null && Number.isInteger(Number(forcedMapQuery))
      ? Math.max(0, Math.min(MAPS.length - 1, Number(forcedMapQuery)))
      : null;
  let mapIndex = forcedMap ?? pickMapIndex(() => rng.next());

  let path = new PathSystem(MAPS[mapIndex].waypoints);
  let pathLength = path.getTotalLength();
  let aimCenter = path.getBoundingCenter();
  /** 开局/重开共用的初始朝向：指向当前地图路径包围盒中心。 */
  let initialAim = Math.atan2(
    aimCenter.x - MAPS[mapIndex].tower.x,
    aimCenter.z - MAPS[mapIndex].tower.z,
  );

  const enemies = new EnemySystem(path, bus);
  const damage = new DamageSystem(state, enemies, bus, rng);
  const projectiles = new ProjectileSystem(damage, bus);
  const skillSystem = new SkillSystem(rng);
  const waveDirector = new WaveDirector(enemies, bus, rng);

  // ---------------- 渲染层 ----------------
  // 门楼正面朝向来敌方向
  let gateAngle = path.posAt(pathLength).angle + Math.PI;
  const firstGate = MAPS[mapIndex].waypoints[MAPS[mapIndex].waypoints.length - 1];
  let battleBounds = computeBattleBounds(MAPS[mapIndex].waypoints, MAPS[mapIndex].tower, firstGate, gateAngle);

  const sceneSetup = new SceneSetup({
    canvas,
    bounds: battleBounds,
    gateAngle,
    quality: state.quality,
  });
  const pathRenderer = new PathRenderer(sceneSetup.scene, path);
  const towerRenderer = new TowerRenderer(sceneSetup.scene);
  const enemyRenderer = new EnemyRenderer(sceneSetup.scene);
  const projectileRenderer = new ProjectileRenderer(sceneSetup.scene);
  const vfx = new VFXPool(sceneSetup.scene);

  // ---------------- 骨骼动画层 ----------------
  // 预算内的敌人用真 GLB 骨骼动画（Walk/Idle），超出预算/低画质回退烘焙实例层。
  // 折衷：每只 SkinnedMesh 是一个独立 draw call，预算按画质档收紧（低档全走实例化）。
  const SKINNED_CAPS: Record<EnemyTypeId, number> =
    state.quality === 'high'
      ? { normal: 12, fast: 9, elite: 4, boss: 2 }
      : state.quality === 'mid'
        ? { normal: 7, fast: 5, elite: 3, boss: 1 }
        : { normal: 0, fast: 0, elite: 0, boss: 0 };
  const skinnedLayer = new AnimatedEnemyLayer(sceneSetup.scene, SKINNED_CAPS);

  // ---------------- GLB 怪物模型（异步，加载完成前用卡通几何兜底） ----------------
  // 模型来源：vinish.dev 免费怪物包（CC BY 4.0），下载到 public/models/monsters/。
  // 加载管线在 MonsterAssetLoader：烘焙姿态 → 顶点色 → 减面 → 归一化。
  const MONSTER_MODELS: Record<
    EnemyTypeId,
    { url: string; targetHeight: number; targetTriangles: number }
  > = {
    normal: { url: './models/monsters/stone-golem.glb', targetHeight: 2.3, targetTriangles: 12000 },
    fast: { url: './models/monsters/blind-stalker.glb', targetHeight: 1.9, targetTriangles: 10000 },
    elite: { url: './models/monsters/werewolf.glb', targetHeight: 2.6, targetTriangles: 18000 },
    boss: { url: './models/monsters/lava-brute.glb', targetHeight: 4.6, targetTriangles: 30000 },
  };

  async function loadMonsterModels(): Promise<void> {
    const entries = Object.entries(MONSTER_MODELS) as [
      EnemyTypeId,
      { url: string; targetHeight: number; targetTriangles: number },
    ][];
    for (const [type, cfg] of entries) {
      try {
        const asset = await loadMonsterAsset(cfg);
        // 烘焙几何 → 实例层（预算外敌人的兜底外观）
        enemyRenderer.setCharacterGeometry(type, asset.baked);
        // 原始场景 + 动画剪辑 → 骨骼动画层（预算内敌人真走路动画）
        skinnedLayer.registerSource(type, asset.source, asset.clips, cfg.targetHeight);
        bus.emit('monsterModelLoaded', { type });
      } catch (error) {
        // 模型缺失/解析失败不阻塞游戏：继续用卡通小人
        console.warn(`[guard] ${type} 怪物模型加载失败，保留卡通造型`, error);
      }
    }
  }
  void loadMonsterModels();

  /**
   * 加载一张地图：重建路径/路带、搬移箭塔与城门、重算相机取景，
   * 并同步 state.towerX/Z 与初始朝向。可在任意阶段调用（菜单/开局/重开）。
   */
  function loadMap(index: number): void {
    mapIndex = ((index % MAPS.length) + MAPS.length) % MAPS.length;
    const map = MAPS[mapIndex];

    path = new PathSystem(map.waypoints);
    pathLength = path.getTotalLength();
    enemies.setPath(path);
    pathRenderer.rebuild(path);

    // 箭塔 = 敌人进攻的终点（路径最后一个 waypoint）。
    // 门楼退到塔后方 4.5 单位：构图上是"塔守在城门前"，敌人先撞塔再谈进门。
    const gate = (() => {
      const end = path.posAt(pathLength);
      const dx = Math.sin(end.angle);
      const dz = Math.cos(end.angle);
      return { x: end.x + dx * 4.5, z: end.z + dz * 4.5 };
    })();
    gateAngle = path.posAt(pathLength).angle + Math.PI;
    towerRenderer.setPosition(map.tower.x, map.tower.z);

    aimCenter = path.getBoundingCenter();
    initialAim = Math.atan2(aimCenter.x - map.tower.x, aimCenter.z - map.tower.z);
    state.towerX = map.tower.x;
    state.towerZ = map.tower.z;
    state.towerAngle = initialAim;
    towerRenderer.setAngle(state.towerAngle);

    battleBounds = computeBattleBounds(map.waypoints, map.tower, gate, gateAngle);
    sceneSetup.setBattleLayout(battleBounds, gate.x, gate.z, gateAngle);
  }

  /** 下一局用哪张图：有 ?map= 强制就用它，否则随机换一张。 */
  function nextMapIndex(): number {
    return forcedMap ?? pickMapIndex(() => rng.next());
  }

  // ---------------- UI 层 ----------------
  const hud = new HUD();
  const levelUpUI = new LevelUpUI();
  const gameOverUI = new GameOverUI();

  // ---------------- 粒子特效订阅 ----------------
  const particleScale = (): number => BALANCE.quality[state.quality].particleScale;
  const count = (base: number): number => Math.max(1, Math.round(base * particleScale()));

  bus.on('enemyHit', (e) => {
    vfx.burst(e.x, 1.05, e.z, count(e.crit ? 6 : 3), ENEMY_COLORS[e.type], 3.4, 0.26, 0.13);
  });
  bus.on('enemyKilled', (e) => {
    vfx.burst(e.x, 0.9, e.z, count(9), ENEMY_COLORS[e.type], 4.0, 0.5, 0.2);
  });
  bus.on('wallHit', (e) => {
    vfx.burst(e.x, 1.4, e.z, count(14), 0xff4a2e, 4.6, 0.6, 0.26);
  });
  bus.on('bossDamage', (e) => {
    vfx.burst(e.x, 2.2, e.z, count(8), 0xff3a1e, 3.8, 0.45, 0.3);
  });
  bus.on('bossSpawn', (e) => {
    vfx.burst(e.x, 1.6, e.z, count(40), 0xff3a1e, 7.5, 1.0, 0.42);
  });

  // 开火反馈：后坐力（此前 kick() 无人调用，手感发空）
  bus.on('towerFire', () => {
    towerRenderer.kick();
  });

  // ---------------- 结算 ----------------
  function endGame(reason: GameOverReason): void {
    if (state.phase === 'gameover') return;
    state.gameOverReason = reason;
    state.phase = 'gameover';
    levelUpUI.hide();
    hide(pauseOverlay);
    gameOverUI.show(state);
  }
  bus.on('gameOver', (e) => endGame(e.reason));

  // ---------------- 升级流程 ----------------
  function pickCard(id: string): void {
    applySkill(state, id);
    bus.emit('skillPicked', { id });
    state.pendingLevels = Math.max(0, state.pendingLevels - 1);
    levelUpUI.hide();
    if (state.pendingLevels > 0) {
      openLevelUp();
    } else {
      state.phase = 'playing';
      loop.resetAccumulator();
    }
  }

  function rerollCards(): void {
    if (state.rerolls <= 0) return;
    const cards = rollCards(state, 3, rng);
    if (cards.length === 0) return;
    state.rerolls--;
    levelUpUI.show(state, cards, pickCard, rerollCards);
  }

  function openLevelUp(): void {
    if (state.phase === 'gameover') return;
    if (state.pendingLevels <= 0) {
      state.phase = 'playing';
      return;
    }
    const cards = rollCards(state, 3, rng);
    if (cards.length === 0) {
      // 技能池已全部满级：溢出为伤害补偿，不打断战斗
      state.stats.damage *= 1.1;
      state.overflowLevels++;
      state.pendingLevels--;
      openLevelUp();
      return;
    }
    state.phase = 'levelup';
    levelUpUI.show(state, cards, pickCard, rerollCards);
  }

  function checkLevelUp(): void {
    while (state.xp >= state.xpToNext) {
      state.xp -= state.xpToNext;
      state.level++;
      state.xpToNext = xpToNextLevel(state.level);
      state.pendingLevels++;
      // 每次升级自动成长单发伤害（覆盖「单发伤害」成长曲线，技能再叠乘）
      state.stats.damage *= 1 + BALANCE.tower.damagePerLevel;
      bus.emit('levelUp', { level: state.level });
    }
    if (state.pendingLevels > 0 && state.phase === 'playing') openLevelUp();
  }

  // ---------------- 输入：鼠标 / 触摸瞄准 ----------------
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPoint = new THREE.Vector3();
  let touchAiming = false;

  function aimAt(clientX: number, clientY: number): void {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(ndc, sceneSetup.camera);
    const hit = raycaster.ray.intersectPlane(groundPlane, hitPoint);
    if (!hit) return;

    const dx = hit.x - state.towerX;
    const dz = hit.z - state.towerZ;
    if (dx * dx + dz * dz < 0.2) return;
    // 直接赋值，无插值 → 跟手无延迟
    state.towerAngle = Math.atan2(dx, dz);
  }

  /**
   * 瞄准模型：**点哪射哪** —— 只有按下（鼠标点击 / 触摸按下）才改变箭塔朝向，
   * 鼠标移动不持续跟随；触摸按下后拖动可以连续修正方向，松手即锁定。
   * 朝向仍是无插值直接赋值，按下即生效。
   */
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'touch') touchAiming = true;
      aimAt(e.clientX, e.clientY);
    },
    { passive: true },
  );

  // 仅触摸拖动时持续瞄准（鼠标不跟随）
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'touch' || !touchAiming) return;
      aimAt(e.clientX, e.clientY);
    },
    { passive: true },
  );

  window.addEventListener(
    'pointerup',
    () => {
      touchAiming = false;
    },
    { passive: true },
  );

  window.addEventListener(
    'pointercancel',
    () => {
      touchAiming = false;
    },
    { passive: true },
  );

  // ---------------- 暂停 / 倍速 / 键盘 ----------------
  function togglePause(): void {
    if (state.phase === 'playing') {
      state.phase = 'paused';
      show(pauseOverlay);
    } else if (state.phase === 'paused') {
      state.phase = 'playing';
      hide(pauseOverlay);
      loop.resetAccumulator();
    }
  }

  function toggleSpeed(): void {
    state.timeScale = state.timeScale >= 2 ? 1 : 2;
  }

  hud.onTogglePause = togglePause;
  hud.onToggleSpeed = toggleSpeed;

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    switch (e.code) {
      case 'Space':
      case 'KeyP':
        e.preventDefault();
        if (state.phase === 'menu') {
          startRun();
          break;
        }
        if (state.phase === 'playing' || state.phase === 'paused') togglePause();
        break;
      case 'Enter':
        if (state.phase === 'menu') startRun();
        break;
      case 'Digit1':
      case 'Digit2':
      case 'Digit3':
        if (levelUpUI.visible) {
          levelUpUI.pickByIndex(Number(e.code.slice(5)) - 1);
        }
        break;
      case 'KeyR':
        if (levelUpUI.visible) levelUpUI.requestReroll();
        break;
      case 'KeyF':
        toggleSpeed();
        break;
      default:
        break;
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.phase === 'playing') togglePause();
  });

  // ---------------- 开始 / 重开 ----------------
  /**
   * 开始新的一局。开始页的「开始守卫」与战报页的「重燃战鼓」共用同一条路径，
   * 保证重开后的世界状态与首局完全一致（含 initialAim 朝向）。
   */
  function startRun(): void {
    const quality = state.quality;
    resetGameState(state);
    state.quality = quality;
    sceneSetup.applyQuality(quality);

    // 每次开局随机进入一张地图（有 ?map= 时强制指定）
    loadMap(nextMapIndex());

    enemies.clear();
    projectiles.clear();
    skillSystem.reset();
    waveDirector.reset();
    vfx.clear();

    levelUpUI.hide();
    gameOverUI.hide();
    hide(pauseOverlay);
    hide(startOverlay);

    // 关键：resetGameState 把 towerAngle 归 0，必须重算初始朝向，
    // 否则重开后第一秒箭塔背对战场（审计实测偏差 154.9°）。
    state.towerAngle = initialAim;
    towerRenderer.setAngle(state.towerAngle);

    state.phase = 'playing';
    loop.resetAccumulator();
  }
  gameOverUI.onRestart = startRun;
  startBtn.addEventListener('click', startRun);
  bus.on('restart', startRun);

  // ---------------- 主循环 ----------------
  let currentFps = 60;

  /**
   * 玩法时钟：每帧按"缩放后的墙钟 delta"推进一次，与本帧跑了几个物理步无关。
   * phase 非 playing 时 getTimeScale() 已经是 0，scaledDt = 0 → 不会推进。
   */
  function advanceClock(scaledDt: number): void {
    if (state.phase !== 'playing') return;
    state.time += scaledDt;
  }

  /** 固定步长逻辑推进（只跑物理/规则，不再累加 state.time）。 */
  function stepSimulation(dt: number): void {
    if (state.phase !== 'playing') return;

    waveDirector.update(dt, state);
    if (state.phase !== 'playing') return;

    enemies.update(dt, state);
    if (state.phase !== 'playing') return;

    // 箭塔自动射击
    projectiles.updateTowerFire(dt, state);
    projectiles.update(dt, state, enemies);

    // 自动技能（强化印记 / 回旋之刃）
    skillSystem.update(dt, state, enemies, projectiles);

    checkLevelUp();
  }

  /** 渲染阶段：先骨骼动画层认领+推进动画，再同步实例（跳过被认领的），最后 composer.render。 */
  function syncInstances(dt: number): void {
    skinnedLayer.update(dt, enemies);
    enemyRenderer.setSkipIds(skinnedLayer.claimedIds);
    towerRenderer.setAngle(state.towerAngle);
    towerRenderer.update(dt);
    enemyRenderer.sync(enemies);
    projectileRenderer.sync(projectiles);
    vfx.update(dt);
  }

  const loop = new GameLoop({
    fixedDt: BALANCE.fixedDt,
    maxSubSteps: BALANCE.maxSubSteps,
    update: stepSimulation,
    render: (scaledDt) => {
      // 玩法时钟先推进（每帧一次，与物理步数解耦），再同步实例与渲染
      advanceClock(scaledDt);
      syncInstances(scaledDt);
      sceneSetup.render();
      hud.update(state, scaledDt, currentFps, sceneSetup.getDrawCalls());
    },
    getTimeScale: () => (state.phase === 'playing' ? state.timeScale : 0),
    onPerf: (fps) => {
      currentFps = fps;
    },
  });

  // ---------------- 尺寸 ----------------
  function resize(): void {
    sceneSetup.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  resize();

  // ---------------- 调试 / 验收钩子 ----------------
  window.debugSetTime = (seconds: number): void => {
    state.time = Math.max(0, seconds);
    waveDirector.reset();
  };

  window.debugSetQuality = (quality: QualityLevel): void => {
    state.quality = quality;
    sceneSetup.applyQuality(quality);
  };

  /**
   * 调试层：在路径起点一次生成 count 只普通兵。
   *
   * 刻意沿路径做**等距错开**（间距 = min(0.9, 路径长/count)），而不是全部堆在
   * 同一个点上 —— 否则 120 只叠成一个色块，"敌人是否数得清"的截图复核就失去意义。
   * 全部落在路径前段，血量/速度仍用基础值（可被塔正常射杀）。
   */
  function debugSpawnWave(count: number): number {
    const n = Math.max(0, Math.min(Math.floor(count), BALANCE.caps.enemies));
    const def = ENEMY_TYPES.normal;
    const spacing = n > 0 ? Math.min(0.9, pathLength / n) : 0;
    let spawned = 0;
    for (let i = 0; i < n; i++) {
      const e = enemies.spawn(def, 1, 1);
      if (!e) break;
      e.dist = i * spacing;
      spawned++;
    }
    return spawned;
  }

  /**
   * 调试层：压满画面 —— 120 敌人（普通/快速/精英轮转）+ 200 投射物。
   *
   * - 敌人血量拉高 1e6 倍，不会被塔秒掉，方便截图数数
   * - 敌人沿路径 90% 长度均匀铺开
   * - 投射物速度 0、伤害 0，沿当前朝向前后铺成一列，只用于 draw call / 视觉压测
   * - 会先清空现有敌人与投射物，保证数量可复现
   */
  function debugFillScreen(): { enemies: number; projectiles: number; calls: number } {
    enemies.clear();
    projectiles.clear();

    const total = pathLength * 0.9;
    const ids: EnemyTypeId[] = ['normal', 'fast', 'elite'];
    const enemyTarget = BALANCE.caps.enemies;
    for (let i = 0; i < enemyTarget; i++) {
      const e = enemies.spawn(ENEMY_TYPES[ids[i % ids.length]], 1e6, 1);
      if (!e) break;
      e.dist = enemyTarget > 1 ? (total * i) / (enemyTarget - 1) : 0;
    }

    const projTarget = BALANCE.caps.projectiles;
    const aim = state.towerAngle;
    for (let i = 0; i < projTarget; i++) {
      const d = 2.5 + (i / Math.max(1, projTarget - 1)) * 38;
      projectiles.spawn(
        i % 5 === 0 ? 'seal' : 'arrow',
        state.towerX + Math.sin(aim) * d,
        state.towerZ + Math.cos(aim) * d,
        aim,
        0, // 速度 0：停在原地
        0, // 伤害 0：不影响任何敌人的血
        // 穿透给到极大：速度 0 + 伤害 0 + 不会因命中而消失 → 数量在压测期间稳定为 200
        999,
        state.stats.projectileRadius,
        state.stats.projectileRange,
      );
    }

    return {
      enemies: enemies.activeCount,
      projectiles: projectiles.activeCount,
      calls: sceneSetup.getDrawCalls(),
    };
  }

  window.__game = {
    state,
    path,
    bounds: battleBounds,
    enemies,
    projectiles,
    damage,
    waveDirector,
    skillSystem,
    sceneSetup,
    loop,
    towerRenderer,
    enemyRenderer,
    projectileRenderer,
    vfx,
    debugSpawnWave,
    debugFillScreen,
    startRun,
    loadMap,
    getMap: () => ({ index: mapIndex, name: MAPS[mapIndex].name }),
    maps: MAPS,
  };

  // 初始地图：菜单背景就能看到本局地形；?map= 可强制，否则随机
  loadMap(mapIndex);

  // ---------------- URL 调试参数（只在 query 出现时生效） ----------------
  function applyUrlDebugParams(): void {
    const query = new URLSearchParams(location.search);

    const q = query.get('quality');
    if (q === 'low' || q === 'mid' || q === 'high') {
      state.quality = q;
      sceneSetup.applyQuality(q);
    }

    const t = query.get('time');
    if (t !== null && t.trim() !== '' && Number.isFinite(Number(t))) {
      window.debugSetTime?.(Number(t));
    }

    if (query.get('stress') === '1') {
      debugFillScreen();
    }
  }

  applyUrlDebugParams();
  loop.start();
}

// ---------------- 入口：先探能力，再 boot，任何异常都落到可读的中文提示页 ----------------
if (!hasWebGL2()) {
  showFatalPanel('当前浏览器不支持 WebGL 2', [
    '请把浏览器更新到最新版本（Chrome / Edge / Safari 17 及以上）',
    '在浏览器设置中开启「硬件加速」，然后重启浏览器',
    '或改用最新版 Chrome / Edge 打开本页面',
  ]);
} else {
  try {
    boot();
  } catch (error) {
    console.error('[guard] 初始化失败', error);
    showFatalPanel('初始化失败', [
      '3D 场景初始化出错，请刷新页面重试',
      '请确认浏览器已开启硬件加速，并更新到最新版本',
      '若问题持续，请把浏览器版本与显卡型号反馈给开发者',
    ]);
  }
}
