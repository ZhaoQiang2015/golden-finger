import type { Cartridge } from '../core/game';
import { HEIGHT, WIDTH, type Pos } from '../core/types';

const EVERY_BY_LEVEL = [4, 3, 2];
const POINTS_BY_LEVEL = [3, 4, 5];
const ROWS_BY_LEVEL = [1, 2, 2];

export const chompCartridge: Cartridge = {
  id: 'chomp',
  label: 'CHMP',
  name: '贪吃',
  describe: (level) =>
    `每 ${EVERY_BY_LEVEL[level - 1]} 步，一张大嘴横穿棋盘，吞掉 ${ROWS_BY_LEVEL[level - 1]} 行，得分 ×${POINTS_BY_LEVEL[level - 1]}。有水管时它会多绕一圈，再吃下一行。`,

  onMoveEnd(ctx, level) {
    if (ctx.game.movesPlayed % EVERY_BY_LEVEL[level - 1] !== 0) return;
    const rng = ctx.game.random();
    const rows = ROWS_BY_LEVEL[level - 1] + (ctx.game.wrap ? 1 : 0);
    const first = rng.int(HEIGHT - rows + 1);
    const fromLeft = rng.int(2) === 0;
    for (let i = 0; i < rows; i++) {
      const y = first + i;
      ctx.enqueue(() => {
        const cells: Pos[] = [];
        for (let x = 0; x < WIDTH; x++) cells.push({ x, y });
        ctx.emit({ type: 'chomp', y, fromLeft });
        ctx.destroy(cells, 'chomp', POINTS_BY_LEVEL[level - 1]);
      });
    }
  },
};
