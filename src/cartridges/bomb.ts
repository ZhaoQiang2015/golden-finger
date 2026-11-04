import type { Cartridge } from '../core/game';
import { HEIGHT, WIDTH, type MatchGroup, type Pos } from '../core/types';

const FUSE_MOVES = 2;
const RANGE_BY_LEVEL = [3, 4, 5];
const BLAST_POINTS_BY_LEVEL = [1, 1.25, 1.5];

function pivotOf(group: MatchGroup, pivots: readonly Pos[]): Pos {
  const swapped = pivots.find((p) => group.cells.some((c) => c.x === p.x && c.y === p.y));
  return swapped ?? group.cells[Math.floor(group.cells.length / 2)];
}

export function blastCells(center: Pos, range: number, wrap: boolean): Pos[] {
  const cells: Pos[] = [center];
  const seen = new Set([center.y * WIDTH + center.x]);
  const add = (x: number, y: number) => {
    if (wrap) x = (x + WIDTH) % WIDTH;
    if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return;
    const key = y * WIDTH + x;
    if (seen.has(key)) return;
    seen.add(key);
    cells.push({ x, y });
  };
  for (let d = 1; d <= range; d++) {
    add(center.x - d, center.y);
    add(center.x + d, center.y);
    add(center.x, center.y - d);
    add(center.x, center.y + d);
  }
  return cells;
}

export const bombCartridge: Cartridge = {
  id: 'bomb',
  label: 'BOMB',
  name: '炸弹',
  describe: (level) =>
    `消除四个及以上时放下炸弹，${FUSE_MOVES} 步后十字引爆，范围 ${RANGE_BY_LEVEL[level - 1]} 格，爆炸得分 ×${BLAST_POINTS_BY_LEVEL[level - 1]}。炸弹可以互相引爆。`,

  onGroupCleared(ctx, group) {
    if (group.cells.length < 4) return;
    const pos = pivotOf(group, ctx.pivots);
    if (ctx.game.board[pos.y][pos.x]) return;
    const cell = ctx.game.newCell(group.color, 'bomb', { fuse: FUSE_MOVES });
    ctx.game.board[pos.y][pos.x] = cell;
    ctx.emit({ type: 'spawnBomb', cell, pos });
  },

  onCellDestroyed(ctx, cell, pos, level) {
    if (cell.kind !== 'bomb') return;
    ctx.enqueue(() => {
      const cells = blastCells(pos, RANGE_BY_LEVEL[level - 1], ctx.game.wrap);
      ctx.emit({ type: 'explode', center: pos, cells });
      ctx.destroy(cells, 'explosion', BLAST_POINTS_BY_LEVEL[level - 1]);
    });
  },

  onMoveEnd(ctx) {
    const bombs: { id: number; fuse: number }[] = [];
    const expired: Pos[] = [];
    ctx.game.forEachCell((cell, pos) => {
      if (cell.kind !== 'bomb') return;
      cell.fuse--;
      bombs.push({ id: cell.id, fuse: cell.fuse });
      if (cell.fuse <= 0) expired.push(pos);
    });
    if (bombs.length > 0) ctx.emit({ type: 'fuse', bombs });
    if (expired.length > 0) ctx.destroy(expired, 'fuse');
  },
};
