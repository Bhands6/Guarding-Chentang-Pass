# 《守卫陈塘关》测试计划与规格审计

> 文档编号：**CTG-QA-001**　｜　审查人：quality-lead（严守真）　｜　版本：v1.5
> 需求唯一来源：`docs/PROJECT_SPEC.md`（下称 spec）
> 审查方式：**代码级审计（读实现 + grep 取证）+ 31 例自动化逻辑验证（在编译后的纯逻辑层真实运行）+ 手工验收剧本 M01–M21（含 M15b）**
> 约束遵守：未修改 `src/**`、未 commit、未安装新依赖、未改动 `docs/PROJECT_SPEC.md`
> v1.5 变更：纳入技术线 draw call 实测（high **37** / low **23**）。第 27 条由**存疑升通过**（推导 20+17=37 与实测吻合，≤40 达标，余量 3），§5.3 由 P1 降为 P2；新增 M15b「bloom 差值必须恰好 17」可信度自检，并标出 low=23 与推导 20 不符（差 3、方向相反）需重测
> v1.4 变更：按 team-lead 裁决，移动 2× 门控由 20fps 改为 **24fps**（与物理边界对齐），删除 20–24fps 灰区豁免规则，仅保留"G4 与 G13 必须同时过"；G13 明确为**阻断级**；新增「引用业绩数字时的诚实标注」——技术线 **2.39ms/帧 CPU** 系后台标签下手动 `sync+render` 计时，**不是 rAF fps，不可换算成 fps，不能代替 fps 门控实测**
> v1.3 变更：§6.1 改为与 RELEASE_CHECKLIST §4.3 同构的三层表（物理边界/硬地板门控/目标值），术语统一
> v1.2 变更：fps 门控改用团队口径、G13 升阻断；M15 新增「读数必须在 gameover 之前完成」独立注意事项与读数前自检三条；补记 0.89s / 3.05s / 960 三个可复核实算值

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 整体判定 | **CONCERNS（建议放行，但需带条件）** |
| 审计条目 | 40 条：**通过 31 / 存疑 6 / 不通过 3** |
| 自动化逻辑验证 | **31 / 31 PASS**（纯逻辑层真实执行，非注释推断） |
| 类型检查 | `npx tsc --noEmit` **0 error** |
| 生产构建 | `vite build` 成功，44 modules，JS 616.84 kB（gzip 158.37 kB） |
| **浏览器实测性能** | **完全未测**。本报告所有 fps / draw calls 均为静态清点或源码推导，无任何实测帧数据；发布文档不得引用其中的估值（见 §6 补充） |
| 阻塞项（P0） | **无**（不存在"跑不起来 / 核心玩法不通"级别问题） |
| 放行前置（P1） | ①`maxSubSteps` 导致的低帧率时间失真需实测确认；②需要一份真实设备上的 120 敌人/200 投射物性能基线；③仓库当前**零测试资产**；④硬依赖 WebGL2 且失败白屏无提示（§5.10） |
| 最值得担心的隐患 | 见 §5.1 —— `GameLoop` 单帧只跑 5 个定步，超出即**静默丢弃积压时间**。物理边界：2× 下低于 24fps（1× 下低于 12fps）模拟就开始慢于墙钟，而 `state.time` 正是 20:00/25:00 与"守卫时长"成绩的唯一依据。**发布门控（桌面 1×≥40/2×≥28、移动 1×≥28/2×≥24，见 §6.1）已与物理边界对齐，并由 G13 行为判定兜底** |

**为什么不是 FAIL**：spec 的三条不可动摇原则（模拟渲染分离、InstancedMesh、固定步长）在实现层面全部真实成立；BOSS "不死只累计"的语义、技能依赖门槛、容量上限行为都经自动化用例逐条证实。SPEC 中未落地的部分（6 关进度）属于 §2.4/§7 明确排除的范围，不算违约。
**为什么不是 PASS**：7 条存疑全部集中在"数值/配置与 spec 字面不一致"和"性能预算无余量"，3 条不通过中"零测试资产"与"重启朝向"是实打实的缺口。

---

## 1. 审计结论表

判定口径：**通过** = 实现与 spec 一致且有机上证据；**存疑** = 行为可用但与 spec 字面不符，或 spec 自身矛盾需人裁决；**不通过** = 未实现 / 与 spec 冲突 / 缺失必要资产。

| # | spec 条款 | 判定 | 证据位置 | 结论要点 |
|---|---|---|---|---|
| 1 | §1 原则1 `simulation/**` 零 `three` | 通过 | `src/simulation/*.ts` 全部 import 清单 | 6 个文件的 import 只指向 `config/` `core/` 与同层；`grep -rn three src/simulation/` 命中 0 行代码（仅 `core/EventBus.ts:3` 注释提到） |
| 2 | §5.2 固定容量不动态扩容 | 通过 | `EnemySystem.ts:78`、`ProjectileSystem.ts:84`、`VFXPool.ts:93`、`EnemyRenderer.ts:68`、`ProjectileRenderer.ts:28,40,52` | 全部在构造期一次性 `push(createX())`，运行期无 `push`/`length=` |
| 3 | §5.2 每帧只写 `instanceMatrix` → `count` → `needsUpdate` | 通过 | `EnemyRenderer.ts:179-190`、`ProjectileRenderer.ts:108-115`、`VFXPool.ts:233-235` | 三处热循环都是 `toArray(instanceMatrix.array, slot*16)`，无 `setMatrixAt`、无重建几何 |
| 4 | §5.2 热循环禁 `new Object3D/Matrix4/Mesh` | 通过 | 全仓 `grep "new THREE\."` 共 88 处 | 逐条核对：全部落在构造函数 / 模块顶层常量（如 `VFXPool.ts:30` `UP_AXIS`）；`sync()` `update()` 内 0 处 |
| 5 | §9.3 `sim → syncInstances → render` 顺序 | 通过 | `main.ts:370-383`、`main.ts:340-368` | `GameLoop` 先 `update(fixedDt)` 循环，再单次 `render(scaledDt)`；`render` 内先 `syncInstances` 再 `sceneSetup.render()` |
| 6 | §2.1 鼠标/触摸改朝向、跟手无插值 | 通过 | `main.ts:214-229`、`main.ts:231-263`、`TowerRenderer.ts:110-116` | `state.towerAngle = Math.atan2(dx,dz)` 直接赋值；`setAngle` 直接写 `rotation.y`，无 lerp/damp |
| 7 | §2.1 按固定间隔朝当前方向自动发射 | 通过 | `ProjectileSystem.ts:123-152` | `fireCooldown -= dt`，到点齐射 `projectileCount` 支，扇形 `spreadRad=0.085` |
| 8 | §2.2 20:00 BOSS + 停刷普通怪 | 通过 | `WaveDirector.ts:45-54`、`T4` 用例 | 20:00 触发 `spawnBoss` 并 `return`；`state.bossSpawned` 为真后每帧直接 `return`。用例实测：清空后连续 10s 模拟新刷 = **0** |
| 9 | §2.2 25:00 强制结算 | 通过 | `WaveDirector.ts:38-43`、`T4b` 用例 | `state.time >= 1500` → `gameOver{reason:'time'}`。用例实测 reason=time |
| 10 | §2.2 2× 下全部事件加速一倍 | 通过 | `GameLoop.ts:73,76,87`、`T10` 用例 | `scaledDt = rawDt * getTimeScale()` 同时喂给累加器**和** `render`，故模拟与动画同步加速。用例：10s 墙钟 1× 推进 10.00s / 2× 推进 20.00s |
| 11 | §2.2 6 关进度 100% + 无尽第 7 关解锁 | **不通过** | 全仓无关卡/进度/存档代码；`GameState.ts:32-74` 无 `stage`/`progress` 字段 | spec §2.2 表格要求 6 关，但 §2.4「明确不做…关卡选择」与 §7 阶段划分均未包含。实现只有单一无尽关。**属 spec 内部矛盾，需产品裁决**；对当前"无尽+BOSS"验收无影响 |
| 12 | §2.3 技能 A/B/C 分类 | 存疑 | `skills.ts:33-149`、`balance.ts:79-80,200-201` | A 类 4 项中「单发伤害」**没有独立技能卡**，改为每级自动 `damage *= 1.07`（`main.ts:200-201`）。§5.3 最小集里本就没有单发伤害卡，故按 §5.3 合规、按 §2.3 字面缺 1 项 |
| 13 | §2.3 重燃币有限次、用完禁用 | 通过 | `balance.ts:99-101`、`main.ts:167-173`、`LevelUpUI.ts:63-70`、`T11` 用例 | 初始 3 枚；`rerolls<=0` 提前 return；按钮 `disabled=true` + `title='重燃币已耗尽'`。用例：连掷 10 次只成功 3 次 |
| 14 | §2.4 明确不做（存档漏洞/天赋树/外围系统） | 通过 | 全仓无 localStorage / 无天赋 / 无关卡选择 / 无积分 | 无"保存退出跳技能""大退清池"类漏洞面 |
| 15 | §5.4 BOSS hp 不参与死亡判定 | 通过 | `DamageSystem.ts:47-56`、`T1/T1b` 用例 | 实测：1000 次 `hit(9999)` 后 hp 仍为 1、`active===true`、`kills` 0、`xp` 0、`enemyKilled` 事件 0 次 |
| 16 | §5.4 伤害写 `bossDamageAccumulator` × 倍率 | 通过 | `DamageSystem.ts:48-55`、`T1` 用例 | 实测 base=100、multiplier=2.5 → accumulator=**250**，返回值同 250 |
| 17 | §5.4 不触发 `die()/kill()` | 通过 | `EnemySystem.ts:220-224` | `kill()` 里对 `isBoss` 只清 `bossAlive` 并 return，不加经验、不记击杀（且正常路径根本不会进入） |
| 18 | §5.4 BOSS 抵门仍为失败 | 通过 | `EnemySystem.ts:191-213`（`197-203` 为 BOSS 分支）、`T2` 用例 | 实测 reason=**boss**、`wallDurability=0`、不走普通扣血公式。注：默认参数下不可达，见 §5.4 |
| 19 | §5.4 25:00 结算展示累计伤害 | 通过 | `GameOverUI.ts:36-52` | 结算单元格含「对敖闰累计伤害」`hot` 高亮 + 「BOSS 是否登场」 |
| 20 | §5.3 10 个技能齐全 | 通过 | `skills.ts:33-149`、`T6` 用例 | 分裂箭/穿透/疾风连射/破军之势/强化印记/印记数量强化/回旋之刃/回旋数量强化/寒潭冰咒/屠龙之意 = 10 |
| 21 | §5.3 `maxLevel` 上限 | 通过 | `skills.ts:218-227`、`T6` 用例 | 每技能连点 `maxLevel+5` 次，等级精确停在 maxLevel；属性不再叠加 |
| 22 | §9.1 依赖门槛在随机池过滤 | 通过 | `skills.ts:184-190`、`T5/T5b/T5c` 用例 | 未学 `seal` 时池内 8 项、`seal_count` 不在；学后进入。**1000 轮 `rollCards(3)` 抽样：非法依赖 0 次、重复卡 0 次** |
| 23 | §9.1 技能池耗尽兜底 | 通过 | `main.ts:182-189`、`T6b` 用例 | 全满级 → `availableSkills=0`、`rollCards=[]` → `damage *= 1.1`、`overflowLevels++`、递归消化 `pendingLevels`，不打断战斗 |
| 24 | §6 敌人 120 上限（拒绝生成） | 通过 | `EnemySystem.ts:82-99`、`balance.ts:84-88`、`T7` 用例 | 实测：130 次 spawn → 成功 **120**、返回 null **10**、`activeCount=120` |
| 25 | §6 投射物 200 上限（复用最旧） | 通过 | `ProjectileSystem.ts:92-109`、`T7b` 用例 | 实测：210 次 spawn → `activeCount=200`、`reusedCount=10`（与 spec「复用最旧」一致） |
| 26 | §6 粒子池 500 覆盖最旧 | 通过（静态） | `VFXPool.ts:118-131`、`VFXPool.ts:150` | `acquire()` 全满时取 `particles[cursor]` 并前移 cursor = 覆盖最旧；`burst` 数量被 `min(count, capacity)` 夹取 |
| 27 | §6 Draw calls ≤ 40 | **通过** | 静态推导 + 技术线实测：**high 37 / low 23**（见 M15b）；`SceneSetup.ts:434-442` | 推导：`debugFillScreen` 场景下具体为 **20**（地面1+城门2+路径3+箭塔7+敌人 **4**〔boss 网格空、不产生 call〕+投射物 **2**〔无 blade〕+粒子1）+ bloom **17** = **37**，与实测 **37 完全吻合**。≤40 达标，余量 3。⚠ 但 low 档实测 **23** 与本模型 **20** 不符（差 3，方向相反），见 §5.3 待复核 |
| 28 | §6 敌人 InstancedMesh 3~4 个 | 存疑 | `EnemyRenderer.ts:15,60-76,92` | 实现为 **4 个类型 Mesh + 1 个脚底光环 Mesh = 5**。若"3~4"指类型网格则合规；按字面计数超 1 |
| 29 | §6 移动端像素比 `min(dpr, 1.5)` | 通过 | `SceneSetup.ts:113-115`、`balance.ts:230` | 形状正确。注：**桌面端也被钳到 1.5**（非条件分支），属主动的全局性能取舍，非缺陷 |
| 30 | §4.1 相机 FOV45 / near0.1 / far≥120 / 斜俯视 | 通过 | `balance.ts:195-197`、`SceneSetup.ts:128,355-368` | FOV=45、near=0.1、`far=max(120, …)`；仰角 45°（落在 spec 45~55 下限）。机位改为包围盒自适应（`CameraFit.ts`），偏离 spec 的固定 offset `(0,18,14)`，但目的是让竖屏不裁切，注释有据 |
| 31 | §4.3 Bloom `strength 0.6~0.8 / radius 0.3 / threshold 0.85` | 存疑 | `balance.ts:223-227`、`SceneSetup.ts:180-186,405-413` | 实现 **strength=0.55（低于下限）/ radius=0.3 ✓ / threshold=0.9（高于 0.85）**。属调参偏离，非实现错误 |
| 32 | §4.3 Bloom 分辨率 = 渲染尺寸 1/2 | 存疑 | `SceneSetup.ts:398-402` | `composer.setSize(w/2, h/2)` 作用于**整条后处理链**（含 RenderPass），即场景本身也以 1/2 设备像素渲染后放大。满足"≤1/2"约束，但代价是整体画面变软，且性能数字是在 1/4 像素量下取得的 |
| 33 | §4.3 假阴影 `CircleGeometry` InstancedMesh | 存疑 | `EnemyRenderer.ts:78-99` | 几何与载体合规（CircleGeometry + InstancedMesh），但语义改成**加色光环**（`AdditiveBlending`、亮色）而非暗色假阴影。注释说明为"从深色路面上抠出敌人"，属有意的视觉返工 |
| 34 | §4.3 移动端除 Bloom 外无 Pass、无 shadowMap | 通过 | `SceneSetup.ts:119,176-186`、`balance.ts:145-149` | `shadowMap.enabled=false`；composer 只有 `RenderPass` + `UnrealBloomPass`；low 档 `bloomPass.enabled=false` |
| 35 | §7/阶段3 `window.debugSetTime` 存在且正确 | 通过 | `main.ts:394-397`、`T4c` 用例 | 实测：`debugSetTime(1195)` 后 **5.02s** 模拟时间出现 BOSS（期望 5.00s）；快进到 ≥1500 后下一帧即结算 |
| 36 | `window.debugSetQuality` | 通过 | `main.ts:399-402` | 写 `state.quality` + `sceneSetup.applyQuality`，粒子缩放与 bloom 同步切换 |
| 37 | 压测钩子可达性 | 存疑 | `main.ts:411-469,471-488` | `debugFillScreen` / `debugSpawnWave` 挂在 **`window.__game`** 上，**不是** `window.debugFillScreen`（任务书里假设的调用方式不成立）。且 `debugFillScreen()` 返回的 `calls` 取的是**上一帧**的陈旧值 |
| 38 | 工程化：类型/构建 | 通过 | `npx tsc --noEmit` / `vite build` | 均通过；`dist` 未被我覆盖（构建输出到临时目录验证） |
| 39 | 重启后初始朝向 | **不通过** | `GameState.ts:107-108`、`main.ts:315-333,490-492`、`T15` 用例 | `createGameState()` 给 `towerAngle=0`（方向 `(0,+1)`，即指向 +Z 屏幕外），`boot()` 用 `main.ts:491` 补救；但 `restart()` 走 `resetGameState` 后**无人重算**。实测偏差 **154.9°**，即"再守一局"后箭塔背对战场 |
| 40 | 测试资产 | **不通过** | `package.json:6-11`、全仓无 `tests/` | 无 `test` 脚本、无测试框架、0 个测试文件。本报告 §3 的 31 例是外部一次性脚本，尚未进入仓库与 CI |

