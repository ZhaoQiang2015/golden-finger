import { describe, expect, it } from 'vitest';
import { ALL_CARTRIDGES, MAX_SLOTS, STARTER_CARTRIDGES } from '../src/cartridges';
import { chompCartridge } from '../src/cartridges/chomp';
import { coinCartridge } from '../src/cartridges/coin';
import { lineCartridge } from '../src/cartridges/line';
import { livesCartridge } from '../src/cartridges/lives';
import { pipeCartridge } from '../src/cartridges/pipe';
import { muzzleOf, spreadCartridge, spreadRays } from '../src/cartridges/spread';
import { twinCartridge } from '../src/cartridges/twin';
import { findMatches } from '../src/core/board';
import { CHEATS } from '../src/core/cheats';
import { Game, isMovable, type Cartridge } from '../src/core/game';
import { HEIGHT, WIDTH, type Board, type GameEvent } from '../src/core/types';
import { CheatRecognizer } from '../src/input/cheat';
import { Run } from '../src/run/run';
import { discoverCheat, emptySave, loadSave, recordRun, revealNextPage, unlockedCartridges, writeSave } from '../src/run/save';
import { BOSSES, brickRule, bugRule, STAGES, tankRule, virusRule } from '../src/run/stages';

let id = 5000;
/** A board with no matches, whose moves are made by the test itself. */
function plainBoard(): Board {
  const board: Board = [];
  for (let y = 0; y < HEIGHT; y++) {
    const row = [];
    for (let x = 0; x < WIDTH; x++) {
      row.push({ id: id++, color: (x + 2 * y) % 5, kind: 'gem' as const, fuse: 0, hp: 0, coin: false });
    }
    board.push(row);
  }
  return board;
}

/** Sets up cells so that swapping (2,7) and (2,6) completes a row of three at the bottom left. */
function primeBottomLeftMove(board: Board): void {
  board[7][0]!.color = 0;
  board[7][1]!.color = 0;
  board[6][2]!.color = 0;
}

const installed = (def: Cartridge, level = 1) => ({ def, level });

function assertSettled(game: Game) {
  for (const row of game.board) for (const cell of row) expect(cell).not.toBeNull();
  expect(findMatches(game.board, game.wrap)).toHaveLength(0);
  expect(game.validMoves().length).toBeGreaterThan(0);
}

describe('every cartridge', () => {
  it('has a unique id, a short label, and a description at every level', () => {
    expect(new Set(ALL_CARTRIDGES.map((c) => c.id)).size).toBe(ALL_CARTRIDGES.length);
    expect(ALL_CARTRIDGES).toHaveLength(9);
    for (const c of ALL_CARTRIDGES) {
      expect(c.label.length).toBeLessThanOrEqual(4);
      for (const level of [1, 2, 3]) expect(c.describe(level).length).toBeGreaterThan(5);
    }
  });

  it('keeps the board valid at every level, alone and in a random trio', () => {
    for (const level of [1, 3]) {
      for (const cartridge of ALL_CARTRIDGES) {
        const others = ALL_CARTRIDGES.filter((c) => c !== cartridge);
        for (let seed = 1; seed <= 6; seed++) {
          const trio = [cartridge, others[seed % others.length], others[(seed * 3) % others.length]];
          const unique = [...new Set(trio)];
          const game = new Game({ seed, moves: 18, lives: 3, cartridges: unique.map((c) => installed(c, level)) });
          assertSettled(game);
          while (game.movesLeft > 0) {
            const moves = game.validMoves();
            expect(game.trySwap(moves[seed % moves.length].a, moves[seed % moves.length].b)).not.toBeNull();
            assertSettled(game);
          }
        }
      }
    }
  });

  it('scores more with all three upgraded than with nothing', () => {
    const play = (carts: Cartridge[], level: number) => {
      let total = 0;
      for (let seed = 1; seed <= 30; seed++) {
        const game = new Game({ seed, moves: 15, lives: 3, cartridges: carts.map((c) => installed(c, level)) });
        while (game.movesLeft > 0) {
          const move = game.validMoves()[0];
          game.trySwap(move.a, move.b);
        }
        total += game.score;
      }
      return total;
    };
    for (const cartridge of ALL_CARTRIDGES) {
      expect(play([cartridge], 3), cartridge.id).toBeGreaterThan(play([], 1));
    }
  });
});

