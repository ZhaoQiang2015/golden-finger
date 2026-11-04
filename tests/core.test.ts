import { describe, expect, it } from 'vitest';
import { ballCartridge, flyBall } from '../src/cartridges/ball';
import { blastCells, bombCartridge } from '../src/cartridges/bomb';
import { pipeCartridge } from '../src/cartridges/pipe';
import { findMatches } from '../src/core/board';
import { Game, type Cartridge } from '../src/core/game';
import { HEIGHT, WIDTH, type Board } from '../src/core/types';
import { classifySwipe, SwipeTracker } from '../src/input/cheat';

let id = 1000;
/** Rows of colour digits; '.' is empty. Unspecified rows fall back to a pattern with no matches. */
function boardOf(rows: string[]): Board {
  const board: Board = [];
  for (let y = 0; y < HEIGHT; y++) {
    const row = rows[y] ?? '';
    const cells = [];
    for (let x = 0; x < WIDTH; x++) {
      const ch = row[x];
      if (ch === '.') cells.push(null);
      else {
        const color = ch === undefined ? (x + y * 2) % 5 : Number(ch);
        cells.push({ id: id++, color, kind: 'gem' as const, fuse: 0, hp: 0, coin: false });
      }
    }
    board.push(cells);
  }
  return board;
}

const installed = (def: Cartridge, level = 1) => ({ def, level });
const COMBOS: Cartridge[][] = [
  [],
  [bombCartridge],
  [ballCartridge],
  [pipeCartridge],
  [bombCartridge, ballCartridge],
  [bombCartridge, pipeCartridge],
  [ballCartridge, pipeCartridge],
  [bombCartridge, ballCartridge, pipeCartridge],
];

function assertBoardFull(game: Game) {
  for (const row of game.board) for (const cell of row) expect(cell).not.toBeNull();
}

describe('findMatches', () => {
  it('finds horizontal and vertical runs', () => {
    const board = boardOf(['00012340', '12340123', '23401234', '34012340', '40123401', '01234012', '12340123', '23401234']);
    expect(findMatches(board)).toHaveLength(1);
    expect(findMatches(board)[0].cells).toHaveLength(3);
  });

  it('merges an L shape into one group', () => {
    const board = boardOf(['00012340', '01340123', '02401234', '34012340', '40123401', '01234012', '12340123', '23401234']);
    const groups = findMatches(board);
    expect(groups).toHaveLength(1);
    expect(groups[0].cells).toHaveLength(5);
  });

  it('only matches across the edge when wrapping', () => {
    const board = boardOf(['00123410', '12340123', '23401234', '34012340', '40123401', '01234012', '12340123', '23401234']);
    expect(findMatches(board, false)).toHaveLength(0);
    const groups = findMatches(board, true);
    expect(groups).toHaveLength(1);
    expect(groups[0].wrapped).toBe(true);
    expect(groups[0].cells.map((c) => c.x).sort()).toEqual([0, 1, 7]);
  });

  it('handles a row of a single colour when wrapping', () => {
    const board = boardOf(['00000000', '12340123', '23401234', '34012340', '40123401', '01234012', '12340123', '23401234']);
    const groups = findMatches(board, true);
    expect(groups).toHaveLength(1);
    expect(groups[0].cells).toHaveLength(8);
    expect(groups[0].wrapped).toBe(false);
  });
});