**计数：通过 31 / 存疑 6 / 不通过 3（合计 40）**

> v1.4 更新：第 27 条（draw calls）由**存疑**升为**通过**——技术线取得实测 `high 37 / low 23`，其中 high 的 37 与本文推导 `场景20 + bloom17` **完全吻合**，`≤40` 达标。low 的 23 与推导不符，已单列待复核（见 M15b）。

---

## 2. 逐条证据

### 2.1 分层与工程原则（#1–#5）

**#1 `simulation/**` 零 `three` 依赖 —— 通过。**

```
$ grep -rn "three" src/simulation/ src/config/ src/core/
src/config/balance.ts:5:   * 本文件不含任何 three 依赖，纯数据。      ← 注释
src/config/enemies.ts:3:   * 纯数据，无 three 依赖；…                ← 注释
src/core/EventBus.ts:3:    * 用回调而非 three 的 EventDispatcher…    ← 注释
src/core/GameState.ts:2:   * …禁止引入 three 或任何渲染/UI 概念。     ← 注释
```
代码级命中 0。6 个 simulation 文件的完整 import 清单全部指向 `../config/*`、`../core/*`、`./*`。**这是真的分层，不是靠注释宣称。**

**#4 热循环零 `new THREE.*` —— 通过（逐个 rendering 文件核对，含任务点名的 4 个热点）：**

| 文件 | `new THREE.*` 数量 | 位置性质 | 判定 |
|---|---|---|---|
| `EnemyRenderer.ts` | 12 | 全部在构造函数（几何/材质/InstancedMesh）与字段初始化（`matrix`、`scaleV`） | ✅ `sync()` 内 0 处 |
| `ProjectileRenderer.ts` | 11 | 同上 | ✅ `sync()` 内 0 处 |
| `VFXPool.ts` | 10 | 同上，`matrix/quat/scaleV/posV` 全预分配 | ✅ `update()` 内 0 处，`quat.setFromAxisAngle` 复用 |
| `TowerRenderer.ts` | 24 | 全部在构造函数（底座/炮管/箭头/射程虚线） | ✅ `aimPivot` 只在构造时建立，`setAngle` 只写 `rotation.y` |
| `SceneSetup.ts` | 22 | 全部在构造函数/`buildGate` | ✅ 无逐帧路径 |
| `PathRenderer.ts` | 9 | 全部在构造函数 | ✅ 静态几何 |

> 说明：`EnemyRenderer.ts:2` 注释写"BOSS 独立 Mesh"，实际 BOSS 走 `InstancedMesh` 第 4 槽（容量 4）。注释与实现不符，行为无害。

**#2/#3 容量与写入时机 —— 通过。** `EnemySystem.ts:78` / `ProjectileSystem.ts:84` / `VFXPool.ts:93-96` 均只在构造期分配；运行期只有"取用/复用/清空"，没有任何 `push`。写入路径统一为 `matrix.toArray(mesh.instanceMatrix.array, slot*16)` → `mesh.count = n` → `needsUpdate = true`（`EnemyRenderer.ts:157,181-183`；`ProjectileRenderer.ts:97,108-115`；`VFXPool.ts:221,233-235`）。

### 2.2 玩法规格（#6–#14）

**#8/#9 时间轴 —— 通过（且有可执行证据）。** `WaveDirector.update` 的判定顺序是：`gameover` 早退 → 25:00 结算 → 20:00 BOSS → `bossSpawned` 早退 → 普通刷怪。顺序正确，不会出现"25:00 又被 BOSS 分支吞掉"的问题。

自动化用例实测（`T4`）：
```
19:59 bossSpawned=false / 20:00 bossSpawned=true / 清空后 10s 新刷=0
```
（`T4b`）`reason=time   time=1500.016`
（`T4c`）`debugSetTime(1195) 后 5.02s 模拟时间出现 BOSS（期望 5.00s）` —— 说明快进后**下一帧即补算**，不存在"快进无效"。

**#10 倍速 —— 通过，但要看清它是怎么做到的。** `GameLoop.ts:73` 先算 `scaledDt`，`:76` 把它加进累加器（→ 驱动固定步长模拟），`:87` 把同一个 `scaledDt` 交给 `render`（→ 驱动粒子/后坐力等动画）。所以 2× 是"模拟与渲染同步加速"，而不是只改画面速度。`getTimeScale` 在 `phase!=='playing'` 时返回 0（`main.ts:379`），于是暂停/升级/结算时 `scaledDt=0` → 模拟与粒子动画同时冻结，这是正确的副作用。

**#11 6 关进度 —— 不通过。** `GameState` 无任何关卡/进度字段，全仓无 `stage`、`progress`、`localStorage`。spec §2.2 要求"6 关 / 进度 100% / 解锁第 7 关"，但 §2.4 明确不做关卡选择、§7 阶段 0–5 也未列。**这不是实现者漏做，是 spec 自身矛盾**，见附录 A。

**#12 单发伤害 —— 存疑。** spec §2.3「A. 普攻强化：分裂箭、穿透、攻速、单发伤害」；实现把"单发伤害"降级为每级自动成长：
```ts
// main.ts:200-201
state.stats.damage *= 1 + BALANCE.tower.damagePerLevel;   // 7%/级
```
好处是三选一卡池里不出现"纯数值"废卡；代价是玩家失去"主动堆单发"的构筑选项。§5.3 的最小技能集本来也没列它，故按 §5.3 合规。

**#13 重燃币 —— 通过（含"用完禁用"链路）。** 三重校验：`main.ts:168` 数量守卫、`main.ts:170` 空池守卫（不扣币）、`LevelUpUI.ts:66-68` 按钮 disabled + title。键盘 `R` 走 `main.ts:299-301` → `requestReroll()` → 再判 `disabled`（`LevelUpUI.ts:79`）。**没有"免费重掷"后门。**

**#14 —— 通过。** 无 `localStorage`/`sessionStorage`/`indexedDB` 调用，无天赋树，无关卡选择、无奖励结算、无积分系统。

### 2.3 BOSS 语义（#15–#19）

核心分支 `DamageSystem.ts:47-56`：

```ts
if (e.isBoss) {
  const finalAmount = amount * this.state.stats.bossDamageMultiplier;
  this.state.bossDamageAccumulator += finalAmount;
  if (emitEvent) { /* bossDamage + enemyHit 事件 */ }
  return finalAmount;              // ← 注意：BOSS 分支在 armor 与 freeze 之前，且 return 掉
}
amount *= 1 - e.armor;
e.hp -= amount;
…
if (e.hp <= 0) { this.enemies.kill(e, this.state); }
```

证据链完整：
- **不改 hp** —— 分支里没有 `e.hp` 的读写；`T1b` 1000 次 `hit(9999)` 后 `hp 1→1`。
- **不触发 kill** —— 分支 `return`，永远到不了 `:72` 的 `if (e.hp <= 0)`；`kill()` 内还有一层 `isBoss` 防御（`EnemySystem.ts:220-224`）。
- **仍累计伤害** —— `T1` base=100 × 2.5 = **250**，累加器与返回值一致。
- **仍可抵门判负** —— `EnemySystem.leak()` 的 BOSS 分支（`:197-203`）直接把 `wallDurability=0` 并 `gameOver{reason:'boss'}`，`T2` 实测 `reason=boss`。

`EnemySystem.ts:182-190` 有一段重要注释：BOSS 速度 0.12 × 路径 44.5 = 370.8s，而 20:00→25:00 只有 300s，所以**抵门判负在默认参数下是一条安全网、不是可达路径**（`T17` 实测：BOSS 只能走完 **81%** 路程）。含义是：**该分支只能靠调试手段验证，正常游玩永远看不到。**

### 2.4 技能（#20–#23）

**#22 依赖门槛 —— 通过，且是"过滤"而非"事后校验"。** `availableSkills` 在抽取前就把不满足 `requires` 的技能剔出候选池：
```ts
// skills.ts:184-190
if (skillLevel(state, def.id) >= def.maxLevel) return false;
if (def.requires && skillLevel(state, def.requires) <= 0) return false;
```
三重证据：①未学印记时池内 = 8 项且不含 `seal_count`（`T5`）；②学会后立即进入（`T5b`）；③1000 轮 `rollCards(3)` 抽样 0 次非法命中、0 次重复卡（`T5c`）。**注意门槛是"等级 > 0"，因此依赖技能满级后仍可继续抽到——这是合理的（数量强化应随主技能一直加）。**

**#23 池耗尽兜底 —— 通过。** `main.ts:182-189`：`cards.length===0` → `damage *= 1.1` → `overflowLevels++` → `pendingLevels--` → 递归 `openLevelUp()`。递归终止在 `pendingLevels<=0` 时把 `phase` 拨回 `playing`（`main.ts:177-180`）。所以"全满级后一直升级"不会卡死在升级界面，也不会白升级。

### 2.5 容量与性能（#24–#29）

**#24 vs #25：两个池的"满"语义不同，且与 spec 一致。**

| 池 | 满时行为 | 证据 | spec 要求 |
|---|---|---|---|
| 敌人 120 | **拒绝生成**（`spawn` 返回 `null`，WaveDirector `break` 等待消化） | `EnemySystem.ts:83`、`WaveDirector.ts:69` | §6「拒绝生成」→ ✅ 一致 |
| 投射物 200 | **复用最旧**（按 `serial` 找最小者覆盖） | `ProjectileSystem.ts:102-109` | §5.2「超出复用最旧」→ ✅ 一致 |
| 粒子 500 | **覆盖最旧**（cursor 循环覆盖） | `VFXPool.ts:127-131` | §6「池满覆盖最旧」→ ✅ 一致 |

特例：**BOSS 满池抢位**（`EnemySystem.ts:103-113`）—— 敌人满 120 时先踢掉 `serial` 最小的普通怪再落位。`T7c` 实测：`activeCount` 保持 120、非 BOSS 存活 119、最旧槽位被替换。这是必要的，否则 20:00 恰好满池会导致 **BOSS 永不出场**。

**#27 Draw calls —— 存疑（无余量）。** 静态清点（bloom 全开、满负载）：

| 分组 | calls | 明细 |
|---|---|---|
| 地面 | 1 | `ground` |
| 城门 | 2 | `gate-structure` + `gate-glow`（顶点色合并） |
| 路径 | 3 | 路面带 + 中心线 + 末端石板 |
| 箭塔 | 7 | base/mid/body/barrel/tip/arrow（6）+ 射程虚线（1） |
| 敌人 | 5 | 4 类型 InstancedMesh + 1 光环 InstancedMesh |
| 投射物 | 3 | arrow / seal / blade |
| 粒子 | 1 | VFXPool |
| **场景小计** | **22** | |
| Bloom | 17 | 高光 1 + 5 级 ×2 模糊 10 + 合成 5 + 拷贝 1 |
| **合计** | **≈39** | 上限 40 |

