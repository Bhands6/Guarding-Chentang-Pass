/**
 * 关卡地图表：5 张固定布局，每次开局随机进入一张（spec 外的社区需求 #2/#3）。
 *
 * 设计约定（按玩家实测反馈修订）：
 *  - **出生点在场外**：每张图的第一段是"入场引导路"，从战场角落外侧 6~8 单位处
 *    起步，怪物会明显"从关外走进来"，而不是在画面里凭空出现。
 *  - **箭塔守在城门边**：塔紧贴路径终点（城门）部署，距门楼中心 3.5~4 单位、
 *    距路径 ≥3，视野覆盖最后几段折返——标准的"守门"布防。
 *  - 路径总长 95~155 单位（含入场段），折返 6~8 次。
 *  - 城门 = 路径最后一个 waypoint，朝向由最后一段切线决定（main.ts 推导）。
 */

export interface MapDef {
  id: string;
  name: string;
  waypoints: { x: number; z: number }[];
  tower: { x: number; z: number };
}

export const MAPS: MapDef[] = [
  {
    id: 'winding-corridor',
    name: '九曲回廊',
    waypoints: [
      { x: -28, z: -19 },
      { x: -22, z: -16 },
      { x: 16, z: -16 },
      { x: 16, z: -9 },
      { x: -14, z: -9 },
      { x: -14, z: -2 },
      { x: 16, z: -2 },
      { x: 16, z: 5 },
      { x: -4, z: 5 },
    ],
    tower: { x: -4, z: 5 },
  },
  {
    id: 'twin-lanes',
    name: '环龙双道',
    waypoints: [
      { x: -26, z: -21 },
      { x: -20, z: -18 },
      { x: 12, z: -18 },
      { x: 12, z: -12 },
      { x: -20, z: -12 },
      { x: -20, z: -6 },
      { x: 12, z: -6 },
      { x: 12, z: 0 },
      { x: -8, z: 0 },
    ],
    tower: { x: -8, z: 0 },
  },
  {
    id: 'ridged-path',
    name: '叠岭栈道',
    waypoints: [
      { x: -28, z: -21 },
      { x: -22, z: -18 },
      { x: 10, z: -18 },
      { x: 10, z: -12 },
      { x: -14, z: -12 },
      { x: -14, z: -6 },
      { x: 10, z: -6 },
      { x: 10, z: 0 },
      { x: 18, z: 0 },
    ],
    tower: { x: 18, z: 0 },
  },
  {
    id: 'spiral-lock',
    name: '回字锁城',
    waypoints: [
      { x: -27, z: -21 },
      { x: -22, z: -18 },
      { x: 16, z: -18 },
      { x: 16, z: -13 },
      { x: -16, z: -13 },
      { x: -16, z: -8 },
      { x: 10, z: -8 },
      { x: 10, z: -3 },
      { x: -10, z: -3 },
      { x: -10, z: 2 },
      { x: 2, z: 2 },
    ],
    tower: { x: 2, z: 2 },
  },
  {
    id: 'diagonal-vale',
    name: '斜川古道',
    waypoints: [
      { x: -27, z: -21 },
      { x: -22, z: -18 },
      { x: -6, z: -18 },
      { x: 6, z: -8 },
      { x: -10, z: -8 },
      { x: 2, z: 2 },
      { x: 14, z: 2 },
      { x: 14, z: -4 },
      { x: 22, z: -4 },
    ],
    tower: { x: 22, z: -4 },
  },
];

/**
 * 选一张地图（均匀随机）。
 * @param next 返回 [0,1) 的随机数（来自逻辑层 Rng，保证可复现）
 */
export function pickMapIndex(next: () => number): number {
  return Math.min(MAPS.length - 1, Math.floor(next() * MAPS.length));
}
