import { ALL_CARTRIDGES, STARTER_CARTRIDGES } from '../cartridges';
import type { Cartridge, Game } from '../core/game';
import { Rng } from '../core/rng';
import { Run } from '../run/run';
import { STAGES } from '../run/stages';
import { chooseGreedyMove, chooseRandomMove } from './bot';

/**
 * Usage: npm run sim -- [runs] [cards]
 * Bots do not use cheat codes. They also see no future refills, but a person can plan ahead,
 * so treat these as bounds on what a player might do, not a prediction of one.
 */
const RUNS = Number(process.argv[2] ?? 200);
const SHOW_CARDS = process.argv[3] === 'cards';

type Chooser = typeof chooseGreedyMove;
type Policy = 'random' | 'build';

function pickOffer(run: Run, rng: Rng, policy: Policy): void {
  if (policy === 'random') {
    const index = rng.int(run.offers.length);
    const needsSlot = run.offers[index].kind === 'new' && run.slotsFull;
    run.pick(index, needsSlot ? rng.int(run.installed.length) : undefined);
    return;
  }
  // Fill the slots first, then keep upgrading what is already there.
  const wanted = run.offers.findIndex((o) => (run.slotsFull ? o.kind === 'upgrade' : o.kind === 'new'));
  const fallback = run.offers.findIndex((o) => o.kind !== 'new' || !run.slotsFull);
  const index = wanted >= 0 ? wanted : fallback >= 0 ? fallback : 0;
  const needsSlot = run.offers[index].kind === 'new' && run.slotsFull;
  run.pick(index, needsSlot ? 0 : undefined);
}

function playRun(seed: number, choose: Chooser, policy: Policy, unlocked: readonly Cartridge[]): Run {
  const rng = new Rng(seed ^ 0x5bd1e995);
  const run = new Run(seed, { unlocked });
  while (run.phase !== 'victory' && run.phase !== 'gameover') {
    if (run.phase === 'pick') {
      pickOffer(run, rng, policy);
      continue;
    }
    const game: Game = run.game!;
    const move = choose(game);
    if (!game.trySwap(move.a, move.b)) throw new Error('Bot chose an illegal move');
    run.checkOutcome();
  }
  return run;
}

function report(label: string, choose: Chooser, policy: Policy, unlocked: readonly Cartridge[] = ALL_CARTRIDGES): void {
  const ended = new Array<number>(STAGES.length + 1).fill(0);
  let wins = 0;
  let bosses = 0;
  const cardRuns = new Map<string, { runs: number; deep: number }>();
  for (let seed = 1; seed <= RUNS; seed++) {
    const run = playRun(seed, choose, policy, unlocked);
    ended[run.stageIndex]++;
    bosses += run.bossesDefeated;
    if (run.phase === 'victory') wins++;
    for (const { def } of run.installed) {
      const entry = cardRuns.get(def.id) ?? { runs: 0, deep: 0 };
      entry.runs++;
      entry.deep += run.stageIndex;
      cardRuns.set(def.id, entry);
    }
  }
  const labels = [...STAGES.map((s) => s.label), 'WIN'];
  console.log(`\n${label}: win ${((wins / RUNS) * 100).toFixed(1)}%, bosses per run ${(bosses / RUNS).toFixed(2)}`);
  console.log(`  ended at: ${labels.map((l, i) => `${l}:${ended[i]}`).join(' ')}`);
  if (SHOW_CARDS) {
    console.log('  average stage reached, by cartridge held at the end:');
    for (const c of ALL_CARTRIDGES) {
      const entry = cardRuns.get(c.id);
      if (entry) console.log(`    ${c.label.padEnd(5)} held ${String(entry.runs).padStart(4)}  avg stage ${(entry.deep / entry.runs).toFixed(2)}`);
    }
  }
}

console.log(`${RUNS} runs each, ${STAGES.length} stages, targets ${STAGES.map((s) => s.target).join(' ')}`);
report('greedy, builds sensibly', chooseGreedyMove, 'build');
report('greedy, picks at random', chooseGreedyMove, 'random');
report('random moves, builds sensibly', chooseRandomMove, 'build');
report('new player: greedy, starters only', chooseGreedyMove, 'build', STARTER_CARTRIDGES);
report('new player: random moves, starters only', chooseRandomMove, 'build', STARTER_CARTRIDGES);