关键事实：`three` 的 `renderInstances` 在 `primcount===0` 时直接 return（`three.module.js:2297`、`:4089`），所以空的 InstancedMesh **不占 draw call**。这既是好消息（开局大约只有 30 calls），也意味着 **39 这个数字要到"三类敌人+三类投射物+粒子同时在场"才成立**，正好是最该测的时刻。1 个余量的预算必须实测确认，见 M16。

**#28 敌人 InstancedMesh 数量 —— 存疑。** `TYPE_ORDER` 有 4 类，各 1 个 InstancedMesh（`EnemyRenderer.ts:60-76`），另加 1 个脚底光环（`:92`），共 5。spec §6 写"3~4"。若把光环视为 spec §4.3 的"假阴影"槽位（它确实是复用该槽位），则可解释为"3 类敌人 + 1 BOSS + 1 阴影"。

**额外风险（spec 未覆盖、我判为 P2）：** 每类容量为 `normal 120 / fast 60 / elite 40 / boss 4`（`enemies.ts:53,70,89,111`），而全局上限是 120。若某一类型存活数超过自己的容量（`fast` 超过 60，随机权重上限期望 0.42×120≈50，尾部可能越界），`EnemyRenderer.ts:131-137` 的溢出逻辑是：
```ts
if (slot >= cap) { slot = slot % cap; }   // cap>=cap 时恒等于 0
```
即**第 61 只之后的 `fast` 全部写到 slot 0**（互相覆盖），而不是注释宣称的"复用最旧索引"。后果：极端情况下同屏可见的该类敌人被腰斩，且 slot 0 会闪烁。触发概率低，但属于"注释承诺 ≠ 实现"。

### 2.6 视觉（#30–#34）

- **#31 Bloom 参数**：`strength 0.55`（spec 0.6~0.8，低于下限 0.05）、`radius 0.3`（一致）、`threshold 0.9`（spec 0.85，高 0.05）。`balance.ts:222` 注释说明"只服务真正的发光体"，属刻意压暗 bloom 防止全屏泛白。**偏离 spec 字面，需要人裁决。**
- **#32 Bloom 分辨率**：`composer.setSize(w/2, h/2)`（`SceneSetup.ts:402`）—— 它是整条后处理链的渲染尺寸，**不是只给 bloom 降采样**。因此场景本身以 1/2 设备像素渲染再放大。spec 的硬约束是"≤1/2"，形式上满足；代价是画面锐度与"性能数字虚高"（fragment 量只有 1/4）。这是一个**测量口径问题**：如果要在 1/2 分辨率下宣称 55fps，就必须在报告里写清楚这个前提。
- **#33 假阴影**：`CircleGeometry` + `InstancedMesh` 载体合规，但材质是 `AdditiveBlending` + 0.55 opacity 的**亮色光环**而非暗色阴影。视觉意图（把冷白敌兵从深色路面抠出来）合理，但与 spec 字面相反。
- **#30 相机**：没有用 spec 的固定 offset `(0,18,14)`，改成 `CameraFit.fitCameraToBox`（仰角固定 45°，方位角 0~90° 步进 5° 搜索最小距离）。`CameraFit.ts:4-7` 给出的理由是"竖屏水平视角只有 28°，固定 offset 会把路径/城门裁出画面"——**这是对的**，且 FOV/near/far 三项硬参数仍严格符合 spec。
- **说明**：`SceneSetup.ts:114` 的像素比钳制对桌面也生效（`min(dpr, 1.5)` 无平台分支）。spec 只要求移动端钳制，桌面一并钳制是主动的性能取舍。

### 2.7 调试钩子与工程化（#35–#40）

- **#35**：`window.debugSetTime` 存在（`main.ts:394`），语义是"写 `state.time` + `waveDirector.reset()`"。**它不会**补出"本该已刷出的敌人"，只是让下一帧立刻按新时刻的强度曲线刷一批。这个语义对手工验收是够用的（`T4c` 证明 BOSS 会按预期在 5s 后出现），但**验收脚本必须写明"1× 倍速下约 5 秒"，2× 下只有约 2.5 秒**。
- **#37**：压测钩子实际是 `window.__game.debugFillScreen()` / `window.__game.debugSpawnWave(120)`，**不是** `window.debugFillScreen()`。且 `debugFillScreen()` 返回的 `calls` 是调用时刻 `renderer.info` 里的**上一帧**数值（新敌人还没被渲染过），**不能作为验收数据**，必须读 HUD 的 `hud-perf`。
- **#39 重启朝向 —— 不通过（Minor）。** `createGameState()` 给 `towerAngle = 0`，注释写"初始朝向：朝北（路径方向）"（`GameState.ts:107`）。但朝向定义是**方向向量 = `(sin a, cos a)`**（`GameState.ts:44`），`a=0` → `(0, +1)` → **+Z**。箭塔在 `(2, 0)`、路径中心约 `(0, -6.25)`、相机在 +Z 侧，所以 `a=0` 是**背对战场、指向镜头**。
  首局被 `main.ts:491` 补救（`state.towerAngle = atan2(center.x - tower.x, center.z - tower.z)`，实测应为 `-2.703 rad`）。但 `restart()`（`main.ts:315-333`）走完 `resetGameState` 后**没有重新执行这段重算**，于是"再守一局"后箭塔朝错方向，实测偏差 **154.9°**，需要玩家先动一下鼠标。
- **#40 零测试资产 —— 不通过。** `package.json` 只有 `dev/typecheck/build/preview`，没有 `test`；仓库无 `tests/`。本报告 §3 的 31 例是真的跑通了，但它是**仓库外的一次性脚本**，不进 CI 就守不住回归。

---

## 3. 自动化逻辑验证（31 例，全部真实执行）

**怎么做的**：`src/simulation/**` 与 `src/config/**`、`src/core/**` 无 three/DOM 依赖，因此可以整体编译成 CommonJS 后在 Node 里直接跑。这使 §2.3/§2.4/§2.5 的结论不再是"读代码推断"，而是**真实运行结果**。

复现命令（不改动仓库、不新增依赖）：

```bash
cd F:/UE/GuardingtheChenTangPass
OUT="$TEMP/ctg-qa/js"
npx tsc src/main.ts --ignoreConfig --outDir "$OUT" \
  --module commonjs --target ES2022 --lib ES2022,DOM --skipLibCheck \
  --noEmitOnError false --noUnusedLocals false --noUnusedParameters false
# 然后把附录 B 的 harness.cjs 放到 "$TEMP/ctg-qa/" 下
node "$TEMP/ctg-qa/harness.cjs"
```

结果：**TOTAL 31/31 PASS**。

| ID | 用例 | 实测输出（摘录） |
|---|---|---|
| T1 | BOSS 受伤：hp 不变/不 kill/累计×倍率/不加经验 | `hp 1->1 active=true kills 0->0 xp 0->0 acc=250 (expect 250)` |
| T1b | BOSS 承受 1000 次命中仍存活 | `active=true enemyKilled=0 kills=0` |
| T2 | BOSS 抵门判负 | `reason=boss bossAlive=false wall=0` |
| T3 | 普通敌人抵门 → 城墙归零判负 | `reason=wall wall=0` |
| T4 | 20:00 BOSS + 停刷普通怪 | `19:59 bossSpawned=false / 20:00 bossSpawned=true / 清空后 10s 新刷=0` |
| T4b | 25:00 强制结算 | `reason=time time=1500.016` |
| T4c | debugSetTime 语义 | `debugSetTime(1195) 后 5.02s 模拟时间出现 BOSS（期望 5.00s）` |
| T5 | 未学印记时数量强化不在池 | `pool 8 项，seal_count=false blade_count=false` |
| T5b | 学会后进入池 | `seal后 seal_count=true / blade后 blade_count=true` |
| T5c | 1000 轮抽卡无非法/无重复 | `非法依赖命中=0 重复卡=0 / 1000 轮` |
| T6 | 10 技能 maxLevel 夹取 | `10 个技能全部夹取在 maxLevel` |
| T6b | 全满级 → 空池 | `availableSkills=0 rollCards=0` |
| T7 | 敌人 120 拒绝生成 | `成功=120 拒绝=10 activeCount=120` |
| T7b | 投射物 200 复用最旧 | `activeCount=200 reusedCount=10` |
| T7c | 满池时 BOSS 抢位 | `activeCount=120 boss=true 非BOSS存活=119 最旧(id=1)已被替换=true` |
| T7d | `spawnBoss` 不写 `bossAlive`（状态耦合） | `场上有 BOSS=true 但 bossSpawned=false bossAlive=false` |
| T8 | 强化印记 Lv1 周期出剑 | `3.6s 后存活 seal=1（间隔 3.4s）` |
| T8b | 印记数量 Lv2 → 3 目标 | `本次生成 seal=3（期望 3）` |
| T8c | 回旋之刃 出程→返程 | `生成=1 初始 phase=0 3s 后进入返程/回收=true` |
| T9 | 命中扣血/击杀加经验 | `击杀=1 经验=4` |
| T10 | 2× 同步加速 | `1× 推进 10.00s / 2× 推进 20.00s（10s 墙钟）` |
| T10b | 掉帧时间失真 | `60fps@1×=1.00 20fps@1×=1.00 12fps@1×=1.00 10fps@1×=0.83 60fps@2×=2.00 30fps@2×=2.00 24fps@2×=2.00 20fps@2×=1.67 15fps@2×=1.25` |
| T15 | 重启朝向背对战场 | `初始 0（方向 (0,1)），指向路径中心需 -2.703rad，偏差 154.9°` |
| T16 | 冰冻停止移动 | `冰冻 0.5s 内位移=0.0000，之后 0.5s 位移=1.4500` |
| T17 | BOSS 抵门不可达 | `路径=44.50 速度=0.12 → 抵门需 370.8s，只剩 300s（BOSS 只走 81%）` |
| T18 | 暴击/攻速数值可复算 | `暴击率(叠20次)=0.47（0.85 钳制永不触发）发射间隔 0.620→0.259` |
| T19 | 满池时 WaveDirector 不崩 | `10s 满池运行后 activeCount=120` |
| T11 | 重燃币 3 枚用完即止 | `初始=3 有效重掷=3 剩余=0` |
| T12 | PathSystem 弧长参数化 | `总长=44.50 起点=(-13,-13) 终点=(9.50,-3) 中点=(0.00,-6.25)` |
| T13 | `resetGameState` 保引用 | `sameRef=true time=0 kills=0 wall=120` |
| T14 | 经验曲线 | `Lv1→2=23 Lv2→3=37 Lv10→11=220 单调=true` |

**两处"实现比 spec 更严"的附带发现（非缺陷，供知悉）**：
1. **暴击率 0.85 的钳制是死代码** —— `crit` maxLevel=6，`0.05 + 6×0.07 = 0.47`，永远摸不到 0.85（T18）。
2. **`EnemySystem.spawnBoss` 不自洽** —— 它发 `bossSpawn` 事件，但 `state.bossSpawned/bossAlive` 是由 `WaveDirector.spawnBoss` 写的（`WaveDirector.ts:87-89`）。正常路径无碍；但 `window.__game.enemies.spawnBoss(...)` 这类调试调用会造出"场上有 BOSS、HUD 却不显示 BOSS 血条/横幅"的错位（T7d）。

---

## 4. 手工验收剧本（可照做）

> **执行前提**：`npm run dev` → 打开 `http://127.0.0.1:5173`，浏览器窗口 ≥1280×720，**保持 1× 倍速**（除 M13 外）。
> **通用工具**：浏览器控制台可用 `window.debugSetTime(s)`、`window.debugSetQuality('low'|'mid'|'high')`、`window.__game`。
> **重要**：`debugFillScreen()` 与 `debugSpawnWave()` 在 **`window.__game`** 下，不是 `window` 直接挂载。
> 每条用例的「失败判定」都以**可观察事实**为准，不用"感觉不对"。

### M01 开局基线
| 项 | 内容 |
|---|---|
| 操作 | 刷新页面，静置 3 秒，不移动鼠标 |
| 预期 | ① 深色地面可见网格纹；② 一条深石色路径从画面左后绕到右侧城门，城门有暖色门洞光；③ 箭塔在画面下方前景，底座圆柱+炮管，炮口有短箭头指引 + 极淡贴地虚线；④ 敌人从路径起点（左后方）陆续走出；⑤ HUD 显示 `守卫 00:00`↑、`境界 1`、`斩敌 0`↑、`修为 0 / 23`、`城墙 120 / 120`、`重燃币 3`、`— fps · N calls`；⑥ 底部提示"移动鼠标 / 手指瞄准 · 箭塔自动射击"在 6 秒内淡出 |
| 失败判定 | 出现下列任一即 FAIL：路径/城门不可见或被裁出画面；HUD 任一项为空白/`NaN`/`undefined`；箭塔不自动开火（3 秒内无箭矢飞出）；6 秒后提示仍在 |

### M02 瞄准跟手
| 项 | 内容 |
|---|---|
| 操作 | 鼠标在地面区域快速画圈，再猛地停住 |
| 预期 | 炮管与"炮口短箭头"**零延迟**跟随光标（无拖尾、无追赶感）；停手即停 |
| 失败判定 | 炮管落后光标 > 1 帧（肉眼可见的"追上去"）；或炮管指向与光标位置方向不符（含 ±90° 级的错误，说明 `atan2(dx,dz)` 参数序写反） |

