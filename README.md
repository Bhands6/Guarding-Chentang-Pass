# 守卫陈塘关

**一句话**：你操纵陈塘关城门前的一座箭塔，用鼠标/手指实时改朝向、自动放箭，靠"击杀→升级→三选一"堆出一条输出流派，在无尽关里守满 25 分钟、并尽可能多地在 20 分钟后打伤龙君敖闰。

单局无尽关（一局到底，无关卡选择），浏览器直接运行，桌面与移动端同一份构建。

---

## 一、玩法循环

| 环节 | 规则 |
|---|---|
| 瞄准 | **点哪射哪**：鼠标点击 / 触摸按下处即箭塔新朝向（不跟随鼠标）；触摸按下后可拖动微调，松手锁定。朝向直接赋值，按下即生效 |
| 射击 | 箭塔按固定间隔朝当前朝向自动发射，无需点击 |
| 敌人 | 沿固定折线路径从关外山道走向城门；抵门按类型扣城墙耐久 |
| 成长 | 击杀得修为（经验），升级后三选一技能卡；每级另有 +7% 单发伤害自动成长 |
| 构筑 | 10 个技能、四档稀有度权重抽取，依赖型技能有前置门槛 |
| 重燃 | 三选一时可花重燃币（初始 3 枚）重掷一轮卡池 |
| BOSS | 守卫 **20:00** 敖闰登场，同时**停止刷新普通怪**；BOSS **不掉血**，只累计你打出的伤害 |
| 结算 | 守卫 **25:00** 强制结算，展示守卫时长 + 对敖闰的累计伤害 |
| 失败 | 城墙耐久归零（城破）；BOSS 抵门（安全网分支） |

倍速 1× / 2×：全部事件同步加速（模拟与动画共用同一个缩放后的 dt）。

---

## 二、技术栈

| 项 | 版本 / 选型 |
|---|---|
| 构建 | Vite `8.4.0`（`base: './'`，产物可放任意子目录或 `file://` 打开） |
| 语言 | TypeScript `7.0.2`（`strict` + `noUnusedLocals` + `noUnusedParameters`） |
| 3D | three `0.187.0`（`WebGLRenderer` + `EffectComposer` + `UnrealBloomPass`） |
| 类型 | `@types/three` `0.187.0` |
| UI | 原生 HTML/CSS 覆盖层（无框架） |
| 碰撞 | 自写圆-圆距离检测，无物理引擎 |
| 寻路 | 固定 Waypoint 折线 + 弧长参数化（**不用 A\***） |

Node 要求：**>= 20.19.0**（Vite 8 的 engines 约束为 `^20.19.0 || >=22.12.0`）。当前开发环境实测 Node `22.22.2` / npm `10.9.7`。

---

## 三、目录结构与职责边界

```
src/
├── main.ts                  # 装配所有系统、输入、调试钩子、主循环接线（唯一入口）
├── core/                    # 与渲染无关的骨架
│   ├── GameLoop.ts          #   固定步长累加器 + 渲染分离 + FPS 采样
│   ├── GameState.ts         #   全局状态纯数据容器（含 reset）
│   ├── EventBus.ts          #   轻量事件总线
│   └── Rng.ts               #   可复现伪随机
├── simulation/              # 纯逻辑：**禁止 import three**
│   ├── PathSystem.ts        #   折线弧长参数化、posAt / 包围盒
│   ├── EnemySystem.ts       #   120 容量对象池、移动、抵门扣耐久
│   ├── ProjectileSystem.ts  #   箭矢/剑气/回旋刃的发射、飞行、穿透
│   ├── DamageSystem.ts      #   暴击、护甲、冰冻、**BOSS 独立分支**
│   ├── SkillSystem.ts       #   自动技能（印记 / 回旋刃）计时与发射
│   └── WaveDirector.ts      #   刷怪曲线、20:00 BOSS、25:00 强制结算
├── rendering/               # 只画，只读 GameState
│   ├── SceneSetup.ts        #   渲染器/相机/灯光/地面/门楼/后处理/质量档
│   ├── CameraFit.ts         #   按战场包围盒扫描机位（azimuth 0~90°）
│   ├── PathRenderer.ts      #   路径带、中心线、末端石板（静态几何）
│   ├── TowerRenderer.ts     #   箭塔、炮口箭头、射程虚线、后坐力
│   ├── EnemyRenderer.ts     #   3 类敌人 + BOSS + 脚底光环 InstancedMesh
│   ├── ProjectileRenderer.ts#   箭矢 / 印记 / 回旋刃 各 1 个 InstancedMesh
│   └── VFXPool.ts           #   500 容量粒子池
├── ui/                      # 只读 GameState，写 DOM
│   ├── HUD.ts               #   顶栏 / 双条 / 底栏 / fps·calls
│   ├── LevelUpUI.ts         #   三选一卡牌 + 重燃
│   ├── GameOverUI.ts        #   三种结局的结算面板
│   └── dom.ts               #   must / show / hide / setText / format
├── config/                  # 纯数据，可调数值集中地
│   ├── balance.ts           #   时间轴、容量、经验曲线、波次曲线、相机/雾/Bloom
│   ├── enemies.ts           #   4 类敌人（含 BOSS）数值与视觉参数
│   └── skills.ts            #   10 个技能、稀有度权重、门槛过滤、抽卡
└── style.css
```