describe('coin cartridge', () => {
  it('raises the value of cells when a coin is cleared', () => {
    const game = new Game({ seed: 1, moves: 5, cartridges: [installed(coinCartridge, 2)] });
    game.board = plainBoard();
    primeBottomLeftMove(game.board);
    game.board[7][0]!.coin = true;
    expect(game.cellValue()).toBe(10);
    const events = game.trySwap({ x: 2, y: 7 }, { x: 2, y: 6 })!;
    expect(events.some((e) => e.type === 'coin' && e.value === 2)).toBe(true);
    expect(game.cellValue()).toBe(12);
  });

  it('starts a stage with coins on the board', () => {
    const game = new Game({ seed: 2, moves: 5, cartridges: [installed(coinCartridge)] });
    let coins = 0;
    game.forEachCell((c) => {
      if (c.coin) coins++;
    });
    expect(coins).toBe(2);
  });
});

describe('spread cartridge', () => {
  it('only fires from vertical matches', () => {
    expect(muzzleOf({ color: 0, wrapped: false, cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }] })).toBeNull();
    expect(muzzleOf({ color: 0, wrapped: false, cells: [{ x: 1, y: 3 }, { x: 1, y: 1 }, { x: 1, y: 2 }] })).toEqual({ x: 1, y: 1 });
  });

  it('computes three rays that stop at the edge unless wrapping', () => {
    const plain = spreadRays({ x: 0, y: 4 }, 3, false);
    expect(plain.map((r) => r.length)).toEqual([3, 0, 3]);
    const wrapped = spreadRays({ x: 0, y: 4 }, 3, true);
    expect(wrapped.map((r) => r.length)).toEqual([3, 3, 3]);
    expect(wrapped[1][0]).toEqual({ x: 7, y: 3 });
  });

  it('fires in play', () => {
    const game = new Game({ seed: 1, moves: 5, cartridges: [installed(spreadCartridge)] });
    game.board = plainBoard();
    // Column 2 lines up after swapping (2,7) with (3,7).
    game.board[5][2]!.color = 0;
    game.board[6][2]!.color = 0;
    game.board[7][3]!.color = 0;
    const events = game.trySwap({ x: 2, y: 7 }, { x: 3, y: 7 })!;
    expect(events.some((e) => e.type === 'beam')).toBe(true);
    expect(game.score).toBeGreaterThan(30);
  });
});

describe('line and chomp cartridges', () => {
  it('drop a bar on schedule', () => {
    const game = new Game({ seed: 8, moves: 12, cartridges: [installed(lineCartridge, 3)] });
    const counts: number[] = [];
    for (let i = 0; i < 4; i++) {
      const move = game.validMoves()[0];
      counts.push(game.trySwap(move.a, move.b)!.filter((e) => e.type === 'transform').length);
    }
    expect(counts[0]).toBe(0);
    expect(counts[1]).toBeGreaterThan(0);
    expect(counts[3]).toBeGreaterThan(0);
  });

  it('eat an extra row through the pipe', () => {
    const chomps = (carts: ReturnType<typeof installed>[]) => {
      const game = new Game({ seed: 3, moves: 12, cartridges: carts });
      let total = 0;
      for (let i = 0; i < 5; i++) {
        const move = game.validMoves()[0];
        total += game.trySwap(move.a, move.b)!.filter((e) => e.type === 'chomp').length;
      }
      return total;
    };
    expect(chomps([installed(chompCartridge)])).toBe(1);
    expect(chomps([installed(chompCartridge), installed(pipeCartridge)])).toBe(2);
  });
});

describe('twin cartridge', () => {
  it('plays the mirrored move for free when it makes a match', () => {
    const game = new Game({ seed: 1, moves: 5, cartridges: [installed(twinCartridge)] });
    game.board = plainBoard();
    primeBottomLeftMove(game.board);
    // The mirror image of the same setup at the right edge.
    game.board[7][7]!.color = 1;
    game.board[7][6]!.color = 1;
    game.board[6][5]!.color = 1;
    const events = game.trySwap({ x: 2, y: 7 }, { x: 2, y: 6 })!;
    expect(events.filter((e) => e.type === 'swap')).toHaveLength(2);
    expect(game.movesLeft).toBe(4);
  });

  it('does nothing when no move is within reach of the mirror', () => {
    const game = new Game({ seed: 1, moves: 5, cartridges: [installed(twinCartridge)] });
    game.board = plainBoard();
    primeBottomLeftMove(game.board);
    expect(twinCartridge.echoMove!({ x: 7, y: 0 }, { x: 7, y: 1 }, game, 1)).toBeNull();
  });
});