### M03 击杀 → 升级 → 三选一
| 项 | 内容 |
|---|---|
| 操作 | 持续瞄准敌人所在路径段，等待升级（约 6 杀，预计 15–25 秒） |
| 预期 | ① 升级瞬间画面冻结，弹出"修为精进"面板，3 张卡各带稀有度标签（凡品/珍品/秘品/绝品）、技能名、`新 → 1` 或 `Lv.n → n+1`、描述、`[1][2][3]` 热键；② `境界` 变为 2；③ 面板下方 `重燃币 3` |
| 失败判定 | 不弹面板；卡数 ≠ 3；卡面出现空描述或 `undefined`；升级后面板弹出但画面仍在跑（说明没有真正 pause） |

### M04 热键选择 / 重燃 / 重燃币耗尽
| 项 | 内容 |
|---|---|
| 操作 | ① 按 `2` 选第 2 张；② 下次升级按 `R` 重掷，重复直到重燃币为 0；③ 再看按钮 |
| 预期 | ① 按 `2` 后卡池关闭、该技能出现在底部 `已习` 一览（如"破军之势1"）、`重燃币` 减 1；② 每次 `R` 三张卡整体换新、`重燃币` 递减 `3→2→1→0`；③ 归零后按钮**变灰不可点**，鼠标悬停提示"重燃币已耗尽"，再按 `R` 无反应且数字不再变负 |
| 失败判定 | 热键无效或选错卡；`R` 能重掷到 -1 或负数；重燃币为 0 时按钮仍可点（或点了会换卡但不扣币）；HUD 与面板里的重燃币数字不一致 |

### M05 技能可见性 —— 分裂箭
| 项 | 内容 |
|---|---|
| 操作 | 通过三选一拿到「分裂箭」（可配合 `window.__game` 反复升级直到出现），观察箭塔齐射 |
| 预期 | 单次齐射的箭矢数由 1 变 2（扇形小角度散开，间隔 0.085 rad ≈ 4.9°），视觉上能数出"一簇两支"；HUD `已习` 显示"分裂箭1" |
| 失败判定 | 箭矢数量无变化；或两支完全重叠（角度未生效）；或射出的箭数与 `Lv` 不符 |

### M06 技能可见性 —— 强化印记
| 项 | 内容 |
|---|---|
| 操作 | 拿到「强化印记」，站住不动看 4 秒 |
| 预期 | 每约 **3.4 秒**从箭塔位置射出一发**青蓝色发光、带加色泛光**的剑气，直线飞向场上某个随机敌人（不是朝炮口方向）；命中后续航（高穿透）；HUD 显示"强化印记1" |
| 失败判定 | 4 秒内没有剑气；剑气颜色是普通箭矢的暖黄（说明 kind 传错）；剑气朝炮口方向飞（说明误用了 `towerAngle` 而不是目标点） |

### M07 技能可见性 —— 回旋之刃
| 项 | 内容 |
|---|---|
| 操作 | 拿到「回旋之刃」，把炮口对准敌人密集处，等约 4.6 秒 |
| 预期 | 一柄**橙色扁平细长刃**沿炮口方向飞出约 21 单位（沿途穿透多个敌人，每个掉血一次），到最远点后**掉头飞回箭塔**，靠近塔（<1.6 单位）后消失；飞行中绕自身 Y 轴自转 |
| 失败判定 | 只飞出去不回来（或飞出去直接消失）；不旋转；返程时重新命中同一敌人**被正确允许**（返程会重置命中表，若此时打不中同一敌人也算缺陷） |

### M08 依赖门槛 —— "印记数量强化"未学前不得出现
| 项 | 内容 |
|---|---|
| 操作 | **新开一局**（点"再守一局"或刷新）。在**没有**「强化印记」的情况下，至少经历 8 次升级三选一，每次记录 3 张卡名；可用控制台 `window.__game.state.skillLevels` 核对当前已学 |
| 预期 | 24 张卡里**一次都不出现**「印记数量强化」和「回旋数量强化」；控制台 `window.__game.state.skillLevels` 中没有任何 `seal`/`blade` 时，池里也不应出现对应强化 |
| 失败判定 | 未学「强化印记」就刷出「印记数量强化」（这是 spec §9.1 点名的头号翻车点） |
| 补充（更快） | 控制台直接跑：`__game ? (()=>{const s=__game.state; return Object.keys(s.skillLevels)})() : 0` —— 配合反复重燃币抽样 |

### M09 城墙归零 → 城破结算
| 项 | 内容 |
|---|---|
| 操作 | 一直把炮口指向**远离路径**的方向（例如指向画面右下的空地），让敌人自由抵门；约 20 只普通怪抵门后城墙耗尽 |
| 预期 | ① 每次敌人抵门画面出现红色爆闪粒子、城墙条明显下降、数字递减（普通怪 -6 / 快速 -4 / 精英 -14）；② 归零瞬间弹出结算面板：标题 **"城破"**、副标"城墙耐久耗尽，陈塘关落入妖手"、数据含守卫时长/斩敌数/境界/对敖闰累计伤害（0）/BOSS 是否登场（未及降临）/已习技能；③ 战斗停止，背景仍渲染 |
| 失败判定 | 城墙变负数仍继续；归零不弹结算；标题错成"五刻既满"；结算后敌人仍在移动 |

### M10 BOSS 20:00 登场
| 项 | 内容 |
|---|---|
| 操作 | 新局，控制台执行 `debugSetTime(19*60+55)`（= 1195 秒），**保持 1×**，盯着路径起点 |
| 预期 | 约 **5 秒**（±0.5s）后：① 路径起点出现一个**明显更大的红色多面体**（scale 3.4/3.6/3.4，半径 2.4）；② 起点处爆出大量红色粒子；③ HUD 顶部出现 `敖闰累计伤害 0` 色块；④ 中央偏上出现横幅"敖 闰 降 世 · 其命不损，唯记其伤"；⑤ **普通怪立即停止刷新**（连续观察 10 秒不再有新怪从起点走出） |
| 失败判定 | 5 秒内没有 BOSS；10 秒后仍在刷普通怪；`敖闰累计伤害` 色块不出现；BOSS 体积与普通怪无法区分 |

### M11 BOSS 不停受伤、不消失
| 项 | 内容 |
|---|---|
| 操作 | 把炮口对准 BOSS（它移动极慢，0.12 单位/秒）持续输出 15 秒 |
| 预期 | ① HUD `敖闰累计伤害` 数字**持续增长**（每命中一次就涨）；② BOSS **始终留在场上、体积不变、不消失、不爆死亡粒子**；③ `斩敌` 数**不增加**（BOSS 不计击杀）；④ `境界` 只在正常经验累积（BOSS 不给经验）下推进 |
| 失败判定 | BOSS 掉血后消失（说明走进了 `hp<=0` 分支）；`斩敌` 因打 BOSS 而增长；累计伤害不涨或跳变 |
| 强化验证 | 学到「屠龙之意」后重复本步，累计伤害的单次增幅应约为 1.3 倍（可对比前后 3 秒的增量） |

### M12 25:00 结算
| 项 | 内容 |
|---|---|
| 操作 | 接 M11（或新局 `debugSetTime(19*60+50)` 等 BOSS 出场后再 `debugSetTime(24*60+50)`），**保持 1×** 等约 10 秒 |
| 预期 | 弹出结算：标题 **"五刻既满"**、副标"守卫 25 分钟达成 · 城关未破"、`对敖闰累计伤害` 显示 M11 里累计的数值并高亮（`.hot`）、`BOSS 是否登场` = "20:00 已降临"、`守卫时长` ≈ 25:00 |
| 失败判定 | 到 25:00 不结算；标题错成"城破"/"敖闰破门"；累计伤害显示 0（说明 accumulator 被重置）；守卫时长明显 ≠ 25:00 |

### M13 暂停 / 2× 倍速 / 切后台
| 项 | 内容 |
|---|---|
| 操作 | ① 空格 → 观察 → 空格恢复；② 按 `P` 重复；③ 点 HUD「暂停」按钮；④ 点「1×」按钮切成 2×，观察 20 秒再切回；⑤ 切到别的标签页 10 秒再切回 |
| 预期 | ① 空格/P/按钮三者等效：弹出"暂歇"面板、`守卫` 时间**完全停住**、敌人停止移动、粒子冻在半空；再按恢复且**不补算**停顿期间的时间；② 切 2× 后按钮显示"2×"并高亮，`守卫` 时间流速**肉眼翻倍**，敌人移动、技能周期、粒子动画同步加速；③ 切后台再回来时**自动进入暂停**（不会"回来发现时间已经过了一大截"） |
| 失败判定 | 暂停后时间还在走；恢复瞬间时间突然跳跃（说明没清累加器）；2× 只加速画面不加速逻辑（时间流速不变）或反之；切后台回来未暂停 |
| 记录 | 2× 下盯 `hud-perf` 的 fps 并记下来（对照 §6.1 的桌面 28 / 移动 24 门控）；**同时做 G13 行为判定**：2× 下用秒表对 30 秒墙钟，`守卫` 计时必须走过 **≥58 秒**（理论 60 秒，留读表误差）。**G4 与 G13 必须同时过，不可互相替代。** |

### M14 升级期间不会被时间推进穿透
| 项 | 内容 |
|---|---|
| 操作 | 升级面板弹出后，静置 30 秒（不看，只等），再选卡 |
| 预期 | 面板一直在；`守卫` 时间与城墙耐久**一点没变**；场上敌人原地不动；选卡后战斗从冻结处继续，**没有"时间瞬移"** |
| 失败判定 | 面板停留期间城墙掉血或时间增长；选卡后画面/位置突变 |

### M15 压测前必读 + 压测

> **必读（否则测出来的数不是 120 敌人）**：`debugFillScreen()` 生成的 120 只敌人血量 ×1e6 打不死，它们会**继续沿路径走向城门并逐个抵门消失** → 负载会自己衰减。
>
> 时间窗口比直觉短得多（按 `ENEMY_TYPES` 速度与 `wallDamage` 实算）：
> - **0.89 秒**：第一个敌人（`fast`，剩余 4.79 单位）就已抵门；
> - **3.05 秒**：仅第 20 个抵门时城墙（120）就已归零 → `phase='gameover'` → `stepSimulation` 提前 return（`main.ts:341`）→ **模拟彻底停摆**，此后测到的 fps 是"纯渲染 fps"（200 投射物 × 120 敌人的 O(P×N) 命中检测已停跑），**明显偏乐观**；
> - 全部 120 只若都抵门，累计墙伤 **960**（城墙只有 120），最后一只在 19.9 秒抵门——但那时早已结算，看不到。
>
> **所以"读数要快"是没用的（3 秒内根本读不完 6 个场景），必须先钉住场景**，在控制台依次执行这三行（纯控制台，不改代码）：
> ```js
> __game.debugFillScreen();
> __game.enemies.pool.forEach(e => { if (e.active) e.speed = 0; });  // 敌人原地不动，负载恒定不再衰减
> __game.state.wallDurability = 1e9;                                 // 城墙无限，避免 3 秒后被强制结算冻结模拟
> ```
> 执行后才开始读数，可以测多久都行。**未执行这两行就记录的数字一律作废**（它既不是满负载、也不是活模拟）。
>
> 另外：`debugFillScreen()` **返回值里的 `calls` 是上一帧的陈旧值，不可用**。性能数字一律以 HUD 右下角 `hud-perf`（`NN fps · NN calls`）或下面的采样片段为准。
>
> 采样片段（取 60 帧的 min/max/avg，避免单次读数抖动）：
> ```js
> new Promise(res => { const s = []; let n = 0;
>   (function tick(){ s.push(__game.sceneSetup.getDrawCalls());
>     if (++n < 60) requestAnimationFrame(tick); else res(s); })();
> }).then(s => console.log('calls min/max/avg =',
>   Math.min(...s), Math.max(...s), (s.reduce((a,b)=>a+b,0)/s.length).toFixed(1)));
> ```

> ### ⚠ 注意事项（M15 的头号失败模式）：压测读数必须在 `gameover` 之前完成，否则你测的是空场景 fps
>
> 这不是"顺便提一句"，是**最容易让整张性能表作废的一条**，因为它**不会报错、不会异常、数字看起来还很漂亮**：
>
> 1. 未钉住场景时，**第 20 个敌人抵门（3.05 秒）城墙就归零** → `endGame('wall')` 把 `phase` 设为 `'gameover'`；
> 2. `stepSimulation` 第一行就是 `if (state.phase !== 'playing') return`（`main.ts:341`），于是敌人移动、箭塔射击、投射物飞行、`ProjectileSystem.update` 的 **200 投射物 × 120 敌人 O(P×N) 命中检测全部停止**；
> 3. 但 `render()` 照跑、`syncInstances()` 照跑，画面**看起来仍然是满屏敌人 + 200 发投射物**，`draw calls` 也仍然 ≈39；
> 4. 结果：**calls 全对，fps 却虚高**——你测到的是"只看不跑"的渲染帧率，把逻辑开销（也就是真实工况里最贵的那一半）整段漏掉了。
>
> **判定方法**（读数前先自检，三条任一不满足即作废）：
> - 控制台 `__game.state.phase` 必须仍为 `'playing'`；
> - 控制台 `__game.enemies.activeCount` 必须仍为 **120**（若已低于 120，说明敌人正在抵门消失，负载在衰减）；
> - 城墙耐久未被扣到 0（钉住场景后它应恒为 `1e9`）。
>
> 另：全部 120 只若都抵门，累计墙伤是 **960**，而城墙只有 **120**——即**只要不钉住，压测必然在 3 秒内进入 gameover**，压根撑不到"20 秒采样窗口"。这也是为什么钉住场景（`e.speed = 0` + `wallDurability = 1e9`）是**唯一可行的办法**，而不是"读快一点"。