**三条工程边界（可在评审时用一条 grep 复核）**

1. `src/simulation/**`、`src/config/**`、`src/core/**` **不出现 `import ... from 'three'`**（已有校验：`grep -rn "from 'three'" src/simulation src/config src/core` 无匹配）。
2. 渲染层只读 `GameState`，不反向写业务状态；输入层只写 `towerAngle` / `timeScale` / `quality`。
3. 每帧硬顺序：`simulation.update(dt)` → `renderer.syncInstances()` → `composer.render()`。所有 `instanceMatrix` 写入都发生在 sync 阶段。

---

## 四、本地运行

```bash
npm install        # 安装依赖（Node >= 20.19）
npm run dev        # 开发服务器：http://127.0.0.1:5173
npm run typecheck  # tsc --noEmit，静态类型门禁
npm run test       # 规则层用例（node:test，tests/rules.test.ts，4 例）
npm run build      # tsc --noEmit && vite build → 输出 dist/
npm run preview    # 预览构建产物（vite preview）
```

说明：

- `npm test` 覆盖 4 例规则用例：路径弧长/夹取/切线与零分配写回、BOSS 只累计伤害不改 hp 不触发击杀、技能依赖门槛与满级出池、BOSS 只出一次 + 停刷小怪 + 到点强制结算；渲染/交互仍靠下面的调试钩子 + HUD 性能读数人工验收。
- `npm run build` 内含 `tsc --noEmit`，类型不过则构建直接失败（不会产出半成品 dist）。
- 根目录 `vis4.html` 是开发期的视觉调试页，**不参与构建**（Vite 默认只以 `index.html` 为入口），不会出现在 `dist/`。

---

## 五、操作说明

| 操作 | 键位 / 手势 |
|---|---|
| 瞄准 | 鼠标点击战场某处即转向该处；触摸屏为「按下瞄准，拖动微调」 |
| 暂停 / 继续 | `空格` 或 `P`，或 HUD 右上「暂停」按钮 |
| 切换 1× / 2× | `F`，或 HUD 右上倍速按钮 |
| 升级选卡 | `1` / `2` / `3`，或直接点卡片 |
| 重燃重掷 | `R`，或面板上的「重燃重掷」按钮 |
| 再守一局 | 结算面板「再守一局」按钮 |

补充：页面切到后台（`visibilitychange`）会自动暂停，回来需手动继续；暂停/继续会丢弃累积时间，不会补算。

---

## 六、调试钩子（已核对 `src/main.ts` 实际暴露）

| 钩子 | 签名 | 实际行为 |
|---|---|---|
| `window.debugSetTime(seconds)` | `(s: number) => void` | 把守卫时间设到指定秒数（`Math.max(0, s)`），并**重置刷怪计时器**。例：`debugSetTime(19*60+55)` 后约 5 秒内 BOSS 登场 |
| `window.debugSetQuality(q)` | `(q: 'high' \| 'mid' \| 'low') => void` | 切换质量档位并立即应用到 `SceneSetup`（`low` 关闭 Bloom） |
| `window.__game` | `Record<string, unknown>` | 调试句柄对象，字段见下表 |