describe('lives cartridge', () => {
  it('scales the score by remaining lives', () => {
    const few = new Game({ seed: 1, moves: 5, lives: 1, cartridges: [installed(livesCartridge)] });
    const many = new Game({ seed: 1, moves: 5, lives: 5, cartridges: [installed(livesCartridge)] });
    expect(many.scoreFactor()).toBeGreaterThan(few.scoreFactor());
  });

  it('grants a life when picked or upgraded', () => {
    const run = new Run(1, { unlocked: [livesCartridge, pipeCartridge, ...STARTER_CARTRIDGES] });
    run.offers = [{ kind: 'new', cartridge: livesCartridge, level: 1 }];
    const before = run.lives;
    run.pick(0);
    expect(run.lives).toBe(before + 1);
  });
});

describe('hazards', () => {
  it('blockers cannot be swapped or matched', () => {
    const game = new Game({ seed: 1, moves: 5, rules: [brickRule(10)] });
    expect(game.count('brick')).toBe(10);
    for (const move of game.validMoves()) {
      expect(isMovable(game.board[move.a.y][move.a.x])).toBe(true);
      expect(isMovable(game.board[move.b.y][move.b.x])).toBe(true);
    }
  });

  it('a neighbouring match wears a brick down', () => {
    const game = new Game({ seed: 1, moves: 5 });
    game.board = plainBoard();
    primeBottomLeftMove(game.board);
    game.board[6][0] = { ...game.board[6][0]!, kind: 'brick', color: -1, hp: 2 };
    const events = game.trySwap({ x: 2, y: 7 }, { x: 2, y: 6 })!;
    expect(events.some((e) => e.type === 'damage' && e.hp === 1)).toBe(true);
    expect(game.count('brick')).toBe(1);
  });

  it('virus spreads on schedule and drains the score', () => {
    const game = new Game({ seed: 4, moves: 10, rules: [virusRule(4, 1, true)] });
    expect(game.count('virus')).toBe(4);
    expect(game.scoreFactor()).toBeCloseTo(0.84);
    const move = game.validMoves()[0];
    const before = game.count('virus');
    const events = game.trySwap(move.a, move.b)!;
    expect(events.some((e) => e.type === 'transform' && e.cell.kind === 'virus')).toBe(true);
    expect(game.count('virus')).toBeGreaterThanOrEqual(before - 4);
    assertSettled(game);
  });

  it('tanks spawn, roll down, and cost moves at the bottom', () => {
    const game = new Game({ seed: 5, moves: 60, rules: [tankRule(1, 9)] });
    let baseHits = 0;
    let shifts = 0;
    while (game.movesLeft > 0) {
      const moves = game.validMoves();
      const before = game.movesLeft;
      const events = game.trySwap(moves[0].a, moves[0].b)!;
      baseHits += events.filter((e) => e.type === 'baseHit').length;
      shifts += events.filter((e) => e.type === 'shift').length;
      for (const e of events) {
        if (e.type === 'baseHit') expect(game.movesLeft).toBeLessThan(before);
      }
      assertSettled(game);
    }
    expect(shifts).toBeGreaterThan(0);
    expect(baseHits).toBeGreaterThan(0);
  });

  it('the final boss switches cartridges off and they come back', () => {
    const game = new Game({
      seed: 6,
      moves: 40,
      rules: [bugRule],
      cartridges: [installed(pipeCartridge), installed(coinCartridge)],
    });
    let disables = 0;
    let sawPipeOff = false;
    while (game.movesLeft > 0) {
      const moves = game.validMoves();
      const events = game.trySwap(moves[0].a, moves[0].b)!;
      disables += events.filter((e) => e.type === 'disable').length;
      if (!game.wrap) sawPipeOff = true;
      assertSettled(game);
    }
    expect(disables).toBeGreaterThan(0);
    expect(sawPipeOff).toBe(true);
    expect(game.disabled.size).toBeLessThanOrEqual(2);
  });

  it('every stage keeps a playable board all the way through', () => {
    for (const stage of STAGES) {
      for (let seed = 1; seed <= 4; seed++) {
        const game = new Game({
          seed,
          moves: stage.moves,
          rules: stage.rules,
          lives: 3,
          cartridges: [installed(pipeCartridge), installed(coinCartridge), installed(spreadCartridge)],
        });
        assertSettled(game);
        while (game.movesLeft > 0) {
          const moves = game.validMoves();
          expect(game.trySwap(moves[seed % moves.length].a, moves[seed % moves.length].b), stage.label).not.toBeNull();
          assertSettled(game);
        }
      }
    }
  });

  it('stages have rising targets and three bosses', () => {
    for (let i = 1; i < STAGES.length; i++) expect(STAGES[i].target).toBeGreaterThan(STAGES[i - 1].target);
    expect(STAGES.filter((s) => s.boss).map((s) => s.boss!.id)).toEqual(Object.keys(BOSSES));
    expect(STAGES[STAGES.length - 1].boss).toBeDefined();
  });
});