| 项 | 内容 |
|---|---|
| 操作 | 1× 倍速 → 执行上面三行 → **先自检三条（`phase==='playing'` / `activeCount===120` / 城墙=1e9）** → 用采样片段读 calls，读 HUD 读 fps，连读 3 次（间隔 2 秒） |
| 预期 | ① 屏幕上 120 个敌人沿路径 90% 长度均匀铺开（能数得清，不是一团色块），三类敌人混排；② 200 发投射物沿当前朝向铺成一列停在空中；③ HUD `calls` **≤ 40**（预计 37–40）；④ 桌面 1× fps **≥ 55** |
| 失败判定 | `calls` > 40（超出 spec §6 硬上限，属 FAIL）；**读数时 `phase !== 'playing'` 或 `activeCount < 120`（→ 该次读数作废，不是 FAIL）**；桌面 1× fps < 40；桌面 2× fps < 28；移动 1× fps < 28；移动 2× fps < 24；敌人叠成一团/大量消失（说明 InstancedMesh 容量或槽位逻辑有问题）；控制台报错 |
| fps 门控（三层，**已与 RELEASE_CHECKLIST 对齐，经 team-lead 裁决**） | **① 发布门控（Blocker）**：桌面 1× **<40fps** 或 2× **<28fps** 阻断；移动 1× **<28fps** 或 2× **<24fps** 阻断。<br>**② 目标值（拦截可豁免）**：桌面 1× ≥55（spec §7 阶段4 原文）、移动中档 ≥40（团队自定，**spec 从未定义移动端指标**）。<br>**③ 物理边界（非门控，不用于放行判定）**：由 `GameLoop` 单帧 5 步上限反推——**1× 低于 12fps、2× 低于 24fps 时模拟开始静默丢时间**（T10b 实测 20fps@2× 只推进 1.67s/墙钟秒）。<br>门控 ② 的 2× 数值已与物理边界 24fps 对齐，**不存在"门控通过但计时已失真"的区间**。**G4 与 G13 必须同时过，不可互相替代。** |
| ⚠ 引用业绩数字时的诚实标注 | 技术线当前**唯一存在的压测数字**是「**每帧 CPU 2.39ms**」，它来自**手动调用 `sync + render` 计时**（当时处于后台标签，`requestAnimationFrame` 已被浏览器暂停，故不是 rAF fps）。<br>**该数字不可换算成 fps、也不可用于判定上表任何 fps 门**——理由：① 它只含 CPU 侧提交耗时，**不含 GPU 执行、present 与合成器开销**；② 后台标签下 rAF 被节流/暂停，采样条件与真实游玩不同；③ 用 `1/2.39ms ≈ 418fps` 推算会得到严重高估的结论。<br>如需在发布文档引用，必须原样写「**每帧 CPU 2.39ms，非 rAF 实测**」，并注明**不能代替 fps 门控实测**。 |
| 必填记录表 | 请把实测值填进下表，这是放行评审要看的证据 |

| 场景 | fps | calls（min/max/avg） | 是否已钉住场景 | 读数时 phase / activeCount | 备注 |
|---|---|---|---|---|---|
| 开局（0 敌人） | | | — | | bloom 开，仅箭塔+路径；`primcount===0` 不产生 call，故应明显低于 39 |
| 常规（约 40 敌人 + 箭矢） | | | — | | |
| 压测（120 敌 + 200 投射物）第 1 次 | | | 是/否 | 必须 playing / 120 | 1×；未钉住或 phase 不对 → 作废重测 |
| 压测 第 2 次 | | | 是/否 | 必须 playing / 120 | |
| 压测，`debugSetQuality('low')` 后 | | | 是/否 | 必须 playing / 120 | bloom 关，calls 应比 high 少**约 17**（这是"档位真的生效"的硬指标，比 fps 更可靠） |
| 压测 + 2× | | | 是/否 | 必须 playing / 120 | 桌面 **必须 ≥28fps**、移动 **≥24fps**；且必须同时过 G13（守卫计时走过 ≥58s） |

> **注**：上表「fps」列必须是 `hud-perf` 里 rAF 实测的帧率。技术线那个**每帧 CPU 2.39ms**（手动 `sync+render` 计时，后台标签 rAF 已暂停）**不能填进这一列**——见本节"引用业绩数字时的诚实标注"。

### M15b draw calls 差值归因（让这个数字可解释）
只记一个总数无法定位问题。按下表做**差值**核对。

**关键不变量**：`UnrealBloomPass` 的 draw call 数是**恒定的 17**（高光 1 + 5 级 ×2 模糊 10 + 合成 5 + 拷贝 1），与场景内容无关。所以 `high` 与 `low` 的差值**必须恰好是 17**。凡不是 17，就说明这两次采样**不是在同一个场景下取的**——这是判断数据可信度最快的一把尺子。

| 步骤 | 推导 calls | 实际取得 | 差值 | 说明 |
|---|---|---|---|---|
| `low` + 空场 | 13 | 待测 | — | 场景 22 减去空 InstancedMesh（9 个）与 bloom（17） |
| `high` + 空场 | 30 | 待测 | **+17** | 必须恰好 +17 |
| `high` + `debugFillScreen()` + 钉住 | **37** | **37** ✅ | **+7** | 场景由 13 增到 20：敌人 **4**（boss 网格空）、投射物 **2**（无 blade）、粒子 **1**；即 +7 |
| 同上 + `low` | **20** | **23** ❓ | **−17** | 实测只降 14，**不符**，见下 |

> ⚠ **实测数据的一处不自洽（已复核，非笔误）**：技术线报 **high 37 / low 23**，差 **14**，而 bloom 恒为 **17**。同时 `37 − 17 = 20`，与上表推导的 `debugFillScreen` 场景值 **20** 完全吻合——**说明 high 的 37 是可信的，而 low 的 23 高了 3，且方向不对（low 只会 ≤ high 的场景值）**。最可能的解释：两次采样不在同一场景（例如 low 那次场上多了 BOSS、或已学回旋之刃使 blade 网格非空；也可能不是压测场景而是常态游玩）。**结论：`calls ≤ 40` 这一门由 high=37 判定为通过；low=23 需在钉住场景下重测一次**，重测前不要把 23 当作"low 档收益"的证据。

> `renderer.info.autoReset=false` 且每帧手动 `info.reset()`（`SceneSetup.ts:121,436`），所以 HUD 拿到的是**当前帧所有 pass 的累加值**，这个口径是对的，可以信任——故上述差值法有效。

> `renderer.info.autoReset=false` 且每帧手动 `info.reset()`（`SceneSetup.ts:121,436`），所以 HUD 拿到的是**当前帧所有 pass 的累加值**，这个口径是对的，可以信任。

### M16 压测后收尾
| 项 | 内容 |
|---|---|
| 操作 | 压测局结束后点"再守一局" |
| 预期 | 敌人/投射物/粒子全部清空，时间归零，城墙回 120，重燃币回 3，已习技能清空，质量档位**保持**你切过的值 |
| 失败判定 | 残留敌人或投射物；时间不归零；质量档位被重置（说明 `restart` 里的 quality 保存失效） |
| 已知缺陷 | **本条预期中的"箭塔朝向"会失败**：重启后炮口指向 +Z（背对战场），必须先把鼠标移进战场才恢复。这是 #39，已在缺陷清单，不作为本条的判负条件，但必须**确认现象一致**（如果重启后朝向是对的，说明 #39 已被修掉，请更新本计划） |

### M17 移动端 —— 触摸瞄准
| 项 | 内容 |
|---|---|
| 操作 | 手机/平板打开同一页面（局域网 IP + `--host`，或部署后打开）。单指按住屏幕并拖动 |
| 预期 | 按住即开始瞄准，拖动时炮管跟手；松开停止瞄准（不会继续跟随）；页面**不滚动、不缩放**（`touch-action: none` + `user-scalable=no` 生效） |
| 失败判定 | 拖动无反应；单指拖动触发页面滚动/橡皮筋；双指缩放生效（说明 viewport 配置失效） |

### M18 移动端 —— 像素比与质量档位
| 项 | 内容 |
|---|---|
| 操作 | 控制台 `__game.sceneSetup.getPixelRatio()`；再 `debugSetQuality('low')` → `'mid'` → `'high'` |
| 预期 | ① 像素比 = `min(devicePixelRatio, 1.5)`（高分屏手机上恒为 1.5）；② `low`：bloom 关闭（门洞光/粒子不再泛光），粒子数量肉眼变少（scale 0.3），`calls` 明显下降；③ `mid`：bloom 回来，粒子约为 high 的 60%；④ 三档切换不黑屏、不报错 |
| 失败判定 | 像素比 > 1.5；`low` 下仍有泛光；切档后画面卡死或 `calls` 不降；控制台报 WebGL 错误 |

### M19 暂停按钮不会顺带改朝向（边角）
| 项 | 内容 |
|---|---|
| 操作 | 把炮口对准画面左侧的敌人，然后点右上角「暂停」按钮 |
| 预期 | 进入暂停；炮管**保持原方向**（不应指向右上角按钮所在的画面位置） |
| 已知缺陷 | 现状会**失败**：`pointerdown` 监听挂在 `window` 上，未过滤 UI 元素，点按钮会把 `towerAngle` 重算到按钮位置（`main.ts:240-247`）。恢复后炮管会突然甩向屏幕右上。列为 Minor，见 §5.6 |

### M20 10 分钟稳定性（长跑）
| 项 | 内容 |
|---|---|
| 操作 | 正常游玩到 `守卫` 约 10:00（可用 2× 缩短墙钟时间），期间不做压测 |
| 预期 | ① 无异常弹窗/控制台报错；② `hud-perf` 的 fps 不随时间单调下降（排除粒子/投射物泄漏）；③ Chrome 任务管理器里 JS 堆内存**稳定在 ±20% 区间**，不持续爬升；④ 敌人波次强度按曲线上升（血量/速度/每批数量） |
| 失败判定 | fps 随时间崩到 30 以下（指向池泄漏或 `hitIds` 累积）；堆内存单调上升（指向每帧分配）；出现 "Invalid array length" / 大量 GC 卡顿 |

### M21 WebGL2 能力准入（上线前必测，对应 §5.10）

| 项 | 内容 |
|---|---|
| 操作 | 在**每个目标机型**上打开页面。若白屏，开控制台看是否有 `THREE.WebGLRenderer: Error creating WebGL context.`；再执行 `document.createElement('canvas').getContext('webgl2')` |
| 预期 | `getContext('webgl2')` 返回非 null，页面正常渲染，无该报错 |
| 失败判定 | 返回 null，或控制台出现上述错误 → 该机型**不可发布**（G12 Blocker），或必须先落实 §5.10 的白屏降级文案 |
| 附带确认 | `__game.sceneSetup.getPixelRatio()` 应为 `min(devicePixelRatio, 1.5)`；若该机型 WebGL2 可用但画面全黑，多半是 half-float color buffer 不受支持，请连 `EffectComposer` 一起记录 |

---

## 5. 已知风险与建议（按优先级）

### 5.1 【P1 · 最值得担心】低帧率下"守卫 25 分钟"会静默跑不满

**文件与行为**：`src/core/GameLoop.ts:79-85`
```ts
while (this.accumulator >= fixedDt && steps < maxSubSteps) { … steps++; }
if (steps === maxSubSteps) this.accumulator = 0;   // ← 追不上就丢弃积压
```
`maxSubSteps = 5`、`fixedDt = 1/60`（`balance.ts:34-37`），即**单帧最多推进 0.0833s 模拟时间**。一旦 `rawDt × timeScale` 超过这个数，超出部分被**无提示地丢掉**。

**量化（T10b 实测模拟秒/墙钟秒）**：

| 帧率 | 1× | 2× |
|---|---|---|
| 60 fps | 1.00 | 2.00 |
| 30 fps | 1.00 | 2.00 |
| 24 fps | 1.00 | 2.00 |
| 20 fps | 1.00 | **1.67** |
| 15 fps | 1.00 | **1.25** |
| 12 fps | 1.00 | — |
| 10 fps | **0.83** | — |

**为什么这是最危险的**：
1. spec §2.2 把「20 分钟 BOSS / 25 分钟强制结算 / 守卫时长计分」当作硬规则，而这些判定**只读 `state.time`**（`WaveDirector.ts:39,46`），不读墙钟。模拟时间慢于墙钟 → 玩家实际要**坐更久**才等到结算，"守卫时长"作为成绩也失去了跨设备可比性。
2. 它**完全静默**：没有告警、HUD 上看到的时间就是慢的，测试者只会觉得"怎么打了这么久"。
3. `maxSubSteps` 的本意是防"死亡螺旋"（注释也是这么写的），但在**固定时长挑战**玩法里，正确做法是"让时间照走，只损失精度"而不是"丢弃时间"。

**建议（任选其一，都只需改 `GameLoop`）**：
- 最小改动：把 `if (steps === maxSubSteps) this.accumulator = 0;` 改成 `if (steps === maxSubSteps) this.accumulator = Math.min(this.accumulator, fixedDt);`（保留 1 步残余，不丢时间）。
- 更稳：把 `maxSubSteps` 提到 8–10，并在 `getTimeScale()===2` 时给更大的上限（2× 需要 2 倍的步数预算）。
- 或者：`state.time` 直接由墙钟累加（与模拟步长解耦），BOSS/结算判定改读墙钟时间——代价是"2× 下时间也翻倍"要另行处理。

**验收方式**：M13 里把窗口压到 20fps 左右（开 DevTools CPU 6× 降速），在 2× 下用秒表对 `守卫` 计时 30 秒，看它是否只走了约 50 秒而不是 60 秒。该行为判定已定为 **G13（阻断级）**：2× 下 30 秒墙钟，`守卫` 必须走过 **≥58 秒**。

