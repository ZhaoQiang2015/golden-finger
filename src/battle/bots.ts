import { HEIGHT, WIDTH, type Pos } from '../core/types';
import { Battle } from './battle';
import { CARTRIDGES, type BattleCartridge } from './cartridges';
import { BattleRun } from './run';

export type Action =
  | { kind: 'swap'; a: Pos; b: Pos }
  | { kind: 'push'; from: Pos; dx: number; dy: number }
  | { kind: 'card'; uid: number; target: Pos | null };

const TARGET_SAMPLES = 8;

/** Every swap and card, with aimed cards limited to a sample of targets to keep the search small. */
export function legalActions(battle: Battle): Action[] {
  const actions: Action[] = [];
  if (battle.phase !== 'player') return actions;
  if (battle.energy >= battle.swapCost) {
    for (const move of battle.game.validMoves()) actions.push({ kind: 'swap', a: move.a, b: move.b });
  }
  if (battle.enemy.mechanic === 'push') {
    battle.game.forEachCell((cell, from) => {
      if (cell.kind !== 'brick') return;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (battle.canPush(from, dx, dy)) actions.push({ kind: 'push', from, dx, dy });
      }
    });
  }
  const seen = new Set<string>();
  for (const card of battle.hand) {
    if (!battle.canPlay(card) || seen.has(card.def.id)) continue;
    seen.add(card.def.id);
    const { target } = card.def;
    if (target === 'none') {
      actions.push({ kind: 'card', uid: card.uid, target: null });
    } else if (target === 'row') {
      for (let y = 0; y < HEIGHT; y++) actions.push({ kind: 'card', uid: card.uid, target: { x: 0, y } });
    } else if (target === 'column') {
      for (let x = 0; x < WIDTH; x++) actions.push({ kind: 'card', uid: card.uid, target: { x, y: 0 } });
    } else {
      for (const pos of samplePositions(battle)) actions.push({ kind: 'card', uid: card.uid, target: pos });
    }
  }
  return actions;
}

/** Prefers cells that hold a threat, then fills up with spread-out cells. */
function samplePositions(battle: Battle): Pos[] {
  const picks: Pos[] = [];
  battle.game.forEachCell((cell, pos) => {
    if (cell.mark || cell.kind === 'tank' || cell.kind === 'virus') picks.push(pos);
  });
  const threats = picks.slice(0, TARGET_SAMPLES / 2);
  for (let i = threats.length; i < TARGET_SAMPLES; i++) {
    const n = i * 23 + battle.turn * 7;
    threats.push({ x: n % WIDTH, y: Math.floor(n / WIDTH) % HEIGHT });
  }
  return threats;
}

export function apply(battle: Battle, action: Action): void {
  if (action.kind === 'swap') battle.swap(action.a, action.b);
  else if (action.kind === 'push') battle.push(action.from, action.dx, action.dy);
  else battle.playCard(action.uid, action.target);
}

/** How good a position is once the enemy has answered it. */
export function evaluate(battle: Battle): number {
  const after = battle.clone();
  after.endTurn();
  if (after.phase === 'won') return 100000 + after.hp;
  if (after.phase === 'lost') return -100000 - after.enemyHp;
  return (
    after.hp * 3 -
    after.enemyHp * 1.5 -
    after.game.count('virus') * 2 -
    after.game.count('brick') * 0.5 -
    after.game.count('tank') * 6 +
    specialsOn(after) * 2 +
    Math.min(after.hand.length, 5)
  );
}

function specialsOn(battle: Battle): number {
  let n = 0;
  battle.game.forEachCell((cell) => {
    if (cell.special) n++;
  });
  return n;
}

export type BattleBot = (battle: Battle) => Action | null;

export function randomBot(pick: (n: number) => number): BattleBot {
  return (battle) => {
    const actions = legalActions(battle);
    return actions.length > 0 ? actions[pick(actions.length)] : null;
  };
}

/** Takes whatever hits hardest right now, with no thought for defence or the next turn. */
export const aggressiveBot: BattleBot = (battle) => {
  let best: Action | null = null;
  let bestHp = Infinity;
  for (const action of legalActions(battle)) {
    const copy = battle.clone();
    apply(copy, action);
    if (copy.enemyHp < bestHp) {
      bestHp = copy.enemyHp;
      best = action;
    }
  }
  return best;
};

/** Sensible but looks one action ahead: it scores each option against the enemy's reply. */
export const oneStepBot: BattleBot = (battle) => oneStepAction(battle) ?? legalActions(battle)[0] ?? null;

/** The best action if any beats doing nothing. */
function oneStepAction(battle: Battle): Action | null {
  let best: Action | null = null;
  let bestValue = evaluate(battle);
  for (const action of legalActions(battle)) {
    const copy = battle.clone();
    apply(copy, action);
    const value = copy.phase === 'won' ? 200000 : evaluate(copy);
    if (value > bestValue) {
      bestValue = value;
      best = action;
    }
  }
  return best;
}

/**
 * Looks ahead through the rest of the turn. A single lucky refill must not decide a move, so the
 * best few options are each played out several times against different refills and then averaged.
 */
