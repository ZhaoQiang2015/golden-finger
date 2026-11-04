import { blastCells } from '../cartridges/bomb';
import { flyBall } from '../cartridges/ball';
import { spreadRays } from '../cartridges/spread';
import type { Game, ResolveContext } from '../core/game';
import { HEIGHT, WIDTH, type Pos, type SpecialKind } from '../core/types';
import type { Battle } from './battle';

export type CardTarget = 'none' | 'cell' | 'row' | 'column';

export interface CardDef {
  id: string;
  name: string;
  cost: number;
  target: CardTarget;
  /** A few words for the small card face. */
  short: string;
  text: string;
  /** Leaves the fight once played. */
  exhaust?: boolean;
  /** Costs more in the shop and turns up less often. */
  rare?: boolean;
  playable?: boolean;
  /** Cells the card would hit, for the highlight while aiming. */
  area?(game: Game, target: Pos): Pos[];
  play(battle: Battle, target: Pos | null): void;
}

const BOMB_RANGE = 2;
const BALL_HITS = 6;
const SPREAD_LENGTH = 3;

function columnCells(x: number): Pos[] {
  return Array.from({ length: HEIGHT }, (_, y) => ({ x, y }));
}

function rowCells(y: number): Pos[] {
  return Array.from({ length: WIDTH }, (_, x) => ({ x, y }));
}

function crossNeighbours(p: Pos): Pos[] {
  return [p, { x: p.x + 1, y: p.y }, { x: p.x - 1, y: p.y }, { x: p.x, y: p.y + 1 }, { x: p.x, y: p.y - 1 }].filter(
    (c) => c.x >= 0 && c.x < WIDTH && c.y >= 0 && c.y < HEIGHT,
  );
}

function squareCells(c: Pos, radius: number): Pos[] {
  const cells: Pos[] = [c];
  for (let y = c.y - radius; y <= c.y + radius; y++) {
    for (let x = c.x - radius; x <= c.x + radius; x++) {
      if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT && (x !== c.x || y !== c.y)) cells.push({ x, y });
    }
  }
  return cells;
}

function makeSpecial(b: Battle, t: Pos, special: SpecialKind): void {
  b.onBoard((ctx) => {
    const cell = ctx.game.board[t.y][t.x];
    if (cell?.kind === 'gem') ctx.transform(t, ctx.game.newCell(cell.color, 'gem', { special, mark: cell.mark }));
  });
}

function sameColor(game: Game, t: Pos): Pos[] {
  const color = game.board[t.y][t.x]?.color ?? -1;
  const cells: Pos[] = [];
  if (color >= 0) {
    game.forEachCell((cell, pos) => {
      if (cell.color === color) cells.push(pos);
    });
  }
  return cells;
}

const TIDE_GEMS = 6;

function recolor(ctx: ResolveContext, color: number): void {
  const rng = ctx.game.random();
  const gems = ctx.game.plainGems().filter((p) => ctx.game.board[p.y][p.x]!.color !== color);
  rng.shuffle(gems);
  for (const p of gems.slice(0, TIDE_GEMS)) {
    ctx.transform(p, ctx.game.newCell(color, 'gem', { mark: ctx.game.board[p.y][p.x]!.mark }));
  }
}