> **口径说明**：上表 24fps / 12fps 是**丢时间的物理边界**（本节的推导结果），不是发布判定线。发布门控见 **§6.1**（桌面 1×≥40 / 2×≥28，移动 1×≥28 / **2×≥24**），其 2× 数值已与物理边界 24fps **对齐**，故不存在"门控通过但计时已失真"的区间。

### 5.2 【P1】仓库零测试资产，回归全靠人肉

`package.json` 无 `test` 脚本，无 `tests/`。本次 31 例自动化验证是**仓库外的一次性脚本**（附录 B），不进 CI 就守不住下一次改动。
**建议**：
- 新增 `tests/logic/` + `vitest`（唯一需要新增的 devDependency），把附录 B 的 31 例整理成正式用例，`npm test` 接入。
- 优先保住这 6 条"易翻车点"回归：BOSS 不改 hp（T1）、BOSS 抵门判负（T2）、20:00 停刷（T4）、25:00 结算（T4b）、依赖门槛（T5/T5c）、容量语义（T7/T7b）。
- 逻辑层零 three 依赖使这件事成本极低——不需要 headless WebGL。

### 5.3 【P2·已降级】draw call 预算：实测 37/40 通过，但有一处数据不自洽需复核

**已取得实测**：技术线报 `high 37 / low 23`（`debugFillScreen` 压测）。high 的 37 与本文推导 **完全吻合**：

```
场景 20 = 地面1 + 城门2 + 路径3 + 箭塔7 + 敌人4〔boss 网格空，不产生 call〕+ 投射物2〔无 blade〕+ 粒子1
bloom 17 = 高光1 + 5级×2模糊10 + 合成5 + 拷贝1
合计 37  ← 与实测一致
```

所以 **`calls ≤ 40` 这门判定为通过，余量 3**。原先"只剩 1 个余量"的担忧解除，本条由 P1 降为 P2。

**但 `low 23` 对不上，必须重测**：bloom 是恒定的 17 个 draw call，`37 − 23 = 14 ≠ 17`；且 `37 − 17 = 20` 正好等于上表的场景值，说明 **low 那次多算了 3 个**。最可能是两次采样不在同一场景（BOSS 在场 / 已学回旋之刃使 blade 网格非空 / 或根本不是压测场景）。**重测前不得把 23 当作"low 档省了多少"的证据。**

**另一处仍需澄清的测量口径**：`SceneSetup.ts:402` 把**整条后处理链**降到 1/2 分辨率，所以任何 fps 数字都是在 **1/4 像素量**下取得的，不能直接等同于"渲染尺寸下的 fps"。性能结论里必须固定写明这一点，否则跨版本比对会失真。

**建议**：
- 用 M15b 的**"bloom 差值必须恰好 17"**作为数据可信度的快速自检；凡差值不是 17，两次采样即不同场景，直接作废重测。
- 若将来 `calls` 真的触到 40，第一个该动的是把箭塔 7 个 mesh 合并（`mergeGeometries` 已在城门上用过，照抄可省 4–5 个 call）。

### 5.4 【P2】BOSS 抵门判负在默认参数下是死路径

`T17`：BOSS 需 370.8s 才走到城门，而 20:00→25:00 只有 300s，BOSS 最多走 81%。所以 spec §5.4「BOSS 抵达城门仍为失败」这条需求**在正常游玩中永远无法被观察到**，只能靠调试手段（把 `dist` 设到终点）验证。
**建议**：接受现状（作为安全网保留，注释已说明）；但**验收报告里必须写明"该分支由单元测试覆盖、非手工可达"**，否则会有人拿 M12 说"没验证过 BOSS 破门"。若产品希望 BOSS 成为真实威胁，需要同步调整 `bossAt`/`forceEndAt`/BOSS 速度三者关系——这属于数值设计，交文策渊。

### 5.5 【P2】`EnemySystem.spawnBoss` 与 `state` 的耦合

`spawnBoss` 发 `bossSpawn` 事件，但 `bossSpawned/bossAlive` 由 `WaveDirector` 写（`T7d` 证实）。目前正常路径无碍，但 `window.__game` 把 `enemies` 暴露给了调试/后续开发，任何"直接 spawn 一个 BOSS"的调用都会造成 HUD 与真实状态不一致。
**建议**：把 `state.bossSpawned/bossAlive/bossDamageAccumulator = 0` 的赋值移进 `EnemySystem.spawnBoss`（它已经持有 `state` 吗？—— 没有，需要把 `state` 传进去或用事件在 main 里统一处理）。最小改法：在 `main.ts` 订阅 `bossSpawn` 时同步置位，让"事件即真相"。

### 5.6 【P2】UI 点击会顺带重算炮口朝向

`main.ts:240-247` 的 `pointerdown` 挂在 `window` 上，没有排除 `.hud-btn` / `.card` / `.overlay`。点「暂停」「1×」或技能卡时，`aimAt` 会按按钮所在的屏幕坐标重新 raycast 地面，导致炮管甩向战场边缘，恢复后需要重新瞄准（M19）。
**建议**：`if ((e.target as HTMLElement).closest('.hud, .overlay')) return;` 一行即可。

### 5.7 【P2】"再守一局"后炮塔背对战场（#39）

`createGameState()` 的 `towerAngle=0` 与 `boot()` 里的补救逻辑（`main.ts:491`）不对称。最小改法：把 `main.ts:490-492` 的三行抽成 `function aimAtPathCenter()`，在 `restart()` 末尾也调一次；或者让 `createGameState` 直接算出朝向（但它不能依赖 `PathSystem`…那就抽常量）。

### 5.8 【P3】BOSS 横幅永久占据画面上部 16%

`HUD.ts:68` 用 `!state.bossAlive` 控制显隐，而 `bossAlive` 从登场一直为 `true` 到结算，所以横幅在 BOSS 阶段**全程不消失**。它位于 `top:16%`、横跨屏幕、带渐变底（`style.css:214-226`），而敌人在路径远端的投影正好落在画面上半区。**存在遮挡 BOSS 阶段敌人的风险**。
**建议**：加 4 秒自动淡出（复用 `.fade` 类），或改成贴顶 6% 高的细条。M10 执行时请顺带确认遮挡是否真的影响判断。

### 5.9 【P3】其他值得记录的小项

| 项 | 说明 | 建议 |
|---|---|---|
| 暴击 0.85 钳制是死代码 | `crit` maxLevel=6 → 上限 0.47（T18） | 无害；若想把暴击做成流派，需提高 maxLevel 或加大每级增量 |
| `fast` 敌人渲染槽溢出语义 | `EnemyRenderer.ts:133` 的 `slot % cap` 实际恒等于 0，与注释"复用最旧索引"不符 | 改成 `slot = slot % cap` 前先 `this.counters[ti]` 自增，或按 `serial` 选最旧 |
| `bus.on('restart', restart)` 无人触发 | `main.ts:334` 是死代码 | 删除或在 `gameOverUI` 里改走事件 |
| 每帧事件对象分配 | `DamageSystem.ts:52-53,69` 每次命中都 `new` 一个字面量对象 | 命中量大时有 GC 压力；可改为复用单例 payload 或直传参数 |
| `MAX_HITS_PER_PROJECTILE = 12` | 穿透 >12 时 `markHit` 静默丢弃，`alreadyHit` 会误判 | 当前 pierce 上限（blade 12）刚好卡在边界，注意别再加 |
| `hud-tip` 注释与实现不符 | 注释说"至少瞄准一次后也淡出"，实现只看 6 秒 | 无害 |
| JS 体积 616.84 kB（gzip 158 kB） | three.js 占绝大部分 | 移动端首屏建议加 `modulepreload` 或按需分包 |

### 5.10 【P1·上线前必须确认】硬依赖 WebGL2，且失败时是白屏无提示

**代码事实**（不是推测，已核到 three 源码）：

- `three@0.187.0` **只创建 `webgl2` 上下文，没有 WebGL1 回退**：
  ```js
  // node_modules/three/build/three.module.js:16234
  const contextName = 'webgl2';
  _gl = getContext( contextName, contextAttributes );
  if ( _gl === null ) throw new Error( 'THREE.WebGLRenderer: Error creating WebGL context.' );
  ```
  （three 自 r163 起移除 WebGL1 支持。）
- `EffectComposer` 与 `UnrealBloomPass` 的渲染目标全部是 `HalfFloatType`
  （`EffectComposer.js:69`、`UnrealBloomPass.js:105,111,118`），
  即额外需要 `EXT_color_buffer_half_float` / `EXT_color_buffer_float`。
- `SceneSetup` 的 `new THREE.WebGLRenderer(...)`（`SceneSetup.ts:106-112`）与 `boot()`（`main.ts:74`）
  **都没有 try/catch**，也没有 `webglcontextcreationerror` 的用户可见兜底。

**后果**：在不满足上述条件的设备/内核上（老旧 Android WebView、iOS < 15、部分 App 内置浏览器、被裁剪的 WebView 或禁用硬件加速的桌面浏览器），页面会是**纯深色空白 + 控制台一条 `Error creating WebGL context.`**，玩家看到的是"打不开"，不是"不支持"。

**建议（按成本从低到高）**：
1. 最低成本：在 `boot()` 外层包 `try/catch`，失败时往 `#app` 里塞一段静态降级文案（"当前浏览器不支持 WebGL2，请升级系统浏览器"）。
2. 上线前置：把「WebGL2 + half-float color buffer」列入 RELEASE_CHECKLIST 的设备准入条件，并对目标机型抽测（见 §4 的 M21）。
3. 如必须覆盖老设备，只能降 three 版本到 r162 并改回 WebGL1 路径 —— 代价较大，需产品决策。

对应的手工验收项见 **§4 的 M21**。

---

## 6. 放行建议

### 6.1 发布门控口径（三层，已与 `RELEASE_CHECKLIST.md` §4.3 对齐，最终由 team-lead 裁定）

**第 1 层 · 物理边界（不是门控，不用于放行判定）**

| 边界 | 后果 |
|---|---|
| 1× < 12fps / 2× < 24fps | `GameLoop` 单帧 5 步上限反推：**守卫计时必然失真**（T10b 实测 20fps@2× 只推进 1.67s/墙钟秒）→ 由 G13 兜住 |

> 24/12 只说明"程序没崩、时间还没开始丢"，**不是发布标准**。别拿它当放行线。

**第 2 层 · 硬地板 = 真正的门控（Blocker）**

| 门 | 判定 | 依据 |
|---|---|---|
| draw calls（压测，钉住场景） | ≤ 40　**实测 high 37 ✅** | spec §6 硬上限（推导值 37 与实测吻合，见 M15b）；low 侧 23 待重测 |
| 桌面 fps | 1× ≥40 / 2× ≥28 | 团队判定：低于 40 "跟手瞄准"核心手感失效 |
| 移动 fps | 1× ≥28 / 2× ≥24 | 同上；**spec 从未定义移动端指标，属团队自定** |
| **守卫计时失真（G13）** | **2× 下秒表 30 秒墙钟，`守卫` 计时必须走过 ≥58 秒** | 测症状而非病因：任何掉帧都会让 `state.time` 慢于墙钟，而它是 20:00 BOSS / 25:00 结算 / 守卫时长成绩的唯一依据 → 规则不成立 |
| WebGL2 准入（M21） | `getContext('webgl2')` 非 null | §5.10 |

**第 3 层 · 目标值（拦截可豁免）**

| 目标 | 数值 | 依据 |
|---|---|---|
| 桌面 1× | ≥ 55 | spec §7 阶段4 原文 |
| 移动中档 | ≥ 40 | 团队目标（非 spec） |

> **G4 与 G13 必须同时过，不可互相替代。**

| 场景 | 建议 |
|---|---|
| 内部试玩 / demo | **可放行**。核心玩法闭环、BOSS 语义、技能门槛、容量语义均已机证通过 |
| 对外发布 / 挂网 | **带条件放行**。需先完成：① **M15 + M15b**（先钉住场景、读数前自检 `phase==='playing'` 且 `activeCount===120`，否则数字作废）确认第 2 层的 **5 个门**；② §5.1 的时间失真做出处置决策（已由 G13 兜底，但需书面确认）；③ 至少把 §5.2 的 6 条易翻车点回归用例落进仓库；④ §5.10 的 WebGL2 准入抽测（M21）+ 白屏降级文案 |
| 我这一轮的独立判定 | **CONCERNS** |

> 补充一：本报告**不含任何浏览器实测性能数据**。所有 fps / draw calls 数字都是静态清点或源码推导，作者无浏览器环境，未跑过一帧 WebGL。发布文档中若需引用性能数字，必须以 M15 表格的真机实测为准，**不可引用本报告的估值**。

> 补充二（诚实标注）：技术线当前**唯一存在的压测数字**是「**每帧 CPU 2.39ms**」，它来自**手动调用 `sync + render` 计时**，且当时处于**后台标签**（`requestAnimationFrame` 已被浏览器暂停，故不是 rAF fps）。<br>**它不能换算成 fps、也不能用于判定本表任何 fps 门**：① 只含 CPU 侧提交耗时，不含 GPU 执行 / present / 合成器开销；② 后台标签的 rAF 被节流，采样条件与真实游玩不同；③ 用 `1 / 2.39ms ≈ 418fps` 推算会得出严重高估的结论。<br>如需引用必须原样写「**每帧 CPU 2.39ms，非 rAF 实测**」，并注明**不能代替 fps 门控实测**。**因此第 2 层的桌面 / 移动 fps 两个门，到目前为止仍未取得合格证据。**