describe('Game', () => {
  it('starts with no matches and at least one move', () => {
    for (const cartridges of COMBOS) {
      for (let seed = 0; seed < 25; seed++) {
        const game = new Game({ seed, moves: 10, cartridges: cartridges.map((c) => installed(c)) });
        expect(findMatches(game.board, game.wrap)).toHaveLength(0);
        expect(game.validMoves().length).toBeGreaterThan(0);
      }
    }
  });

  it('rejects an illegal swap without changing anything', () => {
    const game = new Game({ seed: 1, moves: 10 });
    const before = JSON.stringify(game.board);
    expect(game.trySwap({ x: 0, y: 0 }, { x: 5, y: 5 })).toBeNull();
    expect(JSON.stringify(game.board)).toBe(before);
    expect(game.movesLeft).toBe(10);
  });

  it('scores more for a later chain', () => {
    const game = new Game({ seed: 1, moves: 10 });
    game.board = boardOf(['01212340', '10034012', '23401234', '34012340', '40123401', '01234012', '12340123', '23401234']);
    const events = game.trySwap({ x: 0, y: 0 }, { x: 0, y: 1 })!;
    expect(events).not.toBeNull();
    const first = events.find((e) => e.type === 'score');
    expect(first && first.type === 'score' && first.delta).toBe(30);
    expect(game.movesLeft).toBe(9);
    assertBoardFull(game);
  });

  it('replays identically from the same seed', () => {
    const play = () => {
      const game = new Game({
        seed: 42,
        moves: 12,
        cartridges: COMBOS[7].map((c) => installed(c)),
      });
      const log: unknown[] = [];
      while (game.movesLeft > 0) {
        const move = game.validMoves()[0];
        log.push(game.trySwap(move.a, move.b));
      }
      return JSON.stringify({ log, score: game.score, board: game.board });
    };
    expect(play()).toBe(play());
  });

  it('always leaves a full, settled, playable board under every combination', () => {
    for (const cartridges of COMBOS) {
      for (let seed = 0; seed < 15; seed++) {
        const game = new Game({ seed, moves: 30, cartridges: cartridges.map((c) => installed(c, 3)) });
        while (game.movesLeft > 0) {
          const moves = game.validMoves();
          const move = moves[seed % moves.length];
          expect(game.trySwap(move.a, move.b)).not.toBeNull();
          assertBoardFull(game);
          expect(findMatches(game.board, game.wrap)).toHaveLength(0);
          expect(game.validMoves().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('keeps score events consistent with the running total', () => {
    const game = new Game({ seed: 5, moves: 20, cartridges: COMBOS[7].map((c) => installed(c, 2)) });
    while (game.movesLeft > 0) {
      const move = game.validMoves()[0];
      for (const e of game.trySwap(move.a, move.b)!) {
        if (e.type === 'score') expect(e.total).toBeLessThanOrEqual(game.score);
      }
    }
    expect(game.score).toBeGreaterThan(0);
  });
});

describe('bomb cartridge', () => {
  it('computes a cross-shaped blast', () => {
    expect(blastCells({ x: 0, y: 0 }, 2, false)).toHaveLength(5);
    expect(blastCells({ x: 4, y: 4 }, 2, false)).toHaveLength(9);
    expect(blastCells({ x: 0, y: 4 }, 2, true)).toHaveLength(9);
  });

  it('places a bomb on a four-match and detonates after two moves', () => {
    const game = new Game({ seed: 3, moves: 10, cartridges: [installed(bombCartridge)] });
    game.board = boardOf(['11011234', '00200123', '23401234', '34012340', '40123401', '01234012', '12340123', '23401234']);
    game.board[1][2]!.color = 1;
    const events = game.trySwap({ x: 2, y: 0 }, { x: 2, y: 1 })!;
    expect(events.some((e) => e.type === 'spawnBomb')).toBe(true);

    const bombs = () => {
      const found: number[] = [];
      game.forEachCell((c) => {
        if (c.kind === 'bomb') found.push(c.fuse);
      });
      return found;
    };
    expect(bombs()[0]).toBe(1);
    const move = game.validMoves().find((m) => {
      const copy = game.clone();
      return copy.board[m.a.y][m.a.x]?.kind !== 'bomb' && copy.board[m.b.y][m.b.x]?.kind !== 'bomb';
    })!;
    const later = game.trySwap(move.a, move.b)!;
    expect(later.some((e) => e.type === 'explode')).toBe(true);
    assertBoardFull(game);
  });

  it('lets one explosion set off another bomb', () => {
    const game = new Game({ seed: 3, moves: 10, cartridges: [installed(bombCartridge)] });
    const rows = [];
    for (let y = 0; y < HEIGHT; y++) {
      let row = '';
      for (let x = 0; x < WIDTH; x++) row += (x + 2 * y) % 5;
      rows.push(row);
    }
    game.board = boardOf(rows);
    game.board[3][3] = { ...game.board[3][3]!, kind: 'bomb', fuse: 1 };
    game.board[3][5] = { ...game.board[3][5]!, kind: 'bomb', fuse: 9 };
    // A safe move in the bottom corner, away from both bombs.
    game.board[7][0]!.color = 0;
    game.board[7][1]!.color = 0;
    game.board[6][2]!.color = 0;
    const events = game.trySwap({ x: 2, y: 7 }, { x: 2, y: 6 })!;
    expect(events).not.toBeNull();
    expect(events.filter((e) => e.type === 'explode')).toHaveLength(2);
    assertBoardFull(game);
  });
});

describe('ball cartridge', () => {
  it('stays on the board and does not count a cell twice', () => {
    for (const wrap of [false, true]) {
      const { path, hits } = flyBall({ x: 0, y: 7 }, { dx: -1, dy: -1 }, 9, wrap, () => true);
      for (const p of path) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThan(WIDTH);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThan(HEIGHT);
      }
      expect(new Set(hits.map((p) => p.y * WIDTH + p.x)).size).toBe(hits.length);
    }
  });

  it('bounces at a wall but crosses it with the pipe', () => {
    const bounced = flyBall({ x: 0, y: 4 }, { dx: -1, dy: -1 }, 1, false, () => true);
    expect(bounced.path[1].x).toBe(1);
    const wrapped = flyBall({ x: 0, y: 4 }, { dx: -1, dy: -1 }, 1, true, () => true);
    expect(wrapped.path[1].x).toBe(WIDTH - 1);
  });

  it('terminates even on an empty board', () => {
    expect(flyBall({ x: 3, y: 3 }, { dx: 1, dy: 1 }, 5, false, () => false).hits).toHaveLength(0);
  });
});

describe('pipe cartridge', () => {
  it('allows a swap across the edge and multiplies its score', () => {
    const rows = ['12340121', '20123012', '23401234', '34012340', '40123401', '01234012', '12340123', '23401234'];
    const plain = new Game({ seed: 1, moves: 5, cartridges: [] });
    expect(plain.areAdjacent({ x: 0, y: 0 }, { x: 7, y: 0 })).toBe(false);

    const game = new Game({ seed: 1, moves: 5, cartridges: [installed(pipeCartridge, 1)] });
    game.board = boardOf(rows);
    expect(game.areAdjacent({ x: 0, y: 0 }, { x: 7, y: 0 })).toBe(true);
    game.board[0][7]!.color = 2;
    game.board[1][0]!.color = 1;
    game.board[0][1]!.color = 2;
    game.board[0][6]!.color = 2;
    game.board[0][0]!.color = 4;
    // Row 0 now reads 4 2 3 4 0 1 2 2. Moving the 2 at (0,1) down would miss, so swap (0,0)<->(0,1).
    const events = game.trySwap({ x: 0, y: 0 }, { x: 1, y: 0 });
    expect(events).not.toBeNull();
    const match = events!.find((e) => e.type === 'match');
    expect(match && match.type === 'match' && match.groups[0].wrapped).toBe(true);
    const score = events!.find((e) => e.type === 'score');
    expect(score && score.type === 'score' && score.delta).toBe(60);
  });
});

describe('swipes', () => {
  it('classifies swipes', () => {
    expect(classifySwipe(0, -30)).toBe('up');
    expect(classifySwipe(30, 2)).toBe('right');
    expect(classifySwipe(2, 2)).toBeNull();
  });

  it('counts one long drag as a single swipe', () => {
    const tracker = new SwipeTracker(0, 0, 8);
    const seen = [];
    for (let y = -4; y >= -60; y -= 4) seen.push(tracker.move(0, y));
    expect(seen.filter(Boolean)).toEqual(['up']);
  });

  it('counts a change of direction without lifting the finger', () => {
    const tracker = new SwipeTracker(0, 0, 8);
    expect(tracker.move(0, -20)).toBe('up');
    expect(tracker.move(0, 0)).toBe('down');
    expect(tracker.move(-20, 0)).toBe('left');
  });
});