export const CARDS = {
  punch: {
    id: 'punch',
    name: '出拳',
    cost: 1,
    target: 'none',
    short: '4 伤害',
    text: '造成 4 点伤害。',
    play: (b) => b.hitEnemy(4),
  },
  guard: {
    id: 'guard',
    name: '格挡',
    cost: 1,
    target: 'none',
    short: '4 护盾',
    text: '获得 4 点护盾。',
    play: (b) => b.addShield(4),
  },
  bomb: {
    id: 'bomb',
    name: '炸弹',
    cost: 1,
    target: 'cell',
    short: '十字爆炸',
    text: `在选中的格子十字引爆，范围 ${BOMB_RANGE} 格。炸掉的宝石效果按 1.5 倍算。`,
    area: (g, t) => blastCells(t, BOMB_RANGE, g.wrap),
    play: (b, t) =>
      b.onBoard((ctx) => {
        const cells = blastCells(t!, BOMB_RANGE, ctx.game.wrap);
        ctx.emit({ type: 'explode', center: t!, cells });
        ctx.destroy(cells, 'explosion');
      }),
  },
  paint: {
    id: 'paint',
    name: '油漆',
    cost: 1,
    target: 'cell',
    short: '周围染同色',
    text: '把选中宝石上下左右的宝石染成它的颜色。常常能直接凑出消除。',
    area: (_, t) => crossNeighbours(t),
    play: (b, t) =>
      b.onBoard((ctx) => {
        const center = ctx.game.board[t!.y][t!.x];
        if (center?.kind !== 'gem') return;
        for (const p of crossNeighbours(t!).slice(1)) {
          const cell = ctx.game.board[p.y][p.x];
          if (cell?.kind === 'gem' && cell.color !== center.color) {
            ctx.transform(p, ctx.game.newCell(center.color, 'gem', { mark: cell.mark }));
          }
        }
      }),
  },
  ball: {
    id: 'ball',
    name: '弹球',
    cost: 1,
    target: 'none',
    short: `击碎 ${BALL_HITS} 颗`,
    text: `从底部发射弹球，在棋盘上反弹，击碎 ${BALL_HITS} 颗宝石。`,
    play: (b) =>
      b.onBoard((ctx) => {
        const rng = ctx.game.random();
        const flight = flyBall(
          { x: rng.int(WIDTH), y: HEIGHT - 1 },
          { dx: rng.int(2) === 0 ? -1 : 1, dy: -1 },
          BALL_HITS,
          ctx.game.wrap,
          (p) => Boolean(ctx.game.board[p.y][p.x]),
        );
        ctx.emit({ type: 'ball', path: flight.path, hits: flight.hits });
        ctx.destroy(flight.hits, 'ball');
      }),
  },
  spread: {
    id: 'spread',
    name: '散弹',
    cost: 1,
    target: 'cell',
    short: '八方向射击',
    text: `从选中的格子向八个方向各射 ${SPREAD_LENGTH} 格。`,
    area: (g, t) => [t, ...spreadRays(t, SPREAD_LENGTH, g.wrap).flat()],
    play: (b, t) =>
      b.onBoard((ctx) => {
        const rays = spreadRays(t!, SPREAD_LENGTH, ctx.game.wrap);
        ctx.emit({ type: 'beam', from: t!, rays });
        ctx.destroy([t!, ...rays.flat()], 'beam');
      }),
  },
  chomp: {
    id: 'chomp',
    name: '贪吃',
    cost: 1,
    target: 'row',
    short: '吃掉一行',
    text: '吃掉选中的整行。',
    area: (_, t) => rowCells(t.y),
    play: (b, t) =>
      b.onBoard((ctx) => {
        ctx.emit({ type: 'chomp', y: t!.y, fromLeft: t!.x < WIDTH / 2 });
        ctx.destroy(rowCells(t!.y), 'chomp');
      }),
  },
  line: {
    id: 'line',
    name: '长条',
    cost: 1,
    target: 'column',
    short: '消掉一列',
    text: '消掉选中的整列。正好克制炮击。',
    area: (_, t) => columnCells(t.x),
    play: (b, t) =>
      b.onBoard((ctx) => {
        ctx.emit({ type: 'beam', from: { x: t!.x, y: 0 }, rays: [columnCells(t!.x).slice(1)] });
        ctx.destroy(columnCells(t!.x), 'beam');
      }),
  },
  pipe: {
    id: 'pipe',
    name: '水管',
    cost: 0,
    target: 'none',
    short: '左右相通 抽1',
    text: '本回合棋盘左右相通，能隔着边界交换和消除。抽 1 张牌。',
    play: (b) => {
      b.game.extraWrap = true;
      b.draw(1);
      b.onBoard(() => undefined); // The new connection may already complete a match.
    },
  },
  twin: {
    id: 'twin',
    rare: true,
    name: '双打',
    cost: 1,
    target: 'none',
    short: '下张牌两次',
    text: '本回合下一张牌生效两次。',
    play: (b) => {
      b.doubleNext = true;
    },
  },
  power: {
    id: 'power',
    name: '火力',
    cost: 1,
    target: 'none',
    short: '红宝石 +2',
    text: '本回合每颗红宝石多造成 2 点伤害。',
    play: (b) => {
      b.attackBonus += 2;
    },
  },
  wall: {
    id: 'wall',
    rare: true,
    name: '铁壁',
    cost: 1,
    target: 'none',
    short: '14 护盾',
    text: '获得 14 点护盾。',
    play: (b) => b.addShield(14),
  },
  uppercut: {
    id: 'uppercut',
    rare: true,
    name: '重拳',
    cost: 1,
    target: 'none',
    short: '14 伤害',
    text: '造成 14 点伤害。',
    play: (b) => b.hitEnemy(14),
  },
  defuse: {
    id: 'defuse',
    name: '拆弹',
    cost: 1,
    target: 'none',
    short: '清准星 抽1',
    text: '清除棋盘上的全部准星，抽 1 张牌。',
    play: (b) => {
      b.clearMarks();
      b.draw(1);
    },
  },
  turbo: {
    id: 'turbo',
    name: '加速',
    cost: 0,
    target: 'none',
    short: '+2 能量',
    text: '获得 2 点能量。每场战斗只能用一次。',
    exhaust: true,
    play: (b) => b.gainEnergy(2),
  },
  bash: {
    id: 'bash',
    name: '盾击',
    cost: 1,
    target: 'none',
    short: '伤害=护盾',
    text: '造成等于当前护盾的伤害，护盾不减少。',
    play: (b) => b.hitEnemy(b.shield),
  },
  guardup: {
    id: 'guardup',
    name: '蓝色加固',
    cost: 1,
    target: 'none',
    short: '蓝宝石 +2',
    text: '本回合每颗蓝宝石多给 2 点护盾，并立刻获得 4 点护盾。',
    play: (b) => {
      b.shieldBonus += 2;
      b.addShield(4);
    },
  },
  redtide: {
    id: 'redtide',
    name: '红潮',
    cost: 1,
    target: 'none',
    short: '6 颗变红',
    text: '随机把 6 颗宝石变成红色，很容易连成一片。',
    play: (b) => b.onBoard((ctx) => recolor(ctx, 0)),
  },
  bluetide: {
    id: 'bluetide',
    name: '蓝潮',
    cost: 1,
    target: 'none',
    short: '6 颗变蓝',
    text: '随机把 6 颗宝石变成蓝色，很容易连成一片。',
    play: (b) => b.onBoard((ctx) => recolor(ctx, 1)),
  },
  bigbomb: {
    id: 'bigbomb',
    rare: true,
    name: '大爆炸',
    cost: 2,
    target: 'cell',
    short: '炸 5×5',
    text: '炸掉以选中格子为中心的 5×5 区域。',
    area: (_, t) => squareCells(t, 2),
    play: (b, t) =>
      b.onBoard((ctx) => {
        const cells = squareCells(t!, 2);
        ctx.emit({ type: 'explode', center: t!, cells });
        ctx.destroy(cells, 'explosion');
      }),
  },
  vamp: {
    id: 'vamp',
    name: '吸血',
    cost: 1,
    target: 'none',
    short: '6伤 回4',
    text: '造成 6 点伤害，回复 4 点生命。',
    play: (b) => {
      b.hitEnemy(6);
      b.heal(4);
    },
  },
  redraw: {
    id: 'redraw',
    name: '换手',
    cost: 0,
    target: 'none',
    short: '弃牌抽 4',
    text: '弃掉所有手牌，再抽 4 张。每场战斗只能用一次。',
    exhaust: true,
    play: (b) => {
      b.discard.push(...b.hand);
      b.hand = [];
      b.draw(4);
    },
  },
  quake: {
    id: 'quake',
    name: '地震',
    cost: 1,
    target: 'none',
    short: '障碍全受击',
    text: '棋盘上所有砖块、病毒和坦克各受 1 次打击。抽 1 张牌。',
    play: (b) => {
      b.onBoard((ctx) => {
        const blockers: Pos[] = [];
        ctx.game.forEachCell((cell, pos) => {
          if (cell.color < 0) blockers.push(pos);
        });
        ctx.damage(blockers);
      });
      b.draw(1);
    },
  },
  colorbomb: {
    id: 'colorbomb',
    name: '同色炸弹',
    cost: 2,
    target: 'cell',
    short: '炸光同色',
    text: '炸掉棋盘上所有和选中宝石同色的宝石。每场战斗只能用一次。',
    exhaust: true,
    rare: true,
    area: (g, t) => sameColor(g, t),
    play: (b, t) =>
      b.onBoard((ctx) => {
        const cells = sameColor(ctx.game, t!);
        ctx.emit({ type: 'explode', center: t!, cells });
        ctx.destroy(cells, 'explosion');
      }),
  },
  freeze: {
    id: 'freeze',
    name: '暂停键',
    cost: 2,
    target: 'none',
    short: '敌人跳过',
    text: '敌人跳过它这回合的行动，准星全部失效。每场战斗只能用一次。',
    exhaust: true,
    rare: true,
    play: (b) => {
      b.frozen = true;
    },
  },
  weaken: {
    id: 'weaken',
    name: '卸力',
    cost: 1,
    target: 'none',
    short: '敌攻击 -3',
    text: '这场战斗中，敌人的攻击力永久 -3。',
    play: (b) => {
      b.strength -= 3;
    },
  },
  combo: {
    id: 'combo',
    name: '连段',
    cost: 1,
    target: 'none',
    short: '越后打越痛',
    text: '造成 5 × 本回合已打出牌数（包括这张）的伤害。',
    play: (b) => b.hitEnemy(5 * b.cardsThisTurn),
  },
  charge: {
    id: 'charge',
    name: '蓄能',
    cost: 1,
    target: 'none',
    short: '下回合 +2',
    text: '下回合多 2 点能量。',
    play: (b) => {
      b.nextEnergy += 2;
    },
  },
  makebomb: {
    id: 'makebomb',
    name: '造炸弹',
    cost: 1,
    target: 'cell',
    short: '宝石变炸弹',
    text: '把选中的宝石变成炸弹宝石。它被消除时炸掉周围一圈。',
    play: (b, t) => makeSpecial(b, t!, 'bomb'),
  },
  makeline: {
    id: 'makeline',
    name: '造直线',
    cost: 1,
    target: 'cell',
    short: '宝石变直线',
    text: '把选中的宝石变成直线宝石。它被消除时清掉一整行。',
    play: (b, t) => makeSpecial(b, t!, 'row'),
  },
  rainbowmaker: {
    id: 'rainbowmaker',
    name: '造彩虹',
    cost: 2,
    target: 'cell',
    short: '宝石变彩虹',
    text: '把选中的宝石变成彩虹宝石。它被消除时炸光所有同色宝石。',
    rare: true,
    play: (b, t) => makeSpecial(b, t!, 'rainbow'),
  },
  snowball: {
    id: 'snowball',
    name: '滚雪球',
    cost: 1,
    target: 'none',
    short: '红越消越痛',
    text: '本场战斗：每次消除红宝石后，红宝石每颗永久多 1 点伤害。只能用一次。',
    exhaust: true,
    rare: true,
    play: (b) => {
      b.redEngine += 1;
    },
  },
  fuse: {
    id: 'fuse',
    name: '引信',
    cost: 1,
    target: 'none',
    short: '特殊宝石伤敌',
    text: '本场战斗：每引爆一个特殊宝石，对敌人造成 8 点伤害。只能用一次。',
    exhaust: true,
    play: (b) => {
      b.fuseDamage += 8;
    },
  },
  fortify: {
    id: 'fortify',
    name: '永久工事',
    cost: 2,
    target: 'none',
    short: '护盾不清零',
    text: '本场战斗：护盾不再在回合之间清零。只能用一次。',
    exhaust: true,
    rare: true,
    play: (b) => {
      b.keepShield = true;
    },
  },
  shieldblast: {
    id: 'shieldblast',
    name: '盾爆',
    cost: 2,
    target: 'none',
    short: '2倍护盾伤害',
    text: '造成 2 倍当前护盾的伤害，然后清空护盾。',
    rare: true,
    play: (b) => {
      b.hitEnemy(b.shield * 2);
      b.shield = 0;
      b.addShield(0);
    },
  },
  chainpower: {
    id: 'chainpower',
    name: '连锁发电',
    cost: 1,
    target: 'none',
    short: '连锁回能量',
    text: '本场战斗：每打出一层连锁返还 1 点能量，每回合最多 3 点。只能用一次。',
    exhaust: true,
    rare: true,
    play: (b) => {
      b.chainPower = true;
    },
  },
  lives: {
    id: 'lives',
    name: '续命',
    cost: 1,
    target: 'none',
    short: '回复 20',
    text: '回复 20 点生命。每场战斗只能用一次。',
    exhaust: true,
    play: (b) => b.heal(20),
  },
} satisfies Record<string, CardDef>;