**不可由我（QA）单独关闭的门**：draw calls 39/40 的余量是否接受、Bloom 参数偏离 spec 是否可接受、6 关进度是否砍掉、目标机型的 WebGL2 覆盖范围、fps 门控数值本身——这些需要产品/主理人裁决，我提供判定依据与推导，不代替拍板。

---

## 附录 A：spec 内部矛盾清单（需产品裁决，非实现缺陷）

| # | 矛盾点 | 冲突条款 | 实现选择 |
|---|---|---|---|
| A1 | 容量数字 | §5.2「普通敌人 200 / 投射物 300」 vs §6「同时存活敌人 120 / 投射物 200」 | 取 §6（120/200） |
| A2 | 关卡结构 | §2.2「6 关 + 第 7 关无尽」 vs §2.4「明确不做关卡选择」 vs §7（阶段 0–5 无关卡系统） | 只做无尽关 |
| A3 | 单发伤害 | §2.3 A 类含「单发伤害」 vs §5.3 最小技能集（10 个）不含 | 改为每级 +7% 自动成长 |
| A4 | 假阴影 | §4.3「InstancedMesh 暗色 CircleGeometry 假阴影」 vs 实际视觉需求（敌人要从深色路面分离） | 改为加色光环 |
| A5 | 相机 | §4.1 固定 offset `(0,18,14)` vs 竖屏不裁切 | 改为包围盒自适应（FOV/near/far 仍守 spec） |

## 附录 B：自动化逻辑验证脚本（`harness.cjs`，31 例）

> 放到 `$TEMP/ctg-qa/harness.cjs`，与编译产物目录 `js/` 同级即可运行（编译命令见 §3）。
> 已在仓库外执行通过：`TOTAL 31/31 PASS`。

