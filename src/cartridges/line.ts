import type { Cartridge } from '../core/game';
import { COLORS, HEIGHT, WIDTH } from '../core/types';

const EVERY_BY_LEVEL = [3, 2, 2];
const BAR_LENGTH_BY_LEVEL = [4, 5, 6];

export const lineCartridge: Cartridge = {
  id: 'line',
  label: 'LINE',
  name: '长条',
  describe: (level) => `每 ${EVERY_BY_LEVEL[level - 1]} 步，一根 ${BAR_LENGTH_BY_LEVEL[level - 1]} 格同色长条落进随机一列，立刻引发竖向消除。`,

  onMoveEnd(ctx, level) {
    if (ctx.game.movesPlayed % EVERY_BY_LEVEL[level - 1] !== 0) return;
    const rng = ctx.game.random();
    const x = rng.int(WIDTH);
    const length = BAR_LENGTH_BY_LEVEL[level - 1];
    const top = rng.int(HEIGHT - length + 1);
    const color = rng.int(COLORS);
    for (let y = top; y < top + length; y++) {
      const cell = ctx.game.board[y][x];
      // Bombs and blockers keep their place; a bar broken by one simply makes a smaller match.
      if (cell?.kind === 'gem') ctx.transform({ x, y }, ctx.game.newCell(color, 'gem', { coin: cell.coin }));
    }
  },
};
