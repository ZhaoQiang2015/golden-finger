import type { Rule, ResolveContext } from '../core/game';
import { HEIGHT, WIDTH, type Cell, type MatchGroup, type Pos, type SpecialKind } from '../core/types';

export interface SpecialOptions {
  /** Bomb gems blast 5x5 instead of 3x3. */
  bigBomb?: boolean;
  /** Line gems clear both their row and column. */
  crossLine?: boolean;
}

function pivotOf(group: MatchGroup, pivots: readonly Pos[]): Pos {
  const swapped = pivots.find((p) => group.cells.some((c) => c.x === p.x && c.y === p.y));
  return swapped ?? group.cells[Math.floor(group.cells.length / 2)];
}

/** Four in a row makes a line gem, an L or T makes a bomb, and five in a row makes a rainbow. */
export function specialFor(group: MatchGroup): SpecialKind | null {
  const size = group.cells.length;
  if (size < 4) return null;
  const sameRow = group.cells.every((c) => c.y === group.cells[0].y);
  const sameColumn = group.cells.every((c) => c.x === group.cells[0].x);
  if (size >= 5) return sameRow || sameColumn ? 'rainbow' : 'bomb';
  return sameRow ? 'row' : 'col';
}

export function rowCells(y: number, skipX = -1): Pos[] {
  const cells: Pos[] = [];
  for (let x = 0; x < WIDTH; x++) if (x !== skipX) cells.push({ x, y });
  return cells;
}

export function columnCells(x: number, skipY = -1): Pos[] {
  const cells: Pos[] = [];
  for (let y = 0; y < HEIGHT; y++) if (y !== skipY) cells.push({ x, y });
  return cells;
}

function squareAround(c: Pos, radius: number): Pos[] {
  const cells: Pos[] = [];
  for (let y = c.y - radius; y <= c.y + radius; y++) {
    for (let x = c.x - radius; x <= c.x + radius; x++) {
      if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT) cells.push({ x, y });
    }
  }
  return cells;
}

function trigger(ctx: ResolveContext, cell: Cell, pos: Pos, options: SpecialOptions): void {
  const { game } = ctx;
  switch (cell.special) {
    case 'row':
    case 'col': {
      const rays: Pos[][] = [];
      if (cell.special === 'row' || options.crossLine) rays.push(rowCells(pos.y, pos.x));
      if (cell.special === 'col' || options.crossLine) rays.push(columnCells(pos.x, pos.y));
      ctx.emit({ type: 'lineBlast', from: pos, cells: rays.flat() });
      ctx.destroy(rays.flat(), 'special');
      break;
    }
    case 'bomb': {
      const cells = squareAround(pos, options.bigBomb ? 2 : 1);
      ctx.emit({ type: 'explode', center: pos, cells });
      ctx.destroy(cells, 'special');
      break;
    }
    case 'rainbow': {
      const cells: Pos[] = [];
      game.forEachCell((other, p) => {
        if (other.color === cell.color) cells.push(p);
      });
      ctx.emit({ type: 'explode', center: pos, cells });
      ctx.destroy(cells, 'special');
      break;
    }
  }
}

export function specialGemRule(options: SpecialOptions = {}): Rule {
  return {
    id: 'specialGems',
    onGroupCleared(ctx, group) {
      const special = specialFor(group);
      if (!special) return;
      const pos = pivotOf(group, ctx.pivots);
      if (ctx.game.board[pos.y][pos.x]) return;
      const cell = ctx.game.newCell(group.color, 'gem', { special });
      ctx.game.board[pos.y][pos.x] = cell;
      ctx.emit({ type: 'spawnBomb', cell, pos });
    },
    onCellDestroyed(ctx, cell, pos) {
      if (cell.special) ctx.enqueue(() => trigger(ctx, cell, pos, options));
    },
  };
}

/** Everything that changes how the board and its gems behave for a run. */
export interface BoardMods {
  /** New gems come from this list. */
  pool: number[];
  /** Extra points per gem of each colour. */
  gemBonus: number[];
  bonusEnergyCap: number;
  blueSplash: number;
  purpleHit: number;
  specialRain: number;
  extraEnergy: number;
  drawDelta: number;
  luckyColor: boolean;
  upward: boolean;
  corners: boolean;
}

export function baseMods(pool: readonly number[] = [0, 1, 2, 3, 4]): BoardMods {
  return {
    pool: [...pool],
    gemBonus: [0, 0, 0, 0, 0],
    bonusEnergyCap: 1,
    blueSplash: 0,
    purpleHit: 0,
    specialRain: 0,
    extraEnergy: 0,
    drawDelta: 0,
    luckyColor: false,
    upward: false,
    corners: false,
  };
}

export interface GemMod {
  id: string;
  /** Which colour's gem to show on the button. */
  color: number;
  name: string;
  text: string;
  /** Hidden when it would do nothing, or would leave too few colours. */
  can?(mods: BoardMods): boolean;
  apply(mods: BoardMods): void;
}

const MIN_COLORS = 4;

function purge(id: string, color: number, name: string): GemMod {
  return {
    id,
    color,
    name: `移除${name}`,
    text: `棋盘上再也不出现${name}。颜色越少，连锁和大消除越多。`,
    can: (m) => m.pool.includes(color) && new Set(m.pool).size > MIN_COLORS,
    apply: (m) => {
      m.pool = m.pool.filter((c) => c !== color);
    },
  };
}

function more(id: string, color: number, name: string): GemMod {
  return {
    id,
    color,
    name: `更多${name}`,
    text: `${name}掉落的概率明显提高。`,
    can: (m) => m.pool.includes(color),
    apply: (m) => {
      // Adds about one part in seven, however many colours are in play.
      m.pool.push(color);
    },
  };
}

export const GEM_MODS: readonly GemMod[] = [
  { id: 'redPlus', color: 0, name: '磨尖红宝石', text: '红宝石每颗多 1 点伤害，整局生效。', apply: (m) => void (m.gemBonus[0] += 1) },
  { id: 'bluePlus', color: 1, name: '加厚蓝宝石', text: '蓝宝石每颗多 1 点护盾，整局生效。', apply: (m) => void (m.gemBonus[1] += 1) },
  { id: 'greenPlus', color: 2, name: '浓缩绿宝石', text: '绿宝石每颗多回 1 点血，整局生效。', apply: (m) => void (m.gemBonus[2] += 1) },
  { id: 'capUp', color: 3, name: '黄宝石扩容', text: '每回合能多退回 1 点能量。', apply: (m) => void (m.bonusEnergyCap += 1) },
  { id: 'blueSplash', color: 1, name: '带刺蓝宝石', text: '每消掉一颗蓝宝石，同时对敌人造成 1 点伤害。', apply: (m) => void (m.blueSplash += 1) },
  { id: 'purpleHit', color: 4, name: '尖锐紫宝石', text: '每次消除紫宝石，对敌人造成 6 点伤害。', apply: (m) => void (m.purpleHit += 6) },
  more('moreRed', 0, '红宝石'),
  more('moreBlue', 1, '蓝宝石'),
  more('moreYellow', 3, '黄宝石'),
  purge('purgeGreen', 2, '绿宝石'),
  purge('purgeYellow', 3, '黄宝石'),
  purge('purgePurple', 4, '紫宝石'),
  { id: 'specialRain', color: 0, name: '特殊矿脉', text: '新掉落的宝石有 4% 概率自带特殊效果。', apply: (m) => void (m.specialRain += 0.04) },
];