`window.__game` 上的字段（`main.ts` 中逐项列出，无遗漏）：

| 字段 | 指向 | 用途 |
|---|---|---|
| `state` | `GameState` | 全部运行状态（时间/等级/城墙/BOSS 累计伤害/`skillLevels`…） |
| `path` | `PathSystem` | 路径弧长反查、包围盒 |
| `bounds` | `Aabb` | 战场包围盒（相机取景输入） |
| `enemies` | `EnemySystem` | 敌人池（含 `activeCount`、`getBoss()`） |
| `projectiles` | `ProjectileSystem` | 投射物池（含 `activeCount`） |
| `damage` | `DamageSystem` | 伤害结算（含 `hit` / `hitRadius`） |
| `waveDirector` | `WaveDirector` | 刷怪导演（含 `reset()`） |
| `skillSystem` | `SkillSystem` | 自动技能计时 |
| `sceneSetup` | `SceneSetup` | 渲染器/相机（`getDrawCalls()` / `getCameraFit()` / `getPixelRatio()`） |
| `loop` | `GameLoop` | 主循环（`resetAccumulator()` / `stop()` / `start()`） |
| `towerRenderer` | `TowerRenderer` | 箭塔渲染 |
| `enemyRenderer` | `EnemyRenderer` | 敌人 InstancedMesh |
| `projectileRenderer` | `ProjectileRenderer` | 投射物 InstancedMesh |
| `vfx` | `VFXPool` | 粒子池（`burst()` / `active`） |
| `debugSpawnWave(count)` | `(n) => number` | 在路径起点生成 n 只普通兵（沿路径等距错开），返回实际生成数 |
| `debugFillScreen()` | `() => {enemies, projectiles, calls}` | 压测：清场后铺 120 敌人（血量 ×1e6）+ 200 停在原地的投射物，返回三者数量与**整帧 draw calls** |
| `restart()` | `() => void` | 等价于点「再守一局」（保留当前质量档位） |

**URL 调试参数**（`applyUrlDebugParams()`，只在 query 出现时生效）：

| 参数 | 作用 |
|---|---|
| `?quality=high\|mid\|low` | 强制质量档位，等价于 `debugSetQuality` |
| `?time=<秒>` | 把守卫时间跳到指定秒数，等价于 `debugSetTime` |
| `?stress=1` | 进游戏后立刻执行 `debugFillScreen()`（120 敌人 + 200 投射物压测） |
| `?forcefail=webgl2` | 强制 WebGL 2 探测失败，用于自测中文降级提示页（不参与生产逻辑，验收完去掉） |

HUD 右下角常驻 `${fps} fps · ${calls} calls`，是现场唯一可信的性能读数（`calls` 为整帧累计，含后处理所有 Pass —— 渲染器关闭了 `info.autoReset` 手工清零）。

---

## 七、性能预算（`BALANCE` 与渲染器硬约束）

| 指标 | 硬上限 | 代码落点 |
|---|---|---|
| 整帧 draw calls | ≤ 40 | 实例化 + 合并几何；HUD 实时显示 |
| 同时存活敌人 | 120 | `BALANCE.caps.enemies`，满则拒绝生成 |
| 同时投射物 | 200 | `BALANCE.caps.projectiles` |
| 回旋刃实例 | 40 | `ProjectileRenderer.BLADE_CAPACITY` |
| 粒子池 | 500（池满覆盖最旧） | `BALANCE.caps.particles` |
| Bloom 分辨率 | 渲染尺寸 1/2 | `composer.setSize(w/2, h/2)` |
| 移动端像素比 | `min(devicePixelRatio, 1.5)` | `MAX_PIXEL_RATIO` |
| 阴影 | 不开 shadowMap | 假阴影 = 脚底加色光环 InstancedMesh |
| 抗锯齿 | 关（`antialias: false`），靠 Bloom 与自发光提质感 | `SceneSetup` |

质量档位（`detectQuality()` 自动推断：桌面 `high`；移动端按 `hardwareConcurrency ≤ 4` 判 `low`，否则 `mid`）：

