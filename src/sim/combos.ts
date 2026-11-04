import { ALL_CARTRIDGES } from '../cartridges';
import { Game, type Cartridge } from '../core/game';
import { chooseGreedyMove } from './bot';

/** Usage: npm run combos -- [level] [games]. Ranks every three-cartridge build by score. */
const LEVEL = Number(process.argv[2] ?? 2);
const GAMES = Number(process.argv[3] ?? 24);
const MOVES = 15;

function averageScore(cards: Cartridge[]): number {
  let total = 0;
  for (let seed = 1; seed <= GAMES; seed++) {
    const game = new Game({ seed, moves: MOVES, lives: 3, cartridges: cards.map((def) => ({ def, level: LEVEL })) });
    while (game.movesLeft > 0) {
      const move = chooseGreedyMove(game);
      game.trySwap(move.a, move.b);
    }
    total += game.score;
  }
  return Math.round(total / GAMES);
}

const results: { name: string; score: number; cards: Cartridge[] }[] = [];
for (let i = 0; i < ALL_CARTRIDGES.length; i++) {
  for (let j = i + 1; j < ALL_CARTRIDGES.length; j++) {
    for (let k = j + 1; k < ALL_CARTRIDGES.length; k++) {
      const cards = [ALL_CARTRIDGES[i], ALL_CARTRIDGES[j], ALL_CARTRIDGES[k]];
      results.push({ name: cards.map((c) => c.label).join('+'), score: averageScore(cards), cards });
    }
  }
}
results.sort((a, b) => b.score - a.score);
const median = results[Math.floor(results.length / 2)].score;
console.log(`Level ${LEVEL}, ${GAMES} games each, median ${median}`);
console.log('Best:');
for (const r of results.slice(0, 8)) console.log(`  ${r.name.padEnd(18)} ${r.score}  (${(r.score / median).toFixed(2)}x median)`);
console.log('Worst:');
for (const r of results.slice(-5)) console.log(`  ${r.name.padEnd(18)} ${r.score}  (${(r.score / median).toFixed(2)}x median)`);
console.log('Average of builds containing each cartridge:');
const averages = ALL_CARTRIDGES.map((c) => {
  const having = results.filter((r) => r.cards.includes(c));
  return { label: c.label, score: Math.round(having.reduce((sum, r) => sum + r.score, 0) / having.length) };
}).sort((a, b) => b.score - a.score);
for (const a of averages) console.log(`  ${a.label.padEnd(5)} ${a.score}`);
