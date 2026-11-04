import type { Game, Move } from '../core/game';

/**
 * Tries each legal move on a copy of the board and keeps the best. The copies use different
 * refills from the real game, so the bot gets no knowledge of what will fall next.
 */
export function chooseGreedyMove(game: Game): Move {
  let best: Move | null = null;
  let bestScore = -1;
  for (const move of game.validMoves()) {
    const copy = game.clone();
    copy.trySwap(move.a, move.b);
    if (copy.score > bestScore) {
      bestScore = copy.score;
      best = move;
    }
  }
  if (!best) throw new Error('Game left without a legal move');
  return best;
}

export function chooseRandomMove(game: Game): Move {
  const moves = game.validMoves();
  return moves[game.random().int(moves.length)];
}