export function plannerBot(shortlist = 4, samples = 3): BattleBot {
  const finishTurn = (state: Battle): number => {
    for (let i = 0; i < 4 && state.phase === 'player'; i++) {
      const action = oneStepAction(state);
      if (!action) break;
      apply(state, action);
    }
    return state.phase === 'won' ? 200000 : evaluate(state);
  };
  return (battle) => {
    const options = legalActions(battle).map((action) => {
      const state = battle.clone();
      apply(state, action);
      return { action, value: state.phase === 'won' ? 200000 : evaluate(state) };
    });
    if (options.length === 0) return null;
    options.sort((a, b) => b.value - a.value);
    let best = options[0].action;
    let bestValue = -Infinity;
    for (const { action } of options.slice(0, shortlist)) {
      let total = 0;
      for (let i = 0; i < samples; i++) {
        const state = battle.clone();
        apply(state, action);
        total += finishTurn(state);
      }
      if (total / samples > bestValue) {
        bestValue = total / samples;
        best = action;
      }
    }
    return best;
  };
}

export interface FightStats {
  won: boolean;
  turns: number;
  hpLeft: number;
}

const MAX_TURNS = 60;
const MAX_ACTIONS_PER_TURN = 30;

export function playBattle(battle: Battle, bot: BattleBot): FightStats {
  while (battle.phase === 'player' && battle.turn <= MAX_TURNS) {
    for (let i = 0; i < MAX_ACTIONS_PER_TURN && battle.phase === 'player'; i++) {
      const action = bot(battle);
      if (!action) break;
      const before = `${battle.energy}/${battle.hand.length}/${battle.enemyHp}/${battle.shield}`;
      apply(battle, action);
      if (`${battle.energy}/${battle.hand.length}/${battle.enemyHp}/${battle.shield}` === before) break;
    }
    battle.endTurn();
  }
  return { won: battle.phase === 'won', turns: battle.turn, hpLeft: battle.hp };
}

export type RewardChooser = (run: BattleRun) => number | null;

const CARD_ORDER = ['snowball', 'fuse', 'chainpower', 'fortify', 'rainbowmaker', 'makebomb', 'shieldblast', 'makeline', 'colorbomb', 'uppercut', 'wall', 'bigbomb', 'line', 'chomp', 'freeze', 'turbo', 'spread', 'power', 'combo', 'vamp', 'weaken', 'twin', 'paint', 'bomb', 'ball', 'pipe', 'defuse', 'lives', 'bash', 'guardup', 'redtide', 'bluetide', 'redraw', 'quake', 'charge'];

/** Prefers what suits the cartridge, then a simple order of general strength. */
export const sensibleChooser: RewardChooser = (run) => {
  const liked = run.offers.findIndex((card) => run.fits(card));
  if (liked >= 0) return liked;
  const ranks = run.offers.map((card) => CARD_ORDER.indexOf(card.id));
  return ranks.indexOf(Math.min(...ranks));
};

export const skipChooser: RewardChooser = () => null;

export interface RunResult {
  run: BattleRun;
  fights: (FightStats & { enemy: string })[];
}

/** Walks a whole run with simple habits outside of combat, so that only fights decide the result. */
export function playRun(seed: number, bot: BattleBot, chooser: RewardChooser, cartridge: BattleCartridge | null = null, level = 0): RunResult {
  const run = new BattleRun(seed, { cartridge: cartridge ?? CARTRIDGES[seed % CARTRIDGES.length], level });
  const fights: RunResult['fights'] = [];
  const hurt = () => run.hp < run.maxHp * 0.55;
  for (let guard = 0; guard < 200; guard++) {
    if (run.phase === 'battle') {
      fights.push({ ...playBattle(run.battle, bot), enemy: run.battle.enemy.id });
      if (run.battle.phase === 'player') return { run, fights }; // Out of turns: counts as a loss.
      run.settle();
    } else if (run.phase === 'reward') {
      if (run.offers.length > 0) run.choose(chooser(run));
      else run.chooseRelic(0);
    } else if (run.phase === 'map') {
      run.enter(chooseDoor(run, hurt()));
    } else if (run.phase === 'rest') {
      run.restHeal();
    } else if (run.phase === 'shop') {
      shopHabits(run, hurt());
      run.leave();
    } else if (run.phase === 'forge') {
      run.chooseMod(run.modOffers.length > 0 ? 0 : null);
    } else if (run.phase === 'event') {
      const usable = run.event!.choices.find((c) => !c.can || c.can(run))!;
      const result = usable.apply(run);
      if (typeof result !== 'string') {
        if (result.pickCard === 'remove' && run.deck.length > 4) run.removeCard(0);
        if (result.pickCard === 'copy') run.deck.push(run.deck[run.deck.length - 1]);
      }
      run.leave();
    } else {
      break;
    }
  }
  return { run, fights };
}

function chooseDoor(run: BattleRun, hurt: boolean): number {
  const prefer: string[] = hurt ? ['rest', 'event', 'shop', 'forge', 'fight', 'elite', 'boss'] : ['forge', 'elite', 'shop', 'event', 'fight', 'rest', 'boss'];
  const ranks = run.doors.map((door) => prefer.indexOf(door.kind));
  return ranks.indexOf(Math.min(...ranks));
}

function shopHabits(run: BattleRun, hurt: boolean): void {
  if (hurt) while (run.buyHeal() && run.hp < run.maxHp * 0.7);
  run.buyRelic();
  run.buyMod();
  run.shop?.cards.forEach((item, i) => {
    if (run.fits(item.card)) run.buyCard(i);
  });
}
