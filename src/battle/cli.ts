/** Balance report: `npm run balance -- [games] [plannerGames] [--cartridges|--choices]`. */
import { Rng } from '../core/rng';
import { aggressiveBot, oneStepBot, plannerBot, playRun, randomBot, sensibleChooser, skipChooser, type BattleBot, type RewardChooser } from './bots';
import { CARTRIDGES, type BattleCartridge } from './cartridges';
import { ENEMIES } from './enemies';

const games = Number(process.argv[2] ?? 200);
const plannerGames = Number(process.argv[3] ?? 40);

const level = Number(process.argv.find((a) => a.startsWith('--level='))?.slice(8) ?? 0);

function report(label: string, count: number, bot: BattleBot, chooser: RewardChooser = sensibleChooser, cartridge: BattleCartridge | null = null, detail = false): void {
  const start = Date.now();
  let wins = 0;
  let turns = 0;
  let fights = 0;
  let chapters = 0;
  const reached = new Map<string, number>();
  const lost = new Map<string, number>();
  for (let seed = 1; seed <= count; seed++) {
    const { run, fights: stats } = playRun(seed * 7919, bot, chooser, cartridge, level);
    if (run.phase === 'victory') wins++;
    chapters += run.chapter;
    for (const f of stats) {
      reached.set(f.enemy, (reached.get(f.enemy) ?? 0) + 1);
      turns += f.turns;
      fights++;
      if (!f.won) lost.set(f.enemy, (lost.get(f.enemy) ?? 0) + 1);
    }
  }
  const pct = ((100 * wins) / count).toFixed(1).padStart(5);
  console.log(`${label.padEnd(12)} win ${pct}%  chapter ${(chapters / count + 1).toFixed(2)}  fights ${(fights / count).toFixed(1)}  turns/fight ${(turns / Math.max(fights, 1)).toFixed(1)}  (${((Date.now() - start) / count).toFixed(0)}ms/game)`);
  if (detail) {
    console.log(`  ${ENEMIES.filter((e) => reached.get(e.id)).map((e) => `${e.name} ${lost.get(e.id) ?? 0}/${reached.get(e.id)}`).join('  ')}`);
  }
}

const rng = new Rng(99);
if (process.argv.includes('--cartridges')) {
  for (const cartridge of CARTRIDGES) report(cartridge.id, games, oneStepBot, sensibleChooser, cartridge);
} else if (process.argv.includes('--choices')) {
  report('no-cards', plannerGames, plannerBot(), skipChooser);
  report('random-pick', plannerGames, plannerBot(), (run) => rng.int(run.offers.length));
  report('sensible', plannerGames, plannerBot());
} else {
  report('random', games, randomBot((n) => rng.int(n)));
  report('aggressive', games, aggressiveBot, sensibleChooser, null, true);
  report('one-step', games, oneStepBot, sensibleChooser, null, true);
  if (plannerGames > 0) report('planner', plannerGames, plannerBot(), sensibleChooser, null, true);
}
