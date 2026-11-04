/** Small permanent bonuses found along the way. They stack with the run's one cartridge. */
export interface Relic {
  id: string;
  name: string;
  text: string;
}

export const RELICS = {
  startShield: { id: 'startShield', name: '备用电池', text: '每场战斗开始时获得 12 点护盾。' },
  firstFree: { id: 'firstFree', name: '免费试玩券', text: '每回合打出的第一张牌，费用减 1。' },
  winHeal: { id: 'winHeal', name: '急救包', text: '每赢一场回复 8 点生命。' },
  chainEnergy: { id: 'chainEnergy', name: '连锁线圈', text: '每回合第一次打出 3 层连锁时，多 1 点能量。' },
  markBounce: { id: 'markBounce', name: '反射镜', text: '每消掉一个准星，对敌人造成 5 点伤害。' },
  breaker: { id: 'breaker', name: '碎砖锤', text: '每打碎一个障碍，对敌人造成 4 点伤害。' },
  coinBoost: { id: 'coinBoost', name: '存钱罐', text: '战斗得到的金币多 50%。' },
  redFirst: { id: 'redFirst', name: '红色扳机', text: '每回合第一次消除红宝石，多造成 6 点伤害。' },
  extraDraw: { id: 'extraDraw', name: '加长手柄', text: '每回合多抽 1 张牌。' },
  shieldKeep: { id: 'shieldKeep', name: '保温杯', text: '回合结束时，一半剩余护盾留到下回合。' },
  maxHp: { id: 'maxHp', name: '加固外壳', text: '最大生命 +15，并立刻回复 15 点。' },
  bigBomb: { id: 'bigBomb', name: '火药桶', text: '炸弹宝石的爆炸范围从 3×3 变成 5×5。' },
  crossLine: { id: 'crossLine', name: '十字准星', text: '直线宝石同时清掉所在的行和列。' },
  spark: { id: 'spark', name: '火花塞', text: '每引爆一个特殊宝石，对敌人造成 4 点伤害。' },
} satisfies Record<string, Relic>;

export const RELIC_POOL: readonly Relic[] = Object.values(RELICS);
