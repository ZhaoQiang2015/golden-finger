export interface RunStats {
  bossesBeaten: number;
  fightsWon: number;
  maxChain: number;
  maxHit: number;
  maxSpecials: number;
  maxShield: number;
  coinsEarned: number;
  won: boolean;
  level: number;
  cartridge: string | null;
}

export function emptyStats(level = 0): RunStats {
  return { bossesBeaten: 0, fightsWon: 0, maxChain: 0, maxHit: 0, maxSpecials: 0, maxShield: 0, coinsEarned: 0, won: false, level, cartridge: null };
}

export interface Unlocks {
  cartridges?: string[];
  cards?: string[];
  relics?: string[];
  mods?: string[];
}

export interface Achievement {
  id: string;
  name: string;
  text: string;
  unlocks: Unlocks;
  test(stats: RunStats, wonWith: readonly string[]): boolean;
}

export const ACHIEVEMENTS: readonly Achievement[] = [
  { id: 'firstWin', name: '开门红', text: '赢下一场战斗', unlocks: { cards: ['makeline', 'makebomb'] }, test: (s) => s.fightsWon >= 1 },
  { id: 'boss1', name: '拆迁队', text: '打败第一个 Boss', unlocks: { cartridges: ['pipe'], cards: ['fuse'], mods: ['specialRain'] }, test: (s) => s.bossesBeaten >= 1 },
  { id: 'boss2', name: '主板清洁工', text: '打败第二个 Boss', unlocks: { cartridges: ['overclock'], relics: ['bigBomb'] }, test: (s) => s.bossesBeaten >= 2 },
  { id: 'allClear', name: '修好了', text: '通关一次', unlocks: { cards: ['freeze', 'colorbomb'], relics: ['crossLine'] }, test: (s) => s.won },
  { id: 'chain5', name: '连锁反应', text: '打出 5 层连锁', unlocks: { cartridges: ['chain'], cards: ['chainpower'] }, test: (s) => s.maxChain >= 5 },
  { id: 'special6', name: '烟花师', text: '一场战斗引爆 6 个特殊宝石', unlocks: { cartridges: ['artisan'], cards: ['rainbowmaker'] }, test: (s) => s.maxSpecials >= 6 },
  { id: 'hit60', name: '一击入魂', text: '一个动作造成 60 点伤害', unlocks: { cards: ['snowball', 'shieldblast'] }, test: (s) => s.maxHit >= 60 },
  { id: 'shield50', name: '铜墙铁壁', text: '护盾堆到 50 点', unlocks: { cards: ['fortify'], relics: ['shieldKeep'] }, test: (s) => s.maxShield >= 50 },
  { id: 'coins300', name: '守财奴', text: '一局赚到 300 金币', unlocks: { relics: ['coinBoost'], mods: ['purpleHit'] }, test: (s) => s.coinsEarned >= 300 },
  { id: 'twoCarts', name: '多面手', text: '用两张不同的卡带通关', unlocks: { mods: ['purgePurple', 'purgeYellow'] }, test: (_, wonWith) => wonWith.length >= 2 },
  { id: 'level3', name: '老玩家', text: '在故障等级 3 通关', unlocks: {}, test: (s) => s.won && s.level >= 3 },
  { id: 'allCarts', name: '卡带收藏家', text: '用全部 7 张卡带通关', unlocks: {}, test: (_, wonWith) => wonWith.length >= 7 },
];

export interface UnlockedSets {
  cartridges: Set<string>;
  cards: Set<string>;
  relics: Set<string>;
  mods: Set<string>;
}

/** What still needs earning. Anything not listed anywhere is open from the first run. */
function lockedBy(earned: readonly string[]): UnlockedSets {
  const locked: UnlockedSets = { cartridges: new Set(), cards: new Set(), relics: new Set(), mods: new Set() };
  for (const achievement of ACHIEVEMENTS) {
    if (earned.includes(achievement.id)) continue;
    for (const key of ['cartridges', 'cards', 'relics', 'mods'] as const) {
      for (const id of achievement.unlocks[key] ?? []) locked[key].add(id);
    }
  }
  return locked;
}

export type Locks = UnlockedSets;

export function locksFor(earned: readonly string[]): Locks {
  return lockedBy(earned);
}

export function unlockHint(id: string, kind: keyof UnlockedSets): string {
  const achievement = ACHIEVEMENTS.find((a) => a.unlocks[kind]?.includes(id));
  return achievement ? achievement.text : '';
}

/** Cumulative: level 3 includes everything from levels 1 and 2. */
export const LEVELS: readonly string[] = [
  '敌人血量 +15%',
  '敌人攻击 +10%',
  '金币 -25%',
  '每场牌堆里多 1 张废牌',
  '最大生命 -15',
];
export const MAX_LEVEL = LEVELS.length;
