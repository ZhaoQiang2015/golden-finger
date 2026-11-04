import type { Cartridge, ResolveContext } from '../core/game';

const NEW_COINS_BY_LEVEL = [1, 2, 2];
const VALUE_BY_LEVEL = [2, 2, 3];
const EVERY_MOVES = 2;
const START_COINS = 2;

function addCoins(ctx: ResolveContext, count: number): void {
  const rng = ctx.game.random();
  const gems = ctx.game.plainGems();
  for (let i = 0; i < count && gems.length > 0; i++) {
    const pos = gems.splice(rng.int(gems.length), 1)[0];
    const cell = ctx.game.board[pos.y][pos.x]!;
    ctx.transform(pos, ctx.game.newCell(cell.color, 'gem', { coin: true }));
  }
}

export const coinCartridge: Cartridge = {
  id: 'coin',
  label: 'COIN',
  name: '金币',
  describe: (level) =>
    `宝石里会冒出金币。每消除一枚金币，本关每格分值永久 +${VALUE_BY_LEVEL[level - 1]}，越早积累越可怕。`,

  onLevelStart(ctx) {
    addCoins(ctx, START_COINS);
  },

  onMoveEnd(ctx, level) {
    if (ctx.game.movesPlayed % EVERY_MOVES === 0) addCoins(ctx, NEW_COINS_BY_LEVEL[level - 1]);
  },

  onCellDestroyed(ctx, cell, pos, level) {
    if (!cell.coin) return;
    const value = VALUE_BY_LEVEL[level - 1];
    ctx.game.cellBonus += value;
    ctx.emit({ type: 'coin', pos, value });
  },
};
