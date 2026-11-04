import type { ResolveContext, Rule } from '../core/game';
import { HEIGHT, WIDTH, type Pos } from '../core/types';

export interface BossInfo {
  id: 'tank' | 'virus' | 'bug';
  name: string;
  title: string;
  blurb: string;
}

export interface Stage {
  world: number;
  label: string;
  moves: number;
  target: number;
  rules: Rule[];
  boss?: BossInfo;
  /** One line shown before the stage when it has a twist. */
  note?: string;
}

function placeBlockers(ctx: ResolveContext, kind: 'brick' | 'virus', count: number, hp: number): void {
  const rng = ctx.game.random();
  const gems = ctx.game.plainGems();
  for (let i = 0; i < count && gems.length > 0; i++) {
    const pos = gems.splice(rng.int(gems.length), 1)[0];
    ctx.transform(pos, ctx.game.newCell(-1, kind, { hp }));
  }
}

export function brickRule(count: number, hp = 1): Rule {
  return {
    id: 'bricks',
    onLevelStart: (ctx) => placeBlockers(ctx, 'brick', count, hp),
  };
}

export const VIRUS_PENALTY_PER_CELL = 0.04;
export const VIRUS_PENALTY_FLOOR = 0.5;

/** Viruses spread to a neighbouring gem. With `drain`, each one also cuts every point scored. */
export function virusRule(start: number, every: number, drain = false): Rule {
  return {
    id: 'virus',
    onLevelStart: (ctx) => placeBlockers(ctx, 'virus', start, 1),
    scoreFactor: drain
      ? (game) => Math.max(VIRUS_PENALTY_FLOOR, 1 - VIRUS_PENALTY_PER_CELL * game.count('virus'))
      : undefined,
    onMoveEnd(ctx) {
      const { game } = ctx;
      if (game.movesPlayed % every !== 0) return;
      const rng = game.random();
      const targets: Pos[] = [];
      game.forEachCell((cell, pos) => {
        if (cell.kind !== 'virus') return;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x = pos.x + dx;
          const y = pos.y + dy;
          if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) continue;
          if (game.board[y][x]?.kind === 'gem') targets.push({ x, y });
        }
      });
      if (targets.length > 0) ctx.transform(rng.pick(targets), game.newCell(-1, 'virus', { hp: 1 }));
    },
  };
}

export const BASE_HIT_MOVES = 2;

/** Tanks roll in from the top and push down one row a move. Reaching the bottom costs moves. */
export function tankRule(every: number, hp: number): Rule {
  return {
    id: 'tank',
    onMoveEnd(ctx) {
      const { game } = ctx;
      const shifts: { id: number; from: Pos; to: Pos }[] = [];
      for (let y = HEIGHT - 1; y >= 0; y--) {
        for (let x = 0; x < WIDTH; x++) {
          const cell = game.board[y][x];
          if (cell?.kind !== 'tank') continue;
          if (y === HEIGHT - 1) {
            game.movesLeft = Math.max(0, game.movesLeft - BASE_HIT_MOVES);
            ctx.emit({ type: 'baseHit', movesLost: BASE_HIT_MOVES, movesLeft: game.movesLeft });
            ctx.destroy([{ x, y }], 'rule', 0);
            continue;
          }
          const below = game.board[y + 1][x];
          // Blockers stop a tank, which holds its position until the way is clear.
          if (!below || below.kind === 'gem' || below.kind === 'bomb') {
            game.board[y + 1][x] = cell;
            game.board[y][x] = below;
            shifts.push({ id: cell.id, from: { x, y }, to: { x, y: y + 1 } });
            if (below) shifts.push({ id: below.id, from: { x, y: y + 1 }, to: { x, y } });
          }
        }
      }
      if (shifts.length > 0) ctx.emit({ type: 'shift', moves: shifts });
      if (game.movesPlayed % every === 0) {
        const open: Pos[] = [];
        for (let x = 0; x < WIDTH; x++) if (game.board[0][x]?.kind === 'gem') open.push({ x, y: 0 });
        if (open.length > 0) ctx.transform(game.random().pick(open), game.newCell(-1, 'tank', { hp }));
      }
    },
  };
}

const BUG_EVERY = 3;
const BUG_DISABLE_MOVES = 2;
const BUG_BRICKS = 3;

/** The final boss breaks the machine: it switches cartridges off and walls up parts of the board. */
export const bugRule: Rule = {
  id: 'bug',
  onLevelStart: (ctx) => placeBlockers(ctx, 'brick', 4, 1),
  onMoveEnd(ctx) {
    const { game } = ctx;
    if (game.movesPlayed % BUG_EVERY !== 0) return;
    const rng = game.random();
    const running = game.cartridges.filter((c) => !game.disabled.has(c.def.id));
    const wallTurn = game.movesPlayed % (BUG_EVERY * 2) === 0;
    if (running.length > 0 && !wallTurn) {
      const target = rng.pick(running).def;
      game.disabled.set(target.id, BUG_DISABLE_MOVES);
      ctx.emit({ type: 'disable', cartridgeId: target.id });
    } else {
      placeBlockers(ctx, 'brick', BUG_BRICKS, 1);
    }
  },
};

export const BOSSES: Record<BossInfo['id'], BossInfo> = {
  tank: {
    id: 'tank',
    name: 'IRON TREAD',
    title: '铁履将军',
    blurb: '坦克从顶部不断压下来，碰到底线你就少 2 步。在它们身边消除，或者用炸弹和散弹直接打爆。',
  },
  virus: {
    id: 'virus',
    name: 'VIRA',
    title: '病毒女王',
    blurb: '病毒每步都在扩散，场上每多一个，所有得分就少 4%。在它们身边消除才能清掉。',
  },
  bug: {
    id: 'bug',
    name: 'THE BUG',
    title: '终极错误',
    blurb: '这台机器彻底坏了：它会轮流关掉你的卡带，并在棋盘上砌墙。别把希望押在一张卡上。',
  },
};

export const STAGES: readonly Stage[] = [
  { world: 1, label: '1-1', moves: 15, target: 3000, rules: [] },
  { world: 1, label: '1-2', moves: 15, target: 5000, rules: [] },
  { world: 1, label: '1-3', moves: 15, target: 8000, rules: [brickRule(6)], note: '砖墙挡路。在砖块旁边消除才能打碎它。' },
  { world: 1, label: '1-B', moves: 18, target: 12000, rules: [tankRule(3, 2), brickRule(2)], boss: BOSSES.tank },

  { world: 2, label: '2-1', moves: 15, target: 16000, rules: [virusRule(2, 3)], note: '病毒开始扩散。' },
  { world: 2, label: '2-2', moves: 13, target: 17000, rules: [], note: '这一关只有 13 步。' },
  { world: 2, label: '2-3', moves: 15, target: 23000, rules: [brickRule(10, 2)], note: '加固砖墙，要打两下。' },
  { world: 2, label: '2-B', moves: 18, target: 30000, rules: [virusRule(4, 1, true)], boss: BOSSES.virus },

  { world: 3, label: '3-1', moves: 15, target: 34000, rules: [tankRule(4, 1)], note: '坦克又来了。' },
  { world: 3, label: '3-2', moves: 15, target: 38000, rules: [virusRule(3, 2), brickRule(6)], note: '病毒和砖墙一起上。' },
  { world: 3, label: '3-3', moves: 13, target: 46000, rules: [tankRule(3, 2)], note: '只有 13 步，还有坦克。' },
  { world: 3, label: '3-B', moves: 20, target: 72000, rules: [bugRule], boss: BOSSES.bug },
];

