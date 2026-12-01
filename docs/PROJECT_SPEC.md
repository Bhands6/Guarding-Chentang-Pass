# 《守卫陈塘关》3D 制作方案（Three.js + WebGL · AI 开发交付版）

**文档定位**：工程规格书。每个模块给出边界、接口、数据契约和验收标准。

---

## 一、三条不可动摇的工程原则

**原则 1：模拟与渲染彻底分离。** 逻辑层用纯数据计算，Three.js 只负责"画"。`src/simulation/**` 禁止 import three。

**原则 2：InstancedMesh 是性能底线。** 同类敌人、投射物、飘字/粒子必须用 `THREE.InstancedMesh` 承载。禁止在 `requestAnimationFrame` 热循环里 `new Mesh` / `new Object3D` / `new Matrix4`。

**原则 3：一次只做一个模块。** 按第七部分阶段顺序推进，每阶段交付后验收。

---

## 二、玩法规格

### 2.1 核心循环
玩家控制固定在战场一侧的箭塔，鼠标/触摸改变塔朝向；箭塔按固定间隔朝当前方向自动发射箭矢。敌人沿预设路径从出生点走向陈塘关城门，抵达城门扣城墙耐久。击杀敌人获得经验，升级时三选一技能，构筑输出流派。

### 2.2 关卡与无尽规则

| 规则 | 数值 |
|---|---|
| 普通关卡 | 6 关，进度 100% 通关 |
| 无尽关解锁 | 通关前 6 关后开放第 7 关 |
| BOSS 敖闰出现 | 无尽关 **20 分钟** |
| BOSS 机制 | **不掉血**，只累计伤害 |
| 强制结算 | 守卫 **25 分钟** 结束 |
| 成绩构成 | 守卫时长 + 20 分钟后对 BOSS 累计伤害 |
| BOSS 出现后 | 停止刷新普通怪 |
| 倍速 | 1× / 2×，2× 下全部事件加速一倍 |

### 2.3 技能分类

- **A. 普攻强化**：分裂箭（箭矢 +1）、穿透（穿透 +1）、攻速、单发伤害。
- **B. 自动技能**：强化印记（周期性向随机敌人发射元素剑气）、回旋之刃（向当前朝向掷出穿透回旋刃）。
- **C. 属性与功能**：暴击率/暴击伤害、对 BOSS 伤害倍率、控场（冰冻/击退）、经验加成。**重燃币刷新**：三选一时可消耗重燃币重随机，次数有限。

### 2.4 明确不做
- "保存退出跳过技能选择""大退清技能池"等漏洞元操作。
- 逆命修行永久天赋树（第二阶段）。
- 关卡选择、奖励结算、尖叫积分/修行币等外围元系统。

---

## 三、技术栈与项目结构

```
构建：Vite
语言：TypeScript
3D：Three.js（WebGLRenderer）
物理/碰撞：自写 AABB / 圆形距离检测
UI：HTML/CSS 覆盖层
寻路：固定 Waypoint 折线 + 弧长参数化，不用 A*
```

### 3.2 文件结构

```
src/
├── main.ts
├── core/
│   ├── GameLoop.ts          # 固定步长更新 + 渲染分离
│   ├── GameState.ts         # 全局状态类型与初始值
│   └── EventBus.ts
├── simulation/
│   ├── PathSystem.ts
│   ├── EnemySystem.ts
│   ├── ProjectileSystem.ts
│   ├── SkillSystem.ts
│   ├── DamageSystem.ts
│   └── WaveDirector.ts
├── rendering/
│   ├── SceneSetup.ts
│   ├── EnemyRenderer.ts
│   ├── ProjectileRenderer.ts
│   ├── TowerRenderer.ts
│   ├── PathRenderer.ts
│   └── VFXPool.ts
├── ui/
│   ├── LevelUpUI.ts
│   ├── HUD.ts
│   └── GameOverUI.ts
└── config/
    ├── skills.ts
    ├── enemies.ts
    └── balance.ts
```

---

## 四、3D 场景与视觉规格

### 4.1 相机
`PerspectiveCamera` FOV 45°，斜俯视。目标点为路径包围盒中心，偏移约 `(0, 18, 14)`，near 0.1 / far 120。不用正交相机。

### 4.2 场景元素