describe('cheats', () => {
  it('have unique codes, none of which contains another', () => {
    for (const a of CHEATS) {
      for (const b of CHEATS) {
        if (a === b) continue;
        expect(a.code.join(',').includes(b.code.join(',')), `${a.id} hides ${b.id}`).toBe(false);
      }
    }
  });

  it('are recognised anywhere in a stream of inputs, ignoring earlier mistakes', () => {
    for (const cheat of CHEATS) {
      const recognizer = new CheatRecognizer();
      const stream = ['left', 'up', 'right', ...cheat.code] as const;
      const fired = stream.map((d) => recognizer.input(d));
      expect(fired[fired.length - 1]?.id).toBe(cheat.id);
      expect(fired.slice(0, -1).every((f) => f === null)).toBe(true);
    }
  });

  const newGame = () => new Game({ seed: 9, moves: 10, lives: 3, cartridges: [installed(pipeCartridge)] });

  it('clear removes a colour and leaves a settled board', () => {
    const game = newGame();
    const events = game.useCheat('clear');
    expect(events[0].type).toBe('cheat');
    expect(events.some((e) => e.type === 'destroy' && e.cause === 'cheat')).toBe(true);
    assertSettled(game);
    expect(game.movesLeft).toBe(10);
  });

  it('rewind adds moves and turbo multiplies the next moves only', () => {
    const game = newGame();
    game.useCheat('rewind');
    expect(game.movesLeft).toBe(15);
    game.useCheat('turbo');
    expect(game.scoreFactor()).toBe(3);
    for (let i = 0; i < 3; i++) {
      const move = game.validMoves()[0];
      game.trySwap(move.a, move.b);
    }
    expect(game.scoreFactor()).toBe(1);
  });

  it('recolor merges two colours and settles', () => {
    const game = newGame();
    const events: GameEvent[] = game.useCheat('recolor');
    expect(events.some((e) => e.type === 'transform')).toBe(true);
    expect(game.score).toBeGreaterThan(0);
    assertSettled(game);
  });
});

