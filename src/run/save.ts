import { ALL_CARTRIDGES, STARTER_CARTRIDGES } from '../cartridges';
import { CHEATS } from '../core/cheats';
import type { Cartridge } from '../core/game';
import type { CheatId } from '../core/types';

const KEY = 'golden-finger-save-v1';

export interface SaveData {
  runs: number;
  bestScore: number;
  bossesDefeated: number;
  /** Most bosses beaten in one run. Bosses come in a fixed order, so this says which were seen. */
  bestBossStreak: number;
  victories: number;
  /** Cheat codes the player has successfully entered. */
  discovered: CheatId[];
  /** How many arrows of each code a strategy page has revealed. */
  hints: Partial<Record<CheatId, number>>;
  muted: boolean;
}

export function emptySave(): SaveData {
  return { runs: 0, bestScore: 0, bossesDefeated: 0, bestBossStreak: 0, victories: 0, discovered: [], hints: {}, muted: false };
}

/** The subset of Storage that we use; browsers can refuse or lack it, so all access is guarded. */
export type SaveStore = Pick<Storage, 'getItem' | 'setItem'>;

export function loadSave(store: SaveStore | null): SaveData {
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return emptySave();
    return { ...emptySave(), ...(JSON.parse(raw) as Partial<SaveData>) };
  } catch {
    return emptySave();
  }
}

export function writeSave(store: SaveStore | null, save: SaveData): void {
  try {
    store?.setItem(KEY, JSON.stringify(save));
  } catch {
    // Playing without a save is fine; progress just will not survive a reload.
  }
}

export interface Unlock {
  cartridgeId: string;
  requirement: string;
  isMet(save: SaveData): boolean;
}

export const UNLOCKS: readonly Unlock[] = [
  { cartridgeId: 'coin', requirement: '完成一局游戏', isMet: (s) => s.runs >= 1 },
  { cartridgeId: 'lives', requirement: '完成三局游戏', isMet: (s) => s.runs >= 3 },
  { cartridgeId: 'spread', requirement: '击败 1 个 Boss', isMet: (s) => s.bossesDefeated >= 1 },
  { cartridgeId: 'line', requirement: '累计击败 3 个 Boss', isMet: (s) => s.bossesDefeated >= 3 },
  { cartridgeId: 'chomp', requirement: '发现 2 个作弊码', isMet: (s) => s.discovered.length >= 2 },
  { cartridgeId: 'twin', requirement: '通关一次', isMet: (s) => s.victories >= 1 },
];

export function unlockedCartridges(save: SaveData): Cartridge[] {
  return ALL_CARTRIDGES.filter(
    (c) => STARTER_CARTRIDGES.includes(c) || UNLOCKS.some((u) => u.cartridgeId === c.id && u.isMet(save)),
  );
}

export function discoverCheat(save: SaveData, id: CheatId): boolean {
  if (save.discovered.includes(id)) return false;
  save.discovered.push(id);
  return true;
}

export interface StrategyPage {
  id: CheatId;
  revealed: number;
}

/** A found page shows half of the next unknown code, then the rest. Null when nothing is left. */
export function revealNextPage(save: SaveData): StrategyPage | null {
  for (const cheat of CHEATS) {
    if (save.discovered.includes(cheat.id)) continue;
    const shown = save.hints[cheat.id] ?? 0;
    if (shown >= cheat.code.length) continue;
    const revealed = shown === 0 ? Math.ceil(cheat.code.length / 2) : cheat.code.length;
    save.hints[cheat.id] = revealed;
    return { id: cheat.id, revealed };
  }
  return null;
}

/** Records a finished run. Returns the cartridges it newly unlocked. */
export function recordRun(
  save: SaveData,
  result: { score: number; bossesDefeated: number; victory: boolean },
): Cartridge[] {
  const before = new Set(unlockedCartridges(save).map((c) => c.id));
  save.runs++;
  save.bestScore = Math.max(save.bestScore, result.score);
  save.bossesDefeated += result.bossesDefeated;
  save.bestBossStreak = Math.max(save.bestBossStreak, result.bossesDefeated);
  if (result.victory) save.victories++;
  return unlockedCartridges(save).filter((c) => !before.has(c.id));
}