| 档位 | Bloom | 粒子缩放 | 典型场景 |
|---|---|---|---|
| `high` | 开 | 1.0 | 桌面 |
| `mid` | 开 | 0.6 | 移动端（≥5 核） |
| `low` | **关** | 0.3 | 移动端（≤4 核） |

热循环铁律：`requestAnimationFrame` 内零分配 —— `Matrix4` / `Vector3` / `Quaternion` 全部预分配复用，每帧只做 `instanceMatrix.array` → `count` → `needsUpdate` 三步。

### 实测与目标

| 场景 | draw calls | fps | 口径 |
|---|---|---|---|
| **常态**（开局，4 只敌人，竖屏） | **34** | **75** | **实测**：Chrome / 集成显卡 / 529×862 窗口 |
| **压力**（120 敌人 + 200 投射物） | **37（high）/ 23（low）** | 未实测（见下） | calls **实测**（封版手动 `sync + render` 计时）。同批次的"每帧 CPU 2.39ms"**不能换算成 fps、不能当门控依据、不填本表 fps 列**（不含 GPU/present 开销、且当时 rAF 被暂停）。真机目标：桌面 1× ≥40/2× ≥28、移动 1× ≥28/2× ≥24，见 `docs/release/RELEASE_CHECKLIST.md` §4 |

补充说明（用于读懂上面的数字）：

- **fps 分三层**：**物理边界** 1× <12fps / 2× <24fps（`GameLoop` 单帧 5 步上限，低于此值开始静默丢积压，即"程序没崩"的下限）；**硬地板（发布标准）** 桌面 1× ≥40 / 2× ≥28fps、移动 1× ≥28 / 2× ≥24fps（低于此值"跟手瞄准"已不成立：指针与炮口脱节；移动 2× 取 24 与丢积压边界对齐）；**目标值** 桌面 1× ≥55fps（spec §7 阶段4 原文）、移动 1× ≥40fps（团队自定目标，spec 未定义移动端指标）。只有硬地板是发布门控。
- 守卫时长另有独立门控：2× 下秒表 30 秒墙钟，HUD「守卫」须走过 ≥58 秒（误差 ≤3.3%）——时长失真会让 25 分钟结算与成绩直接错，比帧率更要紧，且与 fps 门控**必须同时通过、不可互相替代**。
- **诚实标注**：fps 门控（桌面 1× ≥40/2× ≥28、移动 1× ≥28/2× ≥24）目前**没有任何 rAF 实测证据**，唯一的 75fps 只覆盖"4 只敌人"常态；压测的 `2.39ms/帧 CPU` 是后台标签下手动 `sync+render` 计时，**不能换算成 fps**（不含 GPU 执行/present/合成器开销）、**不能用于判定 fps 门控**。结论是"未验证"，不是"已通过"。
- 压力场景的静态清点 = 场景 22（地面 1 + 城门 2 + 路径 3 + 箭塔 7 + 敌人 5 + 投射物 3 + 粒子 1）+ `UnrealBloomPass` 17 ≈ **39 calls**，距 40 的硬上限**只剩 1 个余量**；实测 37（high）/ 23（low）与之差 ≤2，在容差内。
- 整条后处理链（含场景）以 **1/2 像素**渲染，fps 读数必须带这个前提才能跨版本/跨设备比对。
- 空场景约 30 calls：three 对 `primcount === 0` 的实例化对象不发绘制，实例随敌人/投射物/粒子出现而递增。
- `low` 档（关 Bloom）应比 `high` 档低约 **17 calls** —— 这是判断质量档位是否真的生效的硬指标（fps 受设备影响太大，不能当证据）。
- 压测读数前必须**先钉住场景**（敌人 speed 置 0 + 城墙耐久拉满）：否则这批敌人会继续抵门，**约 3 秒**（第 20 个抵门，3.05s）城墙就归零、模拟冻结，此时 calls 仍是对的但 fps 虚高（O(P×N) 命中检测已停跑）。操作与自检三条见 `docs/release/RELEASE_CHECKLIST.md` §4.1。

---

## 八、已知限制（v1.0.0 范围）