describe('Run', () => {
  const clearStage = (run: Run) => {
    run.game!.score = run.stage.target;
    return run.checkOutcome();
  };

  it('starts with the three starters, whatever else is unlocked', () => {
    const run = new Run(1);
    expect(run.offers.map((o) => (o.kind === 'life' ? '' : o.cartridge.id)).sort()).toEqual(['ball', 'bomb', 'pipe']);
  });

  it('plays through all stages, rewarding each boss', () => {
    const run = new Run(1);
    const outcomes = [];
    for (let i = 0; i < STAGES.length; i++) {
      const offer = run.offers.findIndex((o) => o.kind !== 'new' || !run.slotsFull);
      run.pick(offer >= 0 ? offer : 0, run.slotsFull ? 0 : undefined);
      outcomes.push(clearStage(run));
    }
    expect(outcomes.filter((o) => o === 'bossDefeated')).toHaveLength(2);
    expect(outcomes[outcomes.length - 1]).toBe('victory');
    expect(run.bossesDefeated).toBe(3);
    expect(run.phase).toBe('victory');
    expect(run.cheatCharges).toBe(4);
  });

  it('costs a life on failure and retries the same stage', () => {
    const run = new Run(1);
    run.pick(0);
    run.game!.movesLeft = 0;
    expect(run.checkOutcome()).toBe('failed');
    expect(run.lives).toBe(2);
    expect(run.stageIndex).toBe(0);
    run.game!.movesLeft = 0;
    run.checkOutcome();
    run.game!.movesLeft = 0;
    expect(run.checkOutcome()).toBe('gameover');
  });

  it('asks which slot to replace when the slots are full', () => {
    const run = new Run(3);
    for (let i = 0; i < MAX_SLOTS; i++) {
      run.offers = [{ kind: 'new', cartridge: ALL_CARTRIDGES[i], level: 1 }];
      run.pick(0);
      run.game!.score = run.stage.target;
      run.checkOutcome();
    }
    expect(run.installed).toHaveLength(MAX_SLOTS);
    run.offers = [{ kind: 'new', cartridge: ALL_CARTRIDGES[5], level: 1 }];
    expect(() => run.pick(0)).toThrow();
    run.pick(0, 1);
    expect(run.installed).toHaveLength(MAX_SLOTS);
    expect(run.installed[1].def).toBe(ALL_CARTRIDGES[5]);
  });

  it('always offers something, even with everything maxed out', () => {
    const run = new Run(4, { unlocked: STARTER_CARTRIDGES });
    run.installed = STARTER_CARTRIDGES.map((c) => installed(c, 3));
    run.offers = [{ kind: 'life' }];
    const lives = run.lives;
    run.pick(0);
    expect(run.lives).toBe(lives + 1);
    run.game!.score = run.stage.target;
    run.checkOutcome();
    expect(run.offers.length).toBeGreaterThan(0);
    expect(run.offers.every((o) => o.kind === 'life')).toBe(true);
  });

  it('only spends a cheat when there is a charge', () => {
    const run = new Run(1);
    run.pick(0);
    expect(run.useCheat('clear')).not.toBeNull();
    expect(run.useCheat('clear')).toBeNull();
  });
});

describe('save', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };

  it('round-trips, and survives missing or broken storage', () => {
    const store = memory();
    const save = emptySave();
    save.bestScore = 99;
    discoverCheat(save, 'turbo');
    writeSave(store, save);
    expect(loadSave(store)).toEqual(save);
    expect(loadSave(null)).toEqual(emptySave());
    expect(loadSave({ getItem: () => '{broken', setItem: () => {} })).toEqual(emptySave());
    expect(loadSave({ getItem: () => { throw new Error('denied'); }, setItem: () => {} })).toEqual(emptySave());
    expect(() => writeSave({ getItem: () => null, setItem: () => { throw new Error('full'); } }, save)).not.toThrow();
  });

  it('unlocks cartridges as progress is made', () => {
    const save = emptySave();
    expect(unlockedCartridges(save).map((c) => c.id)).toEqual(['bomb', 'ball', 'pipe']);
    expect(recordRun(save, { score: 10, bossesDefeated: 0, victory: false }).map((c) => c.id)).toEqual(['coin']);
    expect(recordRun(save, { score: 50, bossesDefeated: 1, victory: false }).map((c) => c.id)).toEqual(['spread']);
    expect(save.bestScore).toBe(50);
    expect(recordRun(save, { score: 5, bossesDefeated: 3, victory: true }).map((c) => c.id).sort()).toEqual(['line', 'lives', 'twin'].sort());
    expect(save.bestScore).toBe(50);
    expect(save.bestBossStreak).toBe(3);
    discoverCheat(save, 'clear');
    discoverCheat(save, 'clear');
    expect(save.discovered).toHaveLength(1);
    discoverCheat(save, 'rewind');
    expect(unlockedCartridges(save)).toHaveLength(ALL_CARTRIDGES.length);
  });

  it('reveals half a code and then the rest, skipping what is known', () => {
    const save = emptySave();
    expect(revealNextPage(save)).toEqual({ id: 'clear', revealed: 4 });
    expect(revealNextPage(save)).toEqual({ id: 'clear', revealed: 8 });
    discoverCheat(save, 'rewind');
    expect(revealNextPage(save)).toEqual({ id: 'turbo', revealed: 3 });
    expect(revealNextPage(save)).toEqual({ id: 'turbo', revealed: 6 });
    expect(revealNextPage(save)).toEqual({ id: 'recolor', revealed: 4 });
    expect(revealNextPage(save)).toEqual({ id: 'recolor', revealed: 8 });
    expect(revealNextPage(save)).toBeNull();
  });
});