export const STARTER_DECK: readonly CardDef[] = [
  CARDS.punch,
  CARDS.punch,
  CARDS.punch,
  CARDS.guard,
  CARDS.guard,
  CARDS.guard,
  CARDS.bomb,
  CARDS.paint,
];

export const REWARD_POOL: readonly CardDef[] = [
  CARDS.bomb,
  CARDS.paint,
  CARDS.ball,
  CARDS.spread,
  CARDS.chomp,
  CARDS.line,
  CARDS.pipe,
  CARDS.twin,
  CARDS.power,
  CARDS.wall,
  CARDS.uppercut,
  CARDS.defuse,
  CARDS.turbo,
  CARDS.lives,
  CARDS.bash,
  CARDS.guardup,
  CARDS.redtide,
  CARDS.bluetide,
  CARDS.bigbomb,
  CARDS.vamp,
  CARDS.redraw,
  CARDS.quake,
  CARDS.colorbomb,
  CARDS.freeze,
  CARDS.weaken,
  CARDS.combo,
  CARDS.charge,
  CARDS.makebomb,
  CARDS.makeline,
  CARDS.rainbowmaker,
  CARDS.snowball,
  CARDS.fuse,
  CARDS.fortify,
  CARDS.shieldblast,
  CARDS.chainpower,
];
