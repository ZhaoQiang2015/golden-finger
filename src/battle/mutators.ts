import type { BoardMods } from './gems';

/** One random rule for a whole run, so that no two runs play quite alike. */
export interface Mutator {
  id: string;
  name: string;
  text: string;
  mods?(mods: BoardMods): void;
  coinFactor?: number;
  enemyHpFactor?: number;
  maxHpDelta?: number;
  extraDoors?: number;
}

export const MUTATORS: readonly Mutator[] = [
  { id: 'lucky', name: '幸运色', text: '每回合随机一种颜色的效果翻倍。', mods: (m) => void (m.luckyColor = true) },
  { id: 'upward', name: '重力故障', text: '宝石全都往上掉。', mods: (m) => void (m.upward = true) },
  { id: 'corners', name: '焊死的角落', text: '每场战斗开始时，棋盘四角有加固砖。', mods: (m) => void (m.corners = true) },
  { id: 'rich', name: '通货膨胀', text: '金币翻倍，但敌人血量多 15%。', coinFactor: 2, enemyHpFactor: 1.15 },
  { id: 'glass', name: '玻璃大炮', text: '最大生命少 15，但红宝石每颗多 1 点伤害。', maxHpDelta: -15, mods: (m) => void (m.gemBonus[0] += 1) },
  { id: 'cramped', name: '手小力大', text: '每回合多 1 点能量，但少抽 1 张牌。', mods: (m) => { m.extraEnergy += 1; m.drawDelta -= 1; } },
  { id: 'rain', name: '矿脉暴露', text: '新掉落的宝石有 5% 概率自带特殊效果。', mods: (m) => void (m.specialRain += 0.05) },
  { id: 'doors', name: '岔路丛生', text: '每一步都多一条路可选。', extraDoors: 1 },
];