```js
/* QA headless logic harness — 守卫陈塘关 (CTG-QA-001)
 * 只用编译后的纯逻辑层（config/core/simulation），不触碰 three/DOM。
 */
const path = require('path');
const J = (p) => require(path.join(__dirname, 'js', p));

const { BALANCE, PATH_WAYPOINTS, TOWER_POSITION, xpToNextLevel } = J('config/balance');
const { ENEMY_TYPES } = J('config/enemies');
const { SKILLS, availableSkills, rollCards, applySkill, skillLevel } = J('config/skills');
const { EventBus } = J('core/EventBus');
const { createGameState, resetGameState } = J('core/GameState');
const { Rng } = J('core/Rng');
const { PathSystem } = J('simulation/PathSystem');
const { EnemySystem } = J('simulation/EnemySystem');
const { DamageSystem } = J('simulation/DamageSystem');
const { ProjectileSystem } = J('simulation/ProjectileSystem');
const { SkillSystem } = J('simulation/SkillSystem');
const { WaveDirector } = J('simulation/WaveDirector');

const results = [];
function check(id, title, fn) {
  let ok, detail;
  try { const r = fn(); ok = r.ok; detail = r.detail; }
  catch (e) { ok = false; detail = 'THROW: ' + e.message; }
  results.push({ id, title, ok, detail });
}

function makeWorld(seed = 12345) {
  const state = createGameState();
  const bus = new EventBus();
  const rng = new Rng(seed);
  const path = new PathSystem(PATH_WAYPOINTS);
  const enemies = new EnemySystem(path, bus);
  const damage = new DamageSystem(state, enemies, bus, rng);
  const projectiles = new ProjectileSystem(damage, bus);
  const skillSystem = new SkillSystem(rng);
  const waveDirector = new WaveDirector(enemies, bus, rng);
  const events = [];
  for (const ev of ['bossSpawn', 'bossDamage', 'gameOver', 'wallHit', 'enemyKilled']) {
    bus.on(ev, (p) => events.push({ ev, p }));
  }
  return { state, bus, rng, path, enemies, damage, projectiles, skillSystem, waveDirector, events };
}

// T1 BOSS 伤害语义（spec 5.4）
check('T1', 'BOSS 受伤：hp 不变 / 不触发 kill / 累计伤害 × bossDamageMultiplier / 不加经验', () => {
  const w = makeWorld();
  const boss = w.enemies.spawnBoss(ENEMY_TYPES.boss, 1, 1);
  const hp0 = boss.hp, maxHp0 = boss.maxHp, xp0 = w.state.xp, kills0 = w.state.kills;
  w.state.stats.critChance = 0;
  w.state.stats.bossDamageMultiplier = 2.5;
  const base = 100;
  const out = w.damage.hit(boss, base);
  return {
    ok: boss.hp === hp0 && boss.maxHp === maxHp0 && boss.active === true
      && w.state.kills === kills0 && w.state.xp === xp0
      && Math.abs(w.state.bossDamageAccumulator - base * 2.5) < 1e-9
      && Math.abs(out - base * 2.5) < 1e-9,
    detail: `hp ${hp0}->${boss.hp} active=${boss.active} kills ${kills0}->${w.state.kills} `
      + `xp ${xp0}->${w.state.xp} acc=${w.state.bossDamageAccumulator} (expect ${base * 2.5})`,
  };
});

// T1b 连打 1000 次 BOSS 仍不死
check('T1b', 'BOSS 承受 1000 次命中后仍存活、不产生 enemyKilled 事件', () => {
  const w = makeWorld();
  const boss = w.enemies.spawnBoss(ENEMY_TYPES.boss, 1, 1);
  w.state.bossSpawned = true; w.state.bossAlive = true;
  for (let i = 0; i < 1000; i++) w.damage.hit(boss, 9999);
  const killed = w.events.filter((e) => e.ev === 'enemyKilled').length;
  return {
    ok: boss.active && w.state.bossAlive && killed === 0 && w.state.kills === 0,
    detail: `active=${boss.active} bossAlive=${w.state.bossAlive} enemyKilled=${killed} kills=${w.state.kills}`,
  };
});

// T2 BOSS 抵门 -> 失败 'boss'
check('T2', 'BOSS 抵门直接判负（reason=boss，wall=0），不走普通扣耐久', () => {
  const w = makeWorld();
  const boss = w.enemies.spawnBoss(ENEMY_TYPES.boss, 1, 1);
  boss.dist = w.path.getTotalLength() + 1;
  w.enemies.update(1 / 60, w.state);
  const go = w.events.find((e) => e.ev === 'gameOver');
  return {
    ok: go && go.p.reason === 'boss' && w.state.bossAlive === false && w.state.wallDurability === 0,
    detail: `reason=${go && go.p.reason} bossAlive=${w.state.bossAlive} wall=${w.state.wallDurability}`,
  };
});

// T3 城墙归零 -> 'wall'
check('T3', '普通敌人抵门扣耐久，归零判负 reason=wall', () => {
  const w = makeWorld();
  w.state.wallDurability = 5;
  const e = w.enemies.spawn(ENEMY_TYPES.normal, 1, 1);
  e.dist = w.path.getTotalLength() + 1;
  w.enemies.update(1 / 60, w.state);
  const go = w.events.find((x) => x.ev === 'gameOver');
  return {
    ok: go && go.p.reason === 'wall' && w.state.wallDurability === 0,
    detail: `reason=${go && go.p.reason} wall=${w.state.wallDurability}`,
  };
});

// T4 WaveDirector 20:00 / 25:00
check('T4', '19:59 无 BOSS；20:00 生成 BOSS 且此后不再刷普通怪', () => {
  const w = makeWorld();
  w.state.time = 20 * 60 - 0.5;
  w.waveDirector.update(1 / 60, w.state);
  const beforeBoss = w.state.bossSpawned;
  w.state.time = 20 * 60 + 0.01;
  w.waveDirector.update(1 / 60, w.state);
  const afterBoss = w.state.bossSpawned;
  w.enemies.clear();
  const base = w.enemies.activeCount;
  for (let i = 0; i < 600; i++) {
    w.state.time += 1 / 60;
    w.waveDirector.update(1 / 60, w.state);
  }
  return {
    ok: beforeBoss === false && afterBoss === true && base === 0 && w.enemies.activeCount === 0,
    detail: `19:59 bossSpawned=${beforeBoss} / 20:00 bossSpawned=${afterBoss} / 清空后 10s 新刷=${w.enemies.activeCount}`,
  };
});

check('T4b', '25:00 强制结算 reason=time（timeScale 无关，纯按 state.time）', () => {
  const w = makeWorld();
  w.state.time = 25 * 60 - 0.001;
  w.state.time += 1 / 60;
  w.waveDirector.update(1 / 60, w.state);
  const go = w.events.find((e) => e.ev === 'gameOver');
  return { ok: go && go.p.reason === 'time', detail: `reason=${go && go.p.reason} time=${w.state.time.toFixed(3)}` };
});

check('T4c', 'debugSetTime 语义：写 state.time + waveDirector.reset() 后，下一帧立即补算 BOSS', () => {
  const w = makeWorld();
  const debugSetTime = (s) => { w.state.time = Math.max(0, s); w.waveDirector.reset(); };
  debugSetTime(19 * 60 + 55);
  let steps = 0;
  while (!w.state.bossSpawned && steps < 60 * 10) { w.state.time += 1 / 60; w.waveDirector.update(1 / 60, w.state); steps++; }
  return {
    ok: w.state.bossSpawned && Math.abs(steps / 60 - 5) < 0.1,
    detail: `debugSetTime(1195) 后 ${(steps / 60).toFixed(2)}s 模拟时间出现 BOSS（期望 5.00s）`,
  };
});

// T5 技能依赖门槛（spec 九.1）
check('T5', '未学「强化印记」/「回旋之刃」时，两个数量强化不在随机池', () => {
  const w = makeWorld();
  const ids = availableSkills(w.state).map((s) => s.id);
  return {
    ok: !ids.includes('seal_count') && !ids.includes('blade_count') && ids.length === 8,
    detail: `pool=[${ids.join(',')}] size=${ids.length}`,
  };
});

check('T5b', '学会 seal / blade 后数量强化才进池', () => {
  const w = makeWorld();
  applySkill(w.state, 'seal');
  const a = availableSkills(w.state).map((s) => s.id);
  applySkill(w.state, 'blade');
  const b = availableSkills(w.state).map((s) => s.id);
  return {
    ok: a.includes('seal_count') && !a.includes('blade_count') && b.includes('blade_count'),
    detail: `seal后 seal_count=${a.includes('seal_count')} blade_count=${a.includes('blade_count')} / blade后 blade_count=${b.includes('blade_count')}`,
  };
});

check('T5c', 'rollCards(3) 1000 次抽样：从未抽到未解锁依赖的技能、从不重复', () => {
  const w = makeWorld();
  const rng = new Rng(999);
  let bad = 0, dupe = 0;
  for (let i = 0; i < 1000; i++) {
    const cards = rollCards(w.state, 3, rng);
    if (cards.some((c) => c.id === 'seal_count' || c.id === 'blade_count')) bad++;
    if (new Set(cards.map((c) => c.id)).size !== cards.length) dupe++;
  }
  return { ok: bad === 0 && dupe === 0, detail: `非法依赖命中=${bad} 重复卡=${dupe} / 1000 轮` };
});

// T6 maxLevel / 池耗尽
check('T6', '每个技能 maxLevel 生效，超限 applySkill 不再叠加属性', () => {
  const w = makeWorld();
  const report = [];
  let ok = true;
  for (const def of SKILLS) {
    for (let i = 0; i < def.maxLevel + 5; i++) applySkill(w.state, def.id);
    const lv = skillLevel(w.state, def.id);
    if (lv !== def.maxLevel) { ok = false; report.push(`${def.id}=${lv}≠${def.maxLevel}`); }
  }
  const pierceCap = w.state.stats.pierce;
  applySkill(w.state, 'pierce');
  if (w.state.stats.pierce !== pierceCap) { ok = false; report.push('pierce 越限仍增长'); }
  return { ok, detail: ok ? `${SKILLS.length} 个技能全部夹取在 maxLevel` : report.join(' | ') };
});

check('T6b', '技能全满级后 rollCards 返回 []（走 +10% 伤害兜底）', () => {
  const w = makeWorld();
  for (const def of SKILLS) for (let i = 0; i < def.maxLevel; i++) applySkill(w.state, def.id);
  const pool = availableSkills(w.state);
  const cards = rollCards(w.state, 3, new Rng(1));
  return { ok: pool.length === 0 && cards.length === 0, detail: `availableSkills=${pool.length} rollCards=${cards.length}` };
});

// T7 容量上限行为（spec 六）
check('T7', '敌人池 120 上限：第 121 次 spawn 返回 null（拒绝生成）', () => {
  const w = makeWorld();
  let ok = 0, rejected = 0;
  for (let i = 0; i < 130; i++) { (w.enemies.spawn(ENEMY_TYPES.normal, 1, 1) ? ok++ : rejected++); }
  return { ok: ok === 120 && rejected === 10 && w.enemies.activeCount === 120, detail: `成功=${ok} 拒绝=${rejected} activeCount=${w.enemies.activeCount}` };
});

check('T7b', '投射物池 200 上限：第 201 次复用最旧', () => {
  const w = makeWorld();
  for (let i = 0; i < 210; i++) w.projectiles.spawn('arrow', 0, 0, 0, 10, 1, 0, 0.5, 50);
  return {
    ok: w.projectiles.activeCount === 200 && w.projectiles.reusedCount === 10,
    detail: `activeCount=${w.projectiles.activeCount} reusedCount=${w.projectiles.reusedCount}`,
  };
});

check('T7c', '敌人满池时 BOSS 仍能登场（抢占最旧槽位，总数不超过 120）', () => {
  const w = makeWorld();
  for (let i = 0; i < 120; i++) w.enemies.spawn(ENEMY_TYPES.normal, 1, 1);
  const oldest = w.enemies.pool.find((e) => e.active);
  const oldestSerial = oldest.serial;
  w.enemies.spawnBoss(ENEMY_TYPES.boss, 1, 1);
  const boss = w.enemies.getBoss();
  const nonBoss = w.enemies.pool.filter((e) => e.active && !e.isBoss).length;
  const serialGone = !w.enemies.pool.some((e) => e.active && e.serial === oldestSerial && !e.isBoss);
  return {
    ok: w.enemies.activeCount === 120 && !!boss && nonBoss === 119 && serialGone,
    detail: `activeCount=${w.enemies.activeCount} boss=${!!boss} 非BOSS存活=${nonBoss} 最旧已被替换=${serialGone}`,
  };
});

check('T7d', 'BOSS 直接由 EnemySystem.spawnBoss 生成时 state.bossAlive 不被置位（状态耦合）', () => {
  const w = makeWorld();
  w.enemies.spawnBoss(ENEMY_TYPES.boss, 1, 1);
  return {
    ok: !!w.enemies.getBoss() && w.state.bossAlive === false && w.state.bossSpawned === false,
    detail: `bossSpawned=${w.state.bossSpawned} bossAlive=${w.state.bossAlive}`,
  };
});

// T8 自动技能
function tick(w, seconds, dt = 1 / 60) {
  for (let t = 0; t < seconds; t += dt) {
    w.enemies.update(dt, w.state);
    w.projectiles.updateTowerFire(dt, w.state);
    w.projectiles.update(dt, w.state, w.enemies);
    w.skillSystem.update(dt, w.state, w.enemies, w.projectiles);
  }
}

check('T8', '强化印记 Lv1：3.4s 内射出 seal 剑气', () => {
  const w = makeWorld();
  applySkill(w.state, 'seal');
  for (let i = 0; i < 5; i++) { const e = w.enemies.spawn(ENEMY_TYPES.normal, 1e6, 1); e.dist = 5 + i; }
  tick(w, 3.6);
  const seals = w.projectiles.pool.filter((p) => p.active && p.kind === 'seal').length;
  return { ok: seals >= 1, detail: `3.6s 后存活 seal=${seals}（间隔 ${w.skillSystem.sealInterval(w.state)}s）` };
});

check('T8b', '印记数量强化 Lv2：一次齐射锁定 3 个目标', () => {
  const w = makeWorld();
  applySkill(w.state, 'seal');
  applySkill(w.state, 'seal_count'); applySkill(w.state, 'seal_count');
  for (let i = 0; i < 8; i++) { const e = w.enemies.spawn(ENEMY_TYPES.normal, 1e6, 1); e.dist = 4 + i * 1.5; }
  const before = w.projectiles.pool.filter((p) => p.active).length;
  w.skillSystem.update(3.5, w.state, w.enemies, w.projectiles);
  const after = w.projectiles.pool.filter((p) => p.active && p.kind === 'seal').length;
  return { ok: after - before === 3, detail: `本次生成 seal=${after - before}（期望 3）` };
});

check('T8c', '回旋之刃：出程到 range 后转返程（phase 0->1）', () => {
  const w = makeWorld();
  applySkill(w.state, 'blade');
  w.state.towerAngle = 0;
  w.skillSystem.update(5, w.state, w.enemies, w.projectiles);
  const spawned = w.projectiles.pool.filter((p) => p.active && p.kind === 'blade');
  const t0phase = spawned[0] ? spawned[0].phase : -1;
  for (let i = 0; i < 180; i++) w.projectiles.update(1 / 60, w.state, w.enemies);
  const peaked = spawned.some((p) => p.phase === 1 || !p.active);
  return { ok: spawned.length === 1 && t0phase === 0 && peaked, detail: `生成=${spawned.length} 初始 phase=${t0phase} 已返程=${peaked}` };
});

// T9 命中与穿透
check('T9', '箭矢命中扣血 + 击杀加经验', () => {
  const w = makeWorld();
  w.state.stats.critChance = 0;
  const a = w.enemies.spawn(ENEMY_TYPES.normal, 1, 1);
  w.enemies.spawn(ENEMY_TYPES.normal, 1, 1).dist = 5.6;
  a.dist = 5; a.speed = 0;
  w.enemies.update(1 / 60, w.state);
  a.hp = 1;
  const p = w.projectiles.spawn('arrow', w.state.towerX, w.state.towerZ,
    Math.atan2(a.x - w.state.towerX, a.z - w.state.towerZ), 60, 999, 1, 0.9, 50);
  p.x = a.x; p.z = a.z;
  w.projectiles.update(1 / 60, w.state, w.enemies);
  return { ok: w.state.kills >= 1 && w.state.xp > 0, detail: `击杀=${w.state.kills} 经验=${w.state.xp}` };
});

// T10 倍速与掉帧
check('T10', '2× 倍速：同样墙钟时间下模拟推进量约为 1× 的 2 倍（60fps）', () => {
  const fixedDt = BALANCE.fixedDt, maxSub = BALANCE.maxSubSteps;
  function run(scale, fps, wallSeconds) {
    let acc = 0, sim = 0;
    const rawDt = 1 / fps;
    for (let i = 0; i < fps * wallSeconds; i++) {
      acc += rawDt * scale;
      let steps = 0;
      while (acc >= fixedDt && steps < maxSub) { sim += fixedDt; acc -= fixedDt; steps++; }
      if (steps === maxSub) acc = 0;
    }
    return sim;
  }
  const a = run(1, 60, 10), b = run(2, 60, 10);
  return { ok: Math.abs(b / a - 2) < 0.01, detail: `1× 推进 ${a.toFixed(2)}s / 2× 推进 ${b.toFixed(2)}s（10s 墙钟）` };
});

check('T10b', '掉帧下的时间失真：单帧最多 5 步 → 超过上限丢弃积压，模拟变慢动作', () => {
  const fixedDt = BALANCE.fixedDt, maxSub = BALANCE.maxSubSteps;
  function ratio(scale, fps) {
    let acc = 0, sim = 0;
    const frames = fps * 10, rawDt = 1 / fps;
    for (let i = 0; i < frames; i++) {
      acc += rawDt * scale;
      let steps = 0;
      while (acc >= fixedDt && steps < maxSub) { sim += fixedDt; acc -= fixedDt; steps++; }
      if (steps === maxSub) acc = 0;
    }
    return sim / 10;
  }
  const rows = [[1, 60], [1, 20], [1, 12], [1, 10], [2, 60], [2, 30], [2, 24], [2, 20], [2, 15]]
    .map(([s, f]) => `${f}fps@${s}×=${ratio(s, f).toFixed(2)}`);
  return { ok: ratio(2, 20) < 1.9 && ratio(1, 10) < 0.9, detail: '模拟秒/墙钟秒：' + rows.join('  ') };
});

// T15 重启后的初始朝向
check('T15', '重启后 towerAngle=0 → 炮口指向 +Z（背离路径），需玩家重新瞄准', () => {
  const w = makeWorld();
  const a = w.state.towerAngle;
  const center = w.path.getBoundingCenter();
  const want = Math.atan2(center.x - TOWER_POSITION.x, center.z - TOWER_POSITION.z);
  const dot = Math.sin(a) * Math.sin(want) + Math.cos(a) * Math.cos(want);
  const deg = (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI;
  return {
    ok: Math.abs(a) < 1e-9 && deg > 90,
    detail: `初始 towerAngle=${a}（方向 (${Math.sin(a).toFixed(2)},${Math.cos(a).toFixed(2)})）`
      + ` 指向路径中心需 ${want.toFixed(3)}rad，偏差 ${deg.toFixed(1)}°`,
  };
});

// T16 冰冻
check('T16', '冰冻（slowTimer）期间敌人停止移动，计时结束后恢复', () => {
  const w = makeWorld();
  const e = w.enemies.spawn(ENEMY_TYPES.normal, 1, 1);
  e.slowTimer = 0.5;
  const d0 = e.dist;
  for (let i = 0; i < 30; i++) w.enemies.update(1 / 60, w.state);
  const frozenDist = e.dist;
  for (let i = 0; i < 30; i++) w.enemies.update(1 / 60, w.state);
  return {
    ok: Math.abs(frozenDist - d0) < 1e-9 && e.dist > frozenDist,
    detail: `冰冻内位移=${(frozenDist - d0).toFixed(4)} 之后位移=${(e.dist - frozenDist).toFixed(4)}`,
  };
});

// T17 BOSS 抵门可达性
check('T17', 'BOSS 抵门需 370.8s > 20:00→25:00 的 300s → 「抵门判负」默认参数下不可达', () => {
  const w = makeWorld();
  const L = w.path.getTotalLength();
  const need = L / ENEMY_TYPES.boss.speed;
  const remain = BALANCE.timeline.forceEndAt - BALANCE.timeline.bossAt;
  return {
    ok: need > remain,
    detail: `路径=${L.toFixed(2)} 速度=${ENEMY_TYPES.boss.speed} → 需 ${need.toFixed(1)}s，只剩 ${remain}s`
      + `（BOSS 只走 ${(remain * ENEMY_TYPES.boss.speed / L * 100).toFixed(0)}% 路程）`,
  };
});

// T18 属性封顶与叠乘
check('T18', '暴击率受 maxLevel 限制封顶 0.47（0.85 钳制是死代码）/ 攻速叠乘可复算', () => {
  const w = makeWorld();
  for (let i = 0; i < 20; i++) applySkill(w.state, 'crit');
  const crit = w.state.stats.critChance;
  const critMul = w.state.stats.critMultiplier;
  const cd0 = w.state.stats.cooldown;
  for (let i = 0; i < 20; i++) applySkill(w.state, 'attack_speed');
  const cd = w.state.stats.cooldown;
  const expectCd = BALANCE.tower.baseCooldown * Math.pow(0.84, 5);
  return {
    ok: Math.abs(crit - 0.47) < 1e-9 && Math.abs(critMul - (1.5 + 6 * 0.15)) < 1e-9 && Math.abs(cd - expectCd) < 1e-9,
    detail: `暴击率=${crit.toFixed(2)} 暴伤=${critMul.toFixed(2)} 发射间隔 ${cd0.toFixed(3)}→${cd.toFixed(3)}`,
  };
});

// T19 满池时 WaveDirector 不崩
check('T19', '敌人池满时 WaveDirector 连续 update 不抛错、不超容', () => {
  const w = makeWorld();
  for (let i = 0; i < 120; i++) w.enemies.spawn(ENEMY_TYPES.normal, 1, 1);
  w.state.time = 60;
  for (let i = 0; i < 600; i++) { w.state.time += 1 / 60; w.waveDirector.update(1 / 60, w.state); }
  return { ok: w.enemies.activeCount <= 120, detail: `10s 满池运行后 activeCount=${w.enemies.activeCount}` };
});

// T11 重燃币
check('T11', '重燃币初始 3 枚，耗尽后提前 return（复刻 main.ts:167-173）', () => {
  const w = makeWorld();
  const init = w.state.rerolls;
  let calls = 0;
  const reroll = () => { if (w.state.rerolls <= 0) return; const c = rollCards(w.state, 3, w.rng); if (!c.length) return; w.state.rerolls--; calls++; };
  for (let i = 0; i < 10; i++) reroll();
  return { ok: init === 3 && w.state.rerolls === 0 && calls === 3, detail: `初始=${init} 有效重掷=${calls} 剩余=${w.state.rerolls}` };
});

// T12 路径
check('T12', 'PathSystem 弧长参数化：端点正确、总长 44.5', () => {
  const p = new PathSystem(PATH_WAYPOINTS);
  const L = p.getTotalLength();
  const s0 = p.posAt(0), s1 = p.posAt(L), mid = p.posAt(L / 2);
  const last = PATH_WAYPOINTS[PATH_WAYPOINTS.length - 1];
  const first = PATH_WAYPOINTS[0];
  const eps = 1e-6;
  return {
    ok: Math.abs(s0.x - first.x) < eps && Math.abs(s0.z - first.z) < eps
      && Math.abs(s1.x - last.x) < eps && Math.abs(s1.z - last.z) < eps && L > 40,
    detail: `总长=${L.toFixed(2)} 起点=(${s0.x},${s0.z}) 终点=(${s1.x.toFixed(2)},${s1.z}) 中点=(${mid.x},${mid.z})`,
  };
});

// T13 reset
check('T13', 'resetGameState 就地重置，保留系统持有的引用', () => {
  const w = makeWorld();
  const ref = w.state;
  w.state.time = 500; w.state.kills = 9; w.state.wallDurability = 10; w.state.bossSpawned = true;
  resetGameState(w.state);
  return {
    ok: w.state === ref && w.state.time === 0 && w.state.kills === 0
      && w.state.wallDurability === BALANCE.wall.maxDurability && w.state.bossSpawned === false,
    detail: `sameRef=${w.state === ref} time=${w.state.time} kills=${w.state.kills} wall=${w.state.wallDurability}`,
  };
});

// T14 经验曲线
check('T14', '经验曲线单调递增，Lv1 阈值 = 23', () => {
  const l1 = xpToNextLevel(1), l2 = xpToNextLevel(2), l10 = xpToNextLevel(10);
  let mono = true;
  for (let i = 1; i < 60; i++) if (xpToNextLevel(i + 1) <= xpToNextLevel(i)) mono = false;
  return { ok: l1 === 23 && mono, detail: `Lv1→2=${l1} Lv2→3=${l2} Lv10→11=${l10} 单调=${mono}` };
});

console.log('='.repeat(78));
let pass = 0;
for (const r of results) {
  if (r.ok) pass++;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.id.padEnd(5)} ${r.title}`);
  console.log(`      ${r.detail}`);
}
console.log('='.repeat(78));
console.log(`TOTAL ${pass}/${results.length} PASS, ${results.length - pass} FAIL`);
process.exit(pass === results.length ? 0 : 1);
```
