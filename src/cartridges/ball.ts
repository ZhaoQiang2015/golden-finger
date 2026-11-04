import type { Cartridge } from '../core/game';
import { HEIGHT, WIDTH, type MatchGroup, type Pos } from '../core/types';

const HITS_BY_LEVEL = [4, 5, 6];
const MAX_STEPS = 40;

export interface BallFlight {
  path: Pos[];
  hits: Pos[];
}

/** Flies diagonally, bouncing off the walls. With the pipe it leaves one side and enters the other. */
export function flyBall(
  start: Pos,
  direction: { dx: number; dy: number },
  maxHits: number,
  wrap: boolean,
  isOccupied: (pos: Pos) => boolean,
): BallFlight {
  let { dx, dy } = direction;
  let { x, y } = start;
  const path: Pos[] = [{ x, y }];
  const hits: Pos[] = [];
  const hitKeys = new Set<number>();

  for (let step = 0; step < MAX_STEPS && hits.length < maxHits; step++) {
    let nx = x + dx;
    let ny = y + dy;
    if (ny < 0 || ny >= HEIGHT) {
      dy = -dy;
      ny = y + dy;
    }
    if (nx < 0 || nx >= WIDTH) {
      if (wrap) {
        nx = (nx + WIDTH) % WIDTH;
      } else {
        dx = -dx;
        nx = x + dx;
      }
    }
    x = nx;
    y = ny;
    const pos = { x, y };
    path.push(pos);
    const key = y * WIDTH + x;
    if (isOccupied(pos) && !hitKeys.has(key)) {
      hitKeys.add(key);
      hits.push(pos);
    }
  }
  return { path, hits };
}

function centerOf(group: MatchGroup): Pos {
  return group.cells[Math.floor(group.cells.length / 2)];
}

export const ballCartridge: Cartridge = {
  id: 'ball',
  label: 'BALL',
  name: '弹球',
  describe: (level) =>
    `每步第一次消除，以及消除四个及以上时，发射一颗弹球，最多击碎 ${HITS_BY_LEVEL[level - 1]} 颗宝石。`,

  onGroupCleared(ctx, group, level) {
    if (!ctx.isFirstGroup && group.cells.length < 4) return;
    const start = centerOf(group);
    const rng = ctx.game.random();
    const direction = { dx: rng.int(2) === 0 ? -1 : 1, dy: -1 };
    ctx.enqueue(() => {
      const flight = flyBall(start, direction, HITS_BY_LEVEL[level - 1], ctx.game.wrap, (p) =>
        Boolean(ctx.game.board[p.y][p.x]),
      );
      ctx.emit({ type: 'ball', path: flight.path, hits: flight.hits });
      ctx.destroy(flight.hits, 'ball');
    });
  },
};