| # | 限制 | 说明 |
|---|---|---|
| 1 | 关卡选择 / 关卡进度：**第二阶段** | v1.0.0 为单局无尽关；`docs/PROJECT_SPEC.md` 的"前 6 关 + 进度 100% 解锁第 7 关"属第二阶段范围 |
| 2 | 永久成长（逆命修行天赋树）：**第二阶段** | v1.0.0 无永久属性继承，每局从零开始 |
| 3 | 排行榜 / 存档 / 云端成绩：**第二阶段** | v1.0.0 刷新即清零，成绩只在结算面板展示一次 |
| 4 | BOSS 不掉血 | 设计如此：`DamageSystem` 对 BOSS 走独立分支，只累加 `bossDamageAccumulator`，不写 `hp`、不触发死亡 |
| 5 | BOSS 抵门判负是**安全网** | BOSS 速度 0.12 × 路径约 44.5 ≈ 370 秒 > 20:00 之后仅剩的 300 秒，正常流程必然是 25:00 先结算；该分支用于防"调参后 BOSS 抵门却不判负"的漏洞 |
| 6 | **需要 WebGL 2 的浏览器** | three r187 只创建 `webgl2` 上下文、不支持 WebGL 1（`three.module.js:16234`），`EffectComposer` / `UnrealBloomPass` 还要求 half-float color buffer。最低要求：Chrome ≥ 56 / Edge ≥ 79 / Safari ≥ 15 / 微信内置（Android X5、iOS WKWebView 需 iOS 15+）。**不满足时不会白屏**：启动前 `hasWebGL2()` 先探能力，失败显示中文降级提示（含"刷新页面重试"），`boot()` 异常与 `webglcontextlost` 也各有提示面板。**不提供 WebGL 1 降级路径** |
| 7 | 低帧率设备上"守卫时长"会变慢 | `GameLoop` 单帧最多跑 5 个定步（0.0833s 模拟时间），追不上时**静默丢弃**积压；实测 2× 倍速下 20fps 只推进 1.67 模拟秒 / 墙钟秒。20:00 / 25:00 判定与成绩只读 `state.time`，故弱机上玩家要多坐几分钟才等到结算（详见 `docs/qa/TEST_PLAN.md` §5.1，**待决策**） |
| 8 | 无音效 / 无音乐 | 本版未接入音频 |
| 9 | 无暂停菜单内的设置项 | 玩家侧无画质 UI：质量档位由设备自动推断，或仅供调试用 `debugSetQuality` / `?quality=` 切换 |
| 10 | 数值平衡仅内部验证 | 未做外部玩家调优，20/25 分钟时间轴按规格固定 |
| 11 | 压力场景的 **rAF 帧率仍未实测** | 常态（4 敌人 / 529×862）实测 34 calls / 75 fps；压力场景 calls 已实测 37（high）/ 23（low），但帧率只有封版时的手动计时 2.39ms/帧（非 rAF）。真机 rAF 基线见 `docs/release/RELEASE_CHECKLIST.md` §4 |

---

## 九、延伸阅读

- 工程规格（模块边界、验收标准、易翻车点）：`docs/PROJECT_SPEC.md`
- 测试计划与规格审计（CTG-QA-001，40 条审计 + 31 例自动化逻辑验证 + 手工验收剧本）：`docs/qa/TEST_PLAN.md`
- 上线前检查与发布门控：`docs/release/RELEASE_CHECKLIST.md`
- 版本变更记录：`CHANGELOG.md`

---

## Credits / 素材署名

游戏中使用的怪物 3D 模型来自 [vinish.dev](https://vinish.dev/free-3d-models/monsters) 的免费怪物包，授权协议为 **CC BY 4.0**（可商用，需署名）：

- "Stone Golem" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0 —— 石俑兵（普通）
- "Blind Stalker" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0 —— 疾风傀（快速）
- "Werewolf" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0 —— 甲胄卫（精英）
- "Lava Brute" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0 —— 敖闰（BOSS）
- 备用模型（同包同协议）：Horned Demon / Bog Monster / Gargoyle / Yeti / Cyclops / Antler Wraith / Treant / Deep Lurker

模型在加载时被烘焙为静态姿态几何 + 顶点色并做减面（`src/rendering/MonsterAssetLoader.ts`），原始 GLB 文件在 `public/models/monsters/`。若你分发本游戏，请保留本署名段落。
