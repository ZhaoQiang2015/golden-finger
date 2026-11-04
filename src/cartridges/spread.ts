import type { Cartridge } from '../core/game';
import { HEIGHT, WIDTH, type MatchGroup, type Pos } from '../core/types';

const LENGTH_BY_LEVEL = [3, 5, 8];
const POINTS_BY_LEVEL = [2, 2, 3];
const RAYS = [
  { dx: 0, dy: -1 },
  { dx: -1, dy: -1 },
  { dx: 1, dy: -1 },
];

/** The top of a vertical run of three or more, if this group has one. */
export function muzzleOf(group: MatchGroup): Pos | null {
  const byColumn = new Map<number, Pos[]>();
  for (const c of group.cells) byColumn.set(c.x, [...(byColumn.get(c.x) ?? []), c]);
  for (const cells of byColumn.values()) {
    if (cells.length >= 3) return cells.reduce((top, c) => (c.y < top.y ? c : top));
  }
  return null;
}

export function spreadRays(from: Pos, length: number, wrap: boolean): Pos[][] {
  return RAYS.map(({ dx, dy }) => {
    const ray: Pos[] = [];
    for (let i = 1; i <= length; i++) {
      let x = from.x + dx * i;
      const y = from.y + dy * i;
      if (wrap) x = (x + WIDTH * 8) % WIDTH;
      if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) break;
      ray.push({ x, y });
    }
    return ray;
  });
}

export const spreadCartridge: Cartridge = {
  id: 'spread',
  label: 'SPRD',
  name: '散弹',
  describe: (level) => `竖向消除时向上发射三向散弹，射程 ${LENGTH_BY_LEVEL[level - 1]} 格，命中得分 ×${POINTS_BY_LEVEL[level - 1]}。横着消还是竖着消，从此有了区别。`,

  onGroupCleared(ctx, group, level) {
    const from = muzzleOf(group);
    if (!from) return;
    ctx.enqueue(() => {
      const rays = spreadRays(from, LENGTH_BY_LEVEL[level - 1], ctx.game.wrap);
      ctx.emit({ type: 'beam', from, rays });
      ctx.destroy(rays.flat(), 'beam', POINTS_BY_LEVEL[level - 1]);
    });
  },
};