| 元素 | 实现 |
|---|---|
| 地面 | 大 Plane，深色，轻微网格纹理纹理，无地形高度 |
| 路径 | 沿 Waypoint 生成带状 Mesh，半透明 + 发光边缘感 |
| 城门 | 3~4 个 Box 组成的门楼，路径终点 |
| 箭塔 | 底座 Cylinder + 炮管 Box，随 `towerAngle` 旋转，必须跟手无延迟 |
| 敌人 | 低多边形 Capsule/Sphere/Box，按类型分色分尺寸，InstancedMesh |
| 投射物 | 小发光 Sphere 或拉伸 Box，InstancedMesh |
| 回旋之刃 | 扁平 Ring / 细长 Box，绕自身 Y 轴旋转 |

### 4.3 后处理
```
EffectComposer + UnrealBloomPass
Bloom 分辨率：渲染尺寸 1/2（强约束）
strength 0.6~0.8 / radius 0.3 / threshold 0.85
移动端：除 Bloom 外不加任何 Pass，无 shadowMap
阴影：InstancedMesh 暗色 CircleGeometry 假阴影
```

---

## 五、核心系统规格

### 5.1 路径
```typescript
interface PathPoint { x: number; z: number; }
class PathSystem {
  constructor(waypoints: PathPoint[]);
  getTotalLength(): number;
  posAt(dist: number): { x: number; z: number; angle: number };
}
```
敌人只保存 `distOnPath`，每帧 `+= speed * dt`。

### 5.2 InstancedMesh 契约
每类敌人一个 InstancedMesh，固定容量（普通敌人 200 / 投射物 300），不动态扩容，超出复用最旧实例。
每帧：写 `instanceMatrix.array` → 设 `count` → `needsUpdate = true`。禁止每帧 new Object3D/Matrix4。

### 5.3 技能：数据驱动表
```typescript
interface SkillDef {
  id: string; name: string;
  rarity: 'common' | 'rare' | 'epic' | 'legend';
  category: 'basicAttack' | 'autoSkill' | 'attribute';
  maxLevel: number;
  apply(state: GameState): void;
}
```
最小技能集（≤10）：分裂箭、穿透、攻速、暴击、强化印记、印记数量强化、回旋之刃、回旋数量强化、冰冻、对 BOSS 增伤。**依赖型技能需门槛**：印记强化仅在已有"强化印记"后进池。

### 5.4 BOSS 语义
BOSS `hp` 不参与死亡判定。`DamageSystem` 对 BOSS 走独立分支：伤害写入 `bossDamageAccumulator`（乘 `bossDamageMultiplier`），不改 hp，不触发 `die()`。BOSS 抵达城门仍为失败。25 分钟结算展示累计伤害。

---

## 六、性能预算

| 指标 | 硬上限 |
|---|---|
| Draw calls | ≤ 40 |
| 敌人 InstancedMesh 数量 | 3~4 |
| 同时存活敌人 | 120 |
| 同时投射物 | 200 |
| 粒子池 | 500，池满覆盖最旧 |
| Bloom 分辨率 | ≤ 渲染尺寸 1/2 |
| 移动端像素比 | `min(devicePixelRatio, 1.5)` |

粒子铁律：热循环零分配，池化；技能特效质量档位（高/中/低）可配置。

---

## 七、分阶段交付

**阶段 0 骨架**：Vite+TS 可跑，地面、路径带、静态箭塔、沿路径移动的测试 Cube，Bloom 降分辨率接通。验收：`renderer.info.render.calls ≤ 10`。

**阶段 1 核心模拟闭环**：PathSystem + EnemySystem + ProjectileSystem + 箭塔朝向控制；鼠标改变 towerAngle，自动发射，命中扣血，死亡加经验；HUD 显示时间/等级/经验/击杀；敌人抵门扣耐久，归零失败。验收：simulation 无 three import。

**阶段 2 升级与技能**：LevelUpUI 三选一，SkillSystem 自动技能计时，≥10 技能，重燃币刷新。

**阶段 3 无尽与 BOSS**：20 分钟 BOSS、停刷小怪、25 分钟结算、BOSS 伤害 HUD。`debugSetTime()` 可快进验收。

**阶段 4 3D 表现**：分类 InstancedMesh 敌人、发光投射物、回旋刃旋转、命中粒子池、死亡消散、Bloom 调参。验收：120 敌人 + 200 投射物，桌面 ≥55fps，draw calls ≤40。

**阶段 5 移动端与验收**：触摸瞄准、像素比钳制、质量档位、暂停/2× 倍速。

---

## 八、Prompt 五要素
做什么 / 怎么交互 / 验收标准 / 视觉技术约束 / 明确不做什么。

## 九、三个易翻车点
1. **技能依赖**：随机池必须过滤未满足前置的技能。
2. **BOSS 不死语义**：独立分支，不改 hp。
3. **矩阵更新时机**：`simulation.update(dt)` → `renderer.syncInstances()` → `composer.render()`。
