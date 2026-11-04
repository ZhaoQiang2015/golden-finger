import { describe, expect, it } from 'vitest';
import { Battle, BONUS_ENERGY_CAP, ENERGY_PER_TURN, GEM_ATTACK, GEM_DRAW, GEM_ENERGY, GEM_HEAL, GEM_SHIELD } from '../src/battle/battle';
import { legalActions, oneStepBot, playBattle, playRun, plannerBot, randomBot, sensibleChooser, aggressiveBot } from '../src/battle/bots';
import { CARDS, REWARD_POOL, STARTER_DECK, type CardDef } from '../src/battle/cards';
import { CARTRIDGES } from '../src/battle/cartridges';
import { CHAPTERS, enemyById, ENEMIES, mutated, type EnemyAction, type EnemyDef, type EnemyHead } from '../src/battle/enemies';
import { BattleRun, rateFight, COINS_FIGHT, PRICE_HEAL, PRICE_RELIC, PRICE_REMOVE, REST_HEAL_RATIO, START_HP, STEPS_PER_CHAPTER } from '../src/battle/run';
import { EVENTS } from '../src/battle/events';
import { baseMods, GEM_MODS, specialFor } from '../src/battle/gems';
import { MUTATORS } from '../src/battle/mutators';
import { ACHIEVEMENTS, emptyStats, locksFor } from '../src/battle/progress';
import { Game } from '../src/core/game';
import { RELIC_POOL, RELICS, type Relic } from '../src/battle/relics';
import { HEIGHT, WIDTH, type Cell, type MatchGroup } from '../src/core/types';
import { Rng } from '../src/core/rng';

function dummy(pattern: EnemyAction[][], hp = 1000): EnemyDef {
  return { id: 'dummy', name: 'dummy', art: 'brick', hp, blurb: '', pattern };
}

const IDLE: EnemyAction[][] = [[{ kind: 'buff', strength: 0 }]];

function battle(pattern = IDLE, deck: readonly CardDef[] = STARTER_DECK, seed = 3, hp = 1000): Battle {
  return new Battle({ seed, enemy: dummy(pattern, hp), deck, hp: 50, maxHp: 70 });
}

/** Fills the board so no colours line up, with a controlled corner for each test. */
function stripes(b: Battle): void {
  const colors = [GEM_ATTACK, GEM_SHIELD, GEM_HEAL, GEM_ENERGY, GEM_DRAW];
  b.game.forEachCell((cell, pos) => {
    cell.color = colors[(pos.x + pos.y * 2) % 5];
    cell.kind = 'gem';
    cell.mark = false;
  });
}

/** Sets row 0 to X X _ X so that swapping the third cell with the one below it makes a match. */
function readyMatch(b: Battle, color: number): void {
  stripes(b);
  const row = b.game.board[0];
  (row[0] as Cell).color = color;
  (row[1] as Cell).color = color;
  (b.game.board[1][2] as Cell).color = color;
  (row[2] as Cell).color = (color + 1) % 5;
  (row[3] as Cell).color = (color + 2) % 5;
}

const SWAP = { a: { x: 2, y: 0 }, b: { x: 2, y: 1 } };

function clearRefills(events: ReturnType<Battle['swap']>): number {
  return (events ?? []).filter((e) => e.type === 'match').length;
}

function card(b: Battle, def: CardDef, uid = 500): number {
  b.hand.push({ uid, def });
  return uid;
}

describe('gems pay out', () => {
  it('a red match hurts the enemy and costs one energy', () => {
    const b = battle();
    readyMatch(b, GEM_ATTACK);
    const events = b.swap(SWAP.a, SWAP.b);
    expect(clearRefills(events)).toBeGreaterThan(0);
    expect(b.enemyHp).toBeLessThanOrEqual(994);
    expect(b.energy).toBeLessThanOrEqual(ENERGY_PER_TURN - 1 + BONUS_ENERGY_CAP);
  });

  it('a blue match gives shield', () => {
    const b = battle();
    readyMatch(b, GEM_SHIELD);
    b.swap(SWAP.a, SWAP.b);
    expect(b.shield).toBeGreaterThanOrEqual(6);
  });

  it('a green match heals, never above the maximum', () => {
    const b = battle();
    readyMatch(b, GEM_HEAL);
    b.swap(SWAP.a, SWAP.b);
    expect(b.hp).toBeGreaterThan(50);
    expect(b.hp).toBeLessThanOrEqual(70);
  });

  it('a yellow match refunds the swap, up to the cap each turn', () => {
    const b = battle();
    readyMatch(b, GEM_ENERGY);
    b.swap(SWAP.a, SWAP.b);
    expect(b.energy).toBe(ENERGY_PER_TURN);
    expect(b.bonusEnergy).toBe(1);
    readyMatch(b, GEM_ENERGY);
    b.swap(SWAP.a, SWAP.b);
    expect(b.energy).toBe(ENERGY_PER_TURN - 1);
  });

  it('a purple match draws a card', () => {
    const b = battle();
    const before = b.hand.length;
    readyMatch(b, GEM_DRAW);
    b.swap(SWAP.a, SWAP.b);
    expect(b.hand.length).toBeGreaterThan(before);
  });

  it('a swap with no match costs nothing and changes nothing', () => {
    const b = battle();
    stripes(b);
    expect(b.swap({ x: 0, y: 7 }, { x: 1, y: 7 })).toBeNull();
    expect(b.energy).toBe(ENERGY_PER_TURN);
  });

  it('no swap is possible without energy', () => {
    const b = battle();
    readyMatch(b, GEM_ATTACK);
    b.energy = 0;
    expect(b.swap(SWAP.a, SWAP.b)).toBeNull();
  });
});

describe('turns', () => {
  it('shield blocks attacks and is gone next turn', () => {
    const b = battle([[{ kind: 'attack', damage: 10 }]]);
    b.addShield(6);
    b.endTurn();
    expect(b.hp).toBe(46);
    expect(b.shield).toBe(0);
  });

  it('multi-hit attacks strike separately', () => {
    const b = battle([[{ kind: 'attack', damage: 5, hits: 3 }]]);
    b.addShield(5);
    b.endTurn();
    expect(b.hp).toBe(40);
  });

  it('refills energy and draws four cards each turn, discarding the old hand', () => {
    const b = battle();
    b.energy = 0;
    const uid = b.hand[0].uid;
    b.endTurn();
    expect(b.energy).toBe(ENERGY_PER_TURN);
    expect(b.hand.length).toBe(4);
    expect(b.discard.some((c) => c.uid === uid) || b.hand.some((c) => c.uid === uid)).toBe(true);
  });

  it('the draw pile reshuffles from the discard when it runs out', () => {
    const b = battle();
    for (let i = 0; i < 5; i++) b.endTurn();
    expect(b.hand.length + b.drawPile.length + b.discard.length).toBe(STARTER_DECK.length);
  });

  it('an enemy dying ends the fight at once, and it never acts', () => {
    const b = battle([[{ kind: 'attack', damage: 99 }]], STARTER_DECK, 3, 5);
    b.hitEnemy(5);
    expect(b.phase).toBe('won');
    expect(b.endTurn()).toEqual([]);
    expect(b.hp).toBe(50);
  });

  it('losing all health loses the fight', () => {
    const b = battle([[{ kind: 'attack', damage: 200 }]]);
    b.endTurn();
    expect(b.phase).toBe('lost');
    expect(b.hp).toBe(0);
  });

  it('the same seed replays the same fight', () => {
    const play = () => {
      const b = new Battle({ seed: 42, enemy: ENEMIES[1], deck: STARTER_DECK, hp: 70, maxHp: 70 });
      const log: string[] = [];
      for (let i = 0; i < 5; i++) {
        const move = b.game.validMoves()[0];
        b.swap(move.a, move.b);
        b.endTurn();
        log.push(`${b.enemyHp}/${b.hp}/${b.marksLeft}/${b.hand.map((c) => c.def.id).join()}`);
      }
      return log;
    };
    expect(play()).toEqual(play());
  });
});

describe('enemy intents', () => {
  it('crosshairs show the coming damage and fire when left alone', () => {
    const b = battle([[{ kind: 'aim', count: 4, damage: 3 }]]);
    expect(b.marksLeft).toBe(4);
    expect(b.incomingDamage()).toBe(12);
    b.endTurn();
    expect(b.hp).toBe(38);
  });

  it('clearing a marked gem removes that part of the hit', () => {
    const b = battle([[{ kind: 'aim', count: 2, damage: 5 }]]);
    const marked: { x: number; y: number }[] = [];
    b.game.forEachCell((cell, pos) => {
      if (cell.mark) marked.push(pos);
    });
    const uid = card(b, CARDS.bomb);
    b.playCard(uid, marked[0]);
    expect(b.incomingDamage()).toBeLessThanOrEqual(5);
    const left = b.marksLeft;
    const hp = b.hp;
    b.endTurn();
    expect(hp - b.hp).toBe(left * 5);
  });

  it('a column attack marks the whole column', () => {
    const b = battle([[{ kind: 'column', damage: 2 }]]);
    expect(b.marksLeft).toBe(HEIGHT);
    expect(b.incomingDamage()).toBe(HEIGHT * 2);
  });

  it('walls and viruses land on the board', () => {
    const b = battle([[{ kind: 'wall', count: 3, hp: 1 }, { kind: 'infect', count: 2 }]]);
    b.endTurn();
    expect(b.game.count('brick')).toBeGreaterThanOrEqual(3);
    expect(b.game.count('virus')).toBeGreaterThanOrEqual(2);
  });

  it('viruses hurt and spread each turn', () => {
    const b = battle([[{ kind: 'infect', count: 2 }], ...IDLE, ...IDLE]);
    b.endTurn();
    const count = b.game.count('virus');
    const hp = b.hp;
    b.endTurn();
    expect(b.hp).toBeLessThan(hp);
    expect(b.game.count('virus')).toBeGreaterThanOrEqual(count);
  });

  it('a tank rolls down and hits on arrival', () => {
    const b = battle([[{ kind: 'tank', hp: 9, damage: 17 }], ...IDLE, ...IDLE, ...IDLE, ...IDLE, ...IDLE]);
    b.endTurn();
    expect(b.game.count('tank')).toBe(1);
    expect(b.turnsUntilTank()).toBe(4);
    for (let i = 0; i < 6 && b.game.count('tank') > 0; i++) b.endTurn();
    expect(b.game.count('tank')).toBe(0);
    expect(b.hp).toBe(50 - 17);
  });

  it('buffs raise later attacks, and the text says so', () => {
    const b = battle([[{ kind: 'buff', strength: 3 }], [{ kind: 'attack', damage: 5 }]]);
    b.endTurn();
    expect(b.intentText).toBe('攻击 8');
    b.endTurn();
    expect(b.hp).toBe(42);
  });

  it('enemies switch pattern when they drop below half', () => {
    const def: EnemyDef = { ...dummy([[{ kind: 'attack', damage: 1 }]], 100), enraged: [[{ kind: 'attack', damage: 9 }]] };
    const b = new Battle({ seed: 1, enemy: def, deck: STARTER_DECK, hp: 50, maxHp: 70 });
    b.endTurn();
    expect(b.intentText).toBe('攻击 1');
    b.hitEnemy(60);
    b.endTurn();
    expect(b.intentText).toBe('攻击 9');
  });
});

describe('cards', () => {
  it('every card can be played without error, and a used card leaves the hand', () => {
    for (const def of Object.values(CARDS) as CardDef[]) {
      const b = battle();
      b.energy = 5;
      const uid = card(b, def);
      const target = def.target === 'none' ? null : { x: 4, y: 4 };
      expect(b.playCard(uid, target), def.id).not.toBeNull();
      expect(b.hand.some((c) => c.uid === uid), def.id).toBe(false);
    }
  });

  it('cards that aim must have a target, and cost must be affordable', () => {
    const b = battle();
    const uid = card(b, CARDS.bomb);
    expect(b.playCard(uid, null)).toBeNull();
    b.energy = 0;
    expect(b.playCard(uid, { x: 1, y: 1 })).toBeNull();
    expect(b.hand.some((c) => c.uid === uid)).toBe(true);
  });

  it('the area shown while aiming is what the card actually hits', () => {
    for (const def of [CARDS.bomb, CARDS.chomp, CARDS.line, CARDS.spread] as CardDef[]) {
      const b = battle();
      stripes(b);
      b.energy = 5;
      const target = { x: 3, y: 3 };
      const area = def.area!(b.game, target);
      const ids = new Set(area.map((p) => b.game.board[p.y][p.x]!.id));
      const uid = card(b, def);
      const events = b.playCard(uid, target)!;
      const first = events.find((e) => e.type === 'destroy');
      expect(first?.type === 'destroy' && first.cells.map((c) => c.id).every((id) => ids.has(id)), def.id).toBe(true);
      expect(first?.type === 'destroy' && first.cells.length, def.id).toBe(ids.size);
    }
  });

  it('gems a bomb destroys pay out like matched ones', () => {
    const b = battle();
    stripes(b);
    const uid = card(b, CARDS.bomb);
    b.playCard(uid, { x: 4, y: 4 });
    expect(b.enemyHp).toBeLessThan(1000);
    expect(b.shield).toBeGreaterThan(0);
  });

  it('paint recolours the neighbours and keeps their crosshairs', () => {
    const b = battle();
    stripes(b);
    b.game.board[3][4]!.mark = true;
    const color = b.game.board[4][4]!.color;
    const uid = card(b, CARDS.paint);
    const events = b.playCard(uid, { x: 4, y: 4 })!;
    const transforms = events.filter((e) => e.type === 'transform');
    expect(transforms.length).toBe(4);
    for (const e of transforms) if (e.type === 'transform') expect(e.cell.color).toBe(color);
  });

  it('twin plays the next card twice', () => {
    const b = battle();
    const twin = card(b, CARDS.twin, 501);
    const punch = card(b, CARDS.punch, 502);
    b.playCard(twin, null);
    b.playCard(punch, null);
    expect(b.enemyHp).toBe(1000 - 8);
  });

  it('power adds to each red gem for one turn only', () => {
    const b = battle();
    const uid = card(b, CARDS.power);
    b.playCard(uid, null);
    expect(b.attackBonus).toBe(2);
    b.endTurn();
    expect(b.attackBonus).toBe(0);
  });

  it('pipe connects the edges for one turn', () => {
    const b = battle();
    const uid = card(b, CARDS.pipe);
    b.playCard(uid, null);
    expect(b.game.wrap).toBe(true);
    b.endTurn();
    expect(b.game.wrap).toBe(false);
  });

  it('defuse removes crosshairs', () => {
    const b = battle([[{ kind: 'aim', count: 5, damage: 5 }]]);
    const uid = card(b, CARDS.defuse);
    b.playCard(uid, null);
    expect(b.marksLeft).toBe(0);
    expect(b.incomingDamage()).toBe(0);
  });

  it('exhausting cards never come back during the fight', () => {
    const b = battle();
    const uid = card(b, CARDS.turbo);
    b.playCard(uid, null);
    expect(b.exhausted.some((c) => c.uid === uid)).toBe(true);
    for (let i = 0; i < 6; i++) {
      b.endTurn();
      expect(b.hand.some((c) => c.uid === uid)).toBe(false);
    }
  });

  it('the hand never goes above its limit', () => {
    const b = battle();
    b.draw(50);
    expect(b.hand.length).toBeLessThanOrEqual(6);
  });
});

describe('a run', () => {
  const start = (seed = 5) => new BattleRun(seed, { cartridge: CARTRIDGES[0] });
  const win = (run: BattleRun) => {
    run.battle.hitEnemy(999999);
    run.settle();
  };
  const toBoss = (run: BattleRun) => {
    win(run);
    run.choose(null);
    if (run.phase === 'reward') run.chooseRelic(null);
    if (run.phase === 'forge') run.chooseMod(null);
    for (let guard = 0; guard < 30 && run.doors[0]?.kind !== 'boss'; guard++) {
      run.enter(run.doors.findIndex((d) => d.kind === 'fight'));
      win(run);
      run.choose(null);
      if (run.phase === 'reward') run.chooseRelic(null);
      if (run.phase === 'forge') run.chooseMod(null);
    }
  };

  it('carries health, coins and deck from fight to fight', () => {
    const run = start();
    run.battle.hp = 40;
    win(run);
    expect(run.phase).toBe('reward');
    expect(run.offers.length).toBe(3);
    expect(run.coins).toBe(COINS_FIGHT); // Hurt badly, so no rating bonus.
    const offered = run.offers[0];
    run.choose(0);
    expect(run.deck).toContain(offered);
    expect(run.phase).toBe('map');
    run.enter(run.doors.findIndex((d) => d.kind === 'fight'));
    expect(run.battle.hp).toBe(40);
      });

  it('every step offers a fight, and the boss waits at the end of the chapter', () => {
    const run = start();
    win(run);
    run.choose(null);
    for (let step = 1; step < STEPS_PER_CHAPTER; step++) {
      expect(run.step).toBe(step);
      expect(run.doors.some((d) => d.kind === 'fight')).toBe(true);
      expect(run.doors.length).toBeGreaterThanOrEqual(2);
      run.enter(run.doors.findIndex((d) => d.kind === 'fight'));
      win(run);
      run.choose(null);
    }
    expect(run.doors.map((d) => d.kind)).toEqual(['boss']);
    expect(run.doors[0].enemy).toBe(run.bosses[0]);
  });

  it('beating a boss opens the next chapter, gives a relic and heals', () => {
    const run = start();
    toBoss(run);
    run.enter(0);
    run.battle.hp = 10;
    win(run);
    expect(run.hp).toBeGreaterThan(10);
    expect(run.relicOffers.length).toBe(2);
    run.choose(null);
    expect(run.phase).toBe('reward');
    run.chooseRelic(0);
    expect(run.relics.length).toBe(1);
    expect(run.phase).toBe('forge');
    expect(run.modOffers.length).toBe(3);
    run.chooseMod(0);
    expect(run.gemMods.length).toBe(1);
    expect(run.chapter).toBe(1);
    expect(run.step).toBe(0);
    expect(run.doors[0].enemy && CHAPTERS[1].normals).toContain(run.doors[0].enemy);
  });

  it('beating the last boss wins; dying loses', () => {
    const run = new BattleRun(5, { cartridge: CARTRIDGES[0], chapters: [CHAPTERS[0]] });
    toBoss(run);
    run.enter(0);
    win(run);
    expect(run.phase).toBe('victory');
    const lost = new BattleRun(6, { cartridge: CARTRIDGES[0], firstEnemy: dummy([[{ kind: 'attack', damage: 500 }]]) });
    lost.battle.endTurn();
    lost.settle();
    expect(lost.phase).toBe('gameover');
  });

  it('rest heals a share of health or thins the deck', () => {
    const run = start();
    win(run);
    run.choose(null);
    run.doors = [{ kind: 'rest' }];
    run.hp = 20;
    run.enter(0);
    expect(run.phase).toBe('rest');
    run.restHeal();
    expect(run.hp).toBe(20 + Math.round(run.maxHp * REST_HEAL_RATIO));
    expect(run.phase).toBe('map');
  });

  it('the shop charges for what it sells and cannot be overdrawn', () => {
    const run = start();
    win(run);
    run.choose(null);
    run.doors = [{ kind: 'shop' }];
    run.enter(0);
    run.coins = 0;
    expect(run.buyCard(0)).toBe(false);
    expect(run.buyRelic()).toBe(false);
    expect(run.buyHeal()).toBe(false);
    run.coins = 500;
    run.hp = 30;
    const deck = run.deck.length;
    expect(run.buyCard(0)).toBe(true);
    expect(run.buyCard(0)).toBe(false);
    expect(run.deck.length).toBe(deck + 1);
    expect(run.buyRelic()).toBe(true);
    expect(run.relics.length).toBe(1);
    expect(run.buyHeal()).toBe(true);
    expect(run.buyRemoval(0)).toBe(true);
    expect(run.buyRemoval(0)).toBe(false);
    expect(run.coins).toBe(500 - run.shop!.cards[0].price - PRICE_RELIC - PRICE_HEAL - PRICE_REMOVE);
    expect(run.buyMod()).toBe(run.coins >= 80);
  });

  it('every event choice works and returns text or a card request', () => {
    for (const event of EVENTS) {
      for (const choice of event.choices) {
        const run = start();
        run.coins = 200;
        const result = choice.apply(run);
        expect(typeof result === 'string' || Boolean(result.pickCard), event.id).toBe(true);
        expect(run.hp, event.id).toBeGreaterThan(0);
        expect(run.hp, event.id).toBeLessThanOrEqual(run.maxHp);
      }
    }
  });

  it('a saved run comes back identical', () => {
    const run = start();
    win(run);
    run.choose(0);
    run.relics.push(RELICS.winHeal);
    run.hp = 33;
    const save = JSON.parse(JSON.stringify(run.serialize()));
    const back = BattleRun.restore(save)!;
    expect(back.phase).toBe('map');
    expect(back.deck.map((c) => c.id)).toEqual(run.deck.map((c) => c.id));
    expect(back.hp).toBe(33);
    expect(back.coins).toBe(run.coins);
    expect(back.relics).toEqual(run.relics);
    expect(back.doors.map((d) => d.kind)).toEqual(run.doors.map((d) => d.kind));
    expect(back.doors.map((d) => d.enemy?.id)).toEqual(run.doors.map((d) => d.enemy?.id));
    back.enter(0);
    expect(['battle', 'rest', 'shop', 'event']).toContain(back.phase);
  });

  it('a damaged save is refused rather than crashing', () => {
    const run = start();
    win(run);
    run.choose(null);
    const save = run.serialize()!;
    expect(BattleRun.restore({ ...save, cartridge: 'nope' })).toBeNull();
    expect(BattleRun.restore({ ...save, deck: ['nope'] })).toBeNull();
  });

  it('every reward card has its text', () => {
    for (const def of REWARD_POOL) {
      expect(def.name.length, def.id).toBeGreaterThan(0);
      expect(def.short.length, def.id).toBeLessThanOrEqual(7);
      expect(def.text.length, def.id).toBeGreaterThan(0);
    }
  });
});

describe('mechanic enemies', () => {
  const brickAt = (b: Battle, x: number, y: number) => {
    readyMatch(b, GEM_DRAW); // Leaves one legal swap, so the board never needs a reshuffle.
    b.game.board[y][x] = b.game.newCell(-1, 'brick', { hp: 1 });
  };
  const pusher = (): Battle => new Battle({ seed: 3, enemy: { ...dummy(IDLE), mechanic: 'push' }, deck: STARTER_DECK, hp: 50, maxHp: 70 });

  it('a brick slides where it is pushed, trading places with the gem', () => {
    const b = pusher();
    brickAt(b, 3, 3);
    const gem = b.game.board[3][4]!.id;
    const events = b.push({ x: 3, y: 3 }, 1, 0)!;
    expect(events.some((e) => e.type === 'shift')).toBe(true);
    expect(b.energy).toBe(ENERGY_PER_TURN - 1);
    expect(b.game.board[3][4]?.kind).toBe('brick');
    // The gem moved back, unless it matched away on arrival.
    expect(b.game.board[3][3]?.id === gem || events.some((e) => e.type === 'match')).toBe(true);
  });

  it('a brick pushed off the edge is gone and hits the enemy', () => {
    const b = pusher();
    brickAt(b, 0, 3);
    const hp = b.enemyHp;
    b.push({ x: 0, y: 3 }, -1, 0);
    expect(b.enemyHp).toBeLessThanOrEqual(hp - 14);
    expect(b.game.count('brick')).toBe(0);
  });

  it('pushing needs the mechanic, energy, a brick, and room', () => {
    const plain = battle();
    brickAt(plain, 3, 3);
    expect(plain.canPush({ x: 3, y: 3 }, 1, 0)).toBe(false);
    const b = pusher();
    brickAt(b, 3, 3);
    expect(b.canPush({ x: 2, y: 2 }, 1, 0)).toBe(false);
    b.game.board[3][4] = b.game.newCell(-1, 'brick', { hp: 1 });
    expect(b.canPush({ x: 3, y: 3 }, 1, 0)).toBe(false);
    b.energy = 0;
    expect(b.push({ x: 3, y: 3 }, 0, 1)).toBeNull();
  });

  it('a pushed gem can complete a match', () => {
    const b = pusher();
    stripes(b);
    // After the brick moves right, the red gem lands at x=2 beside two more reds.
    b.game.board[3][0]!.color = GEM_ATTACK;
    b.game.board[3][1]!.color = GEM_ATTACK;
    b.game.board[3][2] = b.game.newCell(-1, 'brick', { hp: 1 });
    b.game.board[3][3]!.color = GEM_ATTACK;
    const hp = b.enemyHp;
    const events = b.push({ x: 2, y: 3 }, 1, 0)!;
    expect(events.some((e) => e.type === 'match')).toBe(true);
    expect(b.enemyHp).toBeLessThan(hp);
  });

  const planted = (fuse = 2, damage = 9) => {
    const b = battle([[{ kind: 'plant', count: 2, fuse, damage }], ...IDLE, ...IDLE, ...IDLE]);
    b.endTurn();
    const bombs: { x: number; y: number }[] = [];
    b.game.forEachCell((cell, pos) => {
      if (cell.kind === 'gem' && cell.fuse > 0) bombs.push(pos);
    });
    return { b, bombs };
  };

  it('time bombs tick down and go off, hurting and breaking the board', () => {
    const { b, bombs } = planted();
    expect(bombs.length).toBe(2);
    const hp = b.hp;
    b.endTurn();
    expect(b.hp).toBe(hp);
    expect(b.incomingDamage()).toBe(18);
    const events = b.endTurn();
    const hits = events.filter((e) => e.type === 'playerHit');
    expect(hits.reduce((sum, e) => sum + (e.type === 'playerHit' ? e.amount : 0), 0)).toBe(18);
    expect(b.hp).toBeLessThan(hp);
    let left = 0;
    b.game.forEachCell((cell) => {
      if (cell.kind === 'gem' && cell.fuse > 0) left++;
    });
    expect(left).toBe(0);
  });

  it('clearing a time bomb throws it back at the enemy instead', () => {
    const { b, bombs } = planted();
    const enemy = b.enemyHp;
    const hp = b.hp;
    b.energy = 3;
    b.playCard(card(b, CARDS.bomb), bombs[0]);
    expect(b.enemyHp).toBeLessThanOrEqual(enemy - 9);
    b.endTurn();
    b.endTurn();
    expect(b.hp).toBeGreaterThanOrEqual(hp - 9);
  });

  it('lights out hides most of the board, and clearing gems lights up around them', () => {
    const b = new Battle({ seed: 3, enemy: { ...dummy(IDLE), mechanic: 'dark' }, deck: STARTER_DECK, hp: 50, maxHp: 70 });
    const before = b.litCells()!;
    expect(before.length).toBeGreaterThan(0);
    expect(before.length).toBeLessThanOrEqual(18);
    b.playCard(card(b, CARDS.bomb), { x: 4, y: 4 });
    expect(b.litCells()!.some((p) => p.x === 4 && p.y === 4)).toBe(true);
    expect(b.litCells()!.length).toBeGreaterThanOrEqual(before.length);
    b.endTurn();
    expect(b.litCells()!.length).toBeLessThanOrEqual(18);
  });

  it('crosshairs always show in the dark, and other fights stay lit', () => {
    const b = new Battle({ seed: 3, enemy: { ...dummy([[{ kind: 'aim', count: 6, damage: 1 }]]), mechanic: 'dark' }, deck: STARTER_DECK, hp: 50, maxHp: 70 });
    const lit = b.litCells()!;
    b.game.forEachCell((cell, pos) => {
      if (cell.mark) expect(lit.some((p) => p.x === pos.x && p.y === pos.y)).toBe(true);
    });
    expect(battle().litCells()).toBeNull();
  });

  it('the mirror returns a share of this turn only, and turns shield into armor', () => {
    const b = battle([[{ kind: 'mirror', ratio: 0.5 }]]);
    expect(b.incomingDamage()).toBe(0);
    b.hitEnemy(40);
    b.addShield(10);
    expect(b.incomingDamage()).toBe(20);
    b.endTurn();
    expect(b.hp).toBe(50 - 10); // 20 back, with 10 stopped by the shield.
    expect(b.enemyArmor).toBe(5);
    b.endTurn();
    expect(b.hp).toBe(40); // Nothing dealt, nothing returned.
  });

  it('the bots can play every mechanic', () => {
    for (const id of ['brick', 'wasp', 'ghost', 'phantom', 'brickKing']) {
      const enemy = ENEMIES.find((e) => e.id === id)!;
      const b = new Battle({ seed: 2, enemy, deck: STARTER_DECK, hp: 70, maxHp: 70 });
      playBattle(b, oneStepBot);
      expect(b.phase, id).not.toBe('player');
    }
  });
});

describe('third-batch mechanics', () => {
  const fight = (pattern: EnemyAction[][], extra: Partial<EnemyDef> = {}) =>
    new Battle({ seed: 3, enemy: { ...dummy(pattern), ...extra }, deck: STARTER_DECK, hp: 50, maxHp: 70 });

  it('a laser hits each gem of its colour on its row, and live numbers follow', () => {
    const b = fight([[{ kind: 'laser', damage: 5 }]]);
    const { y, color } = b.laser!;
    const count = b.game.board[y].filter((c) => c?.color === color).length;
    expect(b.laserHits()).toBe(count);
    expect(b.incomingDamage()).toBe(count * 5);
    b.game.board[y].forEach((c) => {
      if (c) c.color = color;
    });
    expect(b.incomingDamage()).toBe(40);
    b.game.board[y].forEach((c, x) => {
      if (c) c.color = (color + 1 + (x % 2)) % 5;
    });
    b.endTurn();
    expect(b.hp).toBe(50);
  });

  it('the weak spot moves each turn, stays on the board, and breaks armor when hit', () => {
    const b = fight(IDLE, { mechanic: 'weakspot' });
    let spot = b.weakSpot!;
    for (let i = 0; i < 20; i++) {
      b.endTurn();
      expect(Math.abs(b.weakSpot!.x - spot.x)).toBe(1);
      expect(b.weakSpot!.x).toBeGreaterThanOrEqual(0);
      expect(b.weakSpot!.x).toBeLessThan(WIDTH);
      spot = b.weakSpot!;
    }
    b.enemyArmor = 50;
    const hp = b.enemyHp;
    b.onBoard((ctx) => ctx.destroy([spot], 'explosion'));
    expect(b.enemyArmor).toBe(0);
    expect(b.enemyHp).toBeLessThanOrEqual(hp - 25);
  });

  it('stance halves or doubles what the enemy takes', () => {
    const guard = fight([[{ kind: 'stance', mode: 'guard' }]]);
    guard.hitEnemy(10);
    expect(guard.enemyHp).toBe(1000 - 5);
    const open = fight([[{ kind: 'stance', mode: 'open' }]]);
    open.hitEnemy(10);
    expect(open.enemyHp).toBe(1000 - 20);
  });

  it('plague takes every touching gem of its colour and nothing else', () => {
    const b = fight([[{ kind: 'buff', strength: 0 }]], { mechanic: 'plague' });
    readyMatch(b, GEM_DRAW); // Leaves one legal swap, so the board never reshuffles.
    b.onBoard((ctx) => ctx.transform({ x: 3, y: 3 }, ctx.game.newCell(-1, 'virus', { hp: 1 })));
    const color = b.game.board[3][4]!.color;
    b.plagueColor = color;
    b.game.board[3][2]!.color = color;
    b.game.board[2][3]!.color = (color + 1) % 5;
    b.game.board[4][3]!.color = (color + 1) % 5;
    (b as unknown as { hazards(): void }).hazards();
    expect(b.game.count('virus')).toBeGreaterThanOrEqual(3);
  });

  it('disguised gems look wrong but match by their true colour, and a failed swap exposes them', () => {
    const b = fight([[{ kind: 'disguise', count: 10 }]]);
    b.endTurn();
    let disguised: { x: number; y: number } | null = null;
    b.game.forEachCell((cell, pos) => {
      if (cell.fake !== undefined) {
        expect(cell.fake).not.toBe(cell.color);
        disguised = pos;
      }
    });
    expect(disguised).not.toBeNull();
    const shown = b.expose(disguised!, { x: 0, y: 0 });
    expect(shown.length).toBeGreaterThanOrEqual(1);
    expect(b.game.board[disguised!.y][disguised!.x]?.fake).toBeUndefined();
  });

  it('stone rises row by row from the bottom', () => {
    const b = fight([[{ kind: 'rise', hp: 2 }]]);
    b.endTurn();
    expect(b.game.count('brick')).toBeGreaterThanOrEqual(7);
    b.endTurn();
    expect(b.game.count('brick')).toBeGreaterThanOrEqual(14);
  });

  it('decrees change this turn only', () => {
    const b = fight([[{ kind: 'decree' }]]);
    b.decree = 'freeSwap';
    readyMatch(b, GEM_ATTACK);
    const before = b.energy;
    b.swap(SWAP.a, SWAP.b);
    expect(b.energy).toBeGreaterThanOrEqual(before);
    b.decree = 'cardsCost';
    expect(b.costOf({ uid: 1, def: CARDS.punch })).toBe(2);
    b.decree = 'noColor';
    b.decreeColor = GEM_ATTACK;
    const hp = b.enemyHp;
    b.onBoard((ctx) => {
      const cells: { x: number; y: number }[] = [];
      ctx.game.forEachCell((cell, pos) => {
        if (cell.color === GEM_ATTACK) cells.push(pos);
      });
      ctx.destroy(cells, 'explosion');
    });
    // Only cascades afterwards could pay red, and this checks the sweep itself paid nothing.
    expect(b.enemyHp).toBeGreaterThan(hp - 40);
    b.endTurn();
    expect(b.decree).not.toBeNull();
  });

  const heads = (): EnemyHead[] => [
    { name: '红头', color: 0, hp: 16, actions: [{ kind: 'attack', damage: 3 }] },
    { name: '蓝头', color: 1, hp: 500, actions: [{ kind: 'attack', damage: 4 }] },
  ];

  it('a destroyed head stops acting', () => {
    const b = fight(IDLE, { mechanic: 'heads', heads: heads() });
    expect(b.intentText).toBe('攻击 3，攻击 4');
    b.onBoard((ctx) => {
      const reds: { x: number; y: number }[] = [];
      ctx.game.forEachCell((cell, pos) => {
        if (cell.color === 0 && reds.length < 2) reds.push(pos);
      });
      ctx.destroy(reds, 'explosion');
    });
    expect(b.headHp[0]).toBeLessThanOrEqual(0);
    expect(b.headsAlive().map((h) => h.name)).toEqual(['蓝头']);
    b.endTurn();
    expect(b.intentText).toBe('攻击 4');
  });

  it('curses raise a card cost for the fight, and a stolen card is gone', () => {
    const b = fight([[{ kind: 'curse', count: 3 }], ...IDLE]);
    b.endTurn();
    const cursed = [...b.hand, ...b.drawPile, ...b.discard].filter((c) => c.cursed);
    expect(cursed.length).toBeGreaterThanOrEqual(3);
    expect(b.costOf(cursed[0])).toBe(cursed[0].def.cost + 1);
    const thief = fight([[{ kind: 'steal' }]]);
    thief.endTurn();
    expect(thief.exhausted.length).toBe(1);
    expect(thief.hand.length + thief.drawPile.length + thief.discard.length).toBe(STARTER_DECK.length - 1);
  });

  it('the final boss can mirror the board and lie about health, and neither changes the real fight', () => {
    const b = fight([[{ kind: 'meta', effect: 'flip' }, { kind: 'meta', effect: 'lie' }]]);
    const events = b.endTurn();
    expect(events.filter((e) => e.type === 'meta').length).toBe(2);
    expect(b.flipped).toBe(true);
    expect(b.hudLies).toBe(true);
    const hp = b.enemyHp;
    b.hitEnemy(10);
    expect(b.enemyHp).toBe(hp - 10);
  });

  it('every enemy still finishes against a careful bot', () => {
    for (const enemy of ENEMIES) {
      const b = new Battle({ seed: 2, enemy, deck: STARTER_DECK, hp: 70, maxHp: 70 });
      playBattle(b, oneStepBot);
      expect(b.phase, enemy.id).not.toBe('player');
    }
  });
});

describe('fight results', () => {
  it('ratings reward being quick and unhurt', () => {
    expect(rateFight(3, 5, 70)).toBe('S');
    expect(rateFight(5, 5, 70)).toBe('A');
    expect(rateFight(3, 15, 70)).toBe('A');
    expect(rateFight(9, 30, 70)).toBe('B');
    expect(rateFight(2, 60, 70)).toBe('C');
  });

  it('a win reports what happened and pays the bonus', () => {
    const run = new BattleRun(5, { cartridge: CARTRIDGES[0] });
    run.battle.addShield(0);
    run.battle.hp -= 40;
    run.battle.hitEnemy(999999);
    run.settle();
    const report = run.lastReport!;
    expect(report.hpLost).toBe(40);
    expect(report.rating).toBe('C');
    expect(report.bonusCoins).toBe(0);
    expect(report.enemy).toBe(run.node.enemy!.name);
    expect(run.coins).toBe(report.coins);
  });
});

describe('special gems', () => {
  const shape = (cells: { x: number; y: number }[]): MatchGroup => ({ color: 0, wrapped: false, cells });
  const row = (n: number) => shape(Array.from({ length: n }, (_, x) => ({ x, y: 0 })));

  it('the shape of a match decides the gem', () => {
    expect(specialFor(row(3))).toBeNull();
    expect(specialFor(row(4))).toBe('row');
    expect(specialFor(shape([0, 1, 2, 3].map((y) => ({ x: 0, y }))))).toBe('col');
    expect(specialFor(row(5))).toBe('rainbow');
    expect(specialFor(shape([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 2, y: 2 }]))).toBe('bomb');
  });

  /** Row 0: X X _ X with X waiting below the gap, making four in a row when swapped up. */
  function readyFour(b: Battle): void {
    stripes(b);
    for (const x of [0, 1, 3]) b.game.board[0][x]!.color = GEM_ATTACK;
    b.game.board[1][2]!.color = GEM_ATTACK;
    b.game.board[0][2]!.color = GEM_DRAW;
  }

  it('a real four-match leaves a special gem behind', () => {
    const b = battle();
    readyFour(b);
    const events = b.swap({ x: 2, y: 0 }, { x: 2, y: 1 })!;
    const spawn = events.find((e) => e.type === 'spawnBomb');
    expect(spawn?.type === 'spawnBomb' && spawn.cell.special).toBe('row');
  });

  it('destroying a line gem clears its row and pays out', () => {
    const b = battle();
    stripes(b);
    b.game.board[4][4]!.special = 'row';
    const events = b.playCard(card(b, CARDS.bomb), { x: 4, y: 4 })!;
    expect(events.some((e) => e.type === 'lineBlast')).toBe(true);
    const blast = events.find((e) => e.type === 'destroy' && e.cause === 'special');
    expect(blast?.type === 'destroy' && blast.cells.length).toBeGreaterThanOrEqual(3);
    expect(b.stats.specials).toBe(1);
  });

  it('specials set each other off', () => {
    const b = battle();
    stripes(b);
    b.game.board[3][3]!.special = 'row';
    b.game.board[3][6]!.special = 'col';
    b.onBoard((ctx) => ctx.destroy([{ x: 3, y: 3 }], 'explosion'));
    expect(b.stats.specials).toBe(2);
  });

  it('a rainbow clears its whole colour', () => {
    const b = battle();
    stripes(b);
    const { color } = b.game.board[2][2]!;
    let count = 0;
    b.game.forEachCell((c) => {
      if (c.color === color) count++;
    });
    b.game.board[2][2]!.special = 'rainbow';
    const events = b.playCard(card(b, CARDS.bomb), { x: 2, y: 2 })!;
    const blast = events.find((e) => e.type === 'explode' && e.cells.length >= count - 9);
    expect(blast).toBeTruthy();
  });

  it('relics reshape the blasts', () => {
    const big = new Battle({ seed: 3, enemy: dummy(IDLE), deck: STARTER_DECK, hp: 50, maxHp: 70, relics: [RELICS.bigBomb] });
    stripes(big);
    big.game.board[4][4]!.special = 'bomb';
    const events = big.playCard(card(big, CARDS.bomb), { x: 4, y: 4 })!;
    const blasts = events.filter((e) => e.type === 'explode');
    expect(blasts.some((e) => e.type === 'explode' && e.cells.length === 25)).toBe(true);
  });

  it('maker cards turn a chosen gem special', () => {
    const b = battle();
    b.playCard(card(b, CARDS.makebomb), { x: 3, y: 3 });
    expect(b.game.board[3][3]?.special).toBe('bomb');
  });
});

describe('engines', () => {
  it('snowball makes red stronger every time red is matched', () => {
    const b = battle();
    b.playCard(card(b, CARDS.snowball), null);
    readyMatch(b, GEM_ATTACK);
    b.swap(SWAP.a, SWAP.b);
    expect(b.redStack).toBeGreaterThanOrEqual(1);
    const stack = b.redStack;
    b.endTurn();
    expect(b.redStack).toBe(stack);
  });

  it('fuse hurts the enemy for each special set off', () => {
    const b = battle();
    b.playCard(card(b, CARDS.fuse), null);
    stripes(b);
    b.game.board[4][4]!.special = 'row';
    const hp = b.enemyHp;
    b.onBoard((ctx) => ctx.destroy([{ x: 4, y: 4 }], 'explosion'));
    expect(b.enemyHp).toBeLessThanOrEqual(hp - 8);
  });

  it('fortify keeps shield across turns, and shield blast cashes it in', () => {
    const b = battle();
    b.energy = 5;
    b.playCard(card(b, CARDS.fortify), null);
    b.addShield(20);
    b.endTurn();
    expect(b.shield).toBe(20);
    b.energy = 5;
    const hp = b.enemyHp;
    b.playCard(card(b, CARDS.shieldblast), null);
    expect(b.enemyHp).toBe(hp - 40);
    expect(b.shield).toBe(0);
  });

  it('chain power refunds energy, at most three a turn', () => {
    const b = battle();
    b.playCard(card(b, CARDS.chainpower), null);
    expect(b.chainPower).toBe(true);
    const copy = b.clone();
    expect(copy.chainPower).toBe(true);
    let chains = 0;
    for (let i = 0; i < 40; i++) {
      b.energy = 5;
      b.bonusEnergy = 9; // Takes gem refunds out of the picture.
      const move = b.game.validMoves()[0];
      const events = b.swap(move.a, move.b)!;
      chains += events.filter((e) => e.type === 'match' && e.chain >= 2).length;
      if (b.chainRefund >= 3) break;
    }
    expect(chains).toBeGreaterThanOrEqual(1);
    expect(b.chainRefund).toBeLessThanOrEqual(3);
  });

  it('battle stats record the biggest moments', () => {
    const b = battle();
    b.hitEnemy(30);
    b.addShield(55);
    expect(b.stats.maxHit).toBeGreaterThanOrEqual(30);
    expect(b.stats.maxShield).toBe(55);
  });
});

describe('board building', () => {
  const run = () => new BattleRun(5, { cartridge: CARTRIDGES[0] });
  const mod = (id: string) => GEM_MODS.find((m) => m.id === id)!;

  it('gem changes reach the fight', () => {
    const r = new BattleRun(5, { cartridge: CARTRIDGES.find((c) => c.id === 'blast')! });
    r.gemMods.push(mod('redPlus'), mod('purgeGreen'));
    const mods = r.boardMods();
    expect(mods.gemBonus[GEM_ATTACK]).toBe(1);
    expect(mods.pool).not.toContain(GEM_HEAL);
  });

  it('the board keeps at least four colours', () => {
    const mods = baseMods();
    mod('purgeGreen').apply(mods);
    expect(mod('purgeYellow').can!(mods)).toBe(false);
    expect(mod('purgeGreen').can!(mods)).toBe(false);
  });

  it('forge offers only useful changes', () => {
    const r = run();
    r.gemMods.push(mod('purgeGreen'));
    r.battle.hitEnemy(999999);
    r.settle();
    r.choose(null);
    r.doors = [{ kind: 'forge' }];
    r.enter(0);
    expect(r.phase).toBe('forge');
    expect(r.modOffers.some((m) => m.id === 'purgeGreen')).toBe(false);
    r.chooseMod(0);
    expect(r.phase).toBe('map');
  });

  it('low-colour boards always settle', () => {
    const mods = baseMods([0, 0, 1, 1, 1, 1, 1, 2]);
    const b = new Battle({ seed: 2, enemy: dummy(IDLE, 1_000_000), deck: STARTER_DECK, hp: 50, maxHp: 70, mods });
    for (let i = 0; i < 30; i++) {
      const move = b.game.validMoves()[0];
      if (!move) break;
      b.energy = 3;
      b.swap(move.a, move.b);
    }
    expect(b.phase).toBe('player');
  });

  it('gravity can run upwards', () => {
    const game = new Game({ seed: 5, moves: 50, upward: true });
    const move = game.validMoves()[0];
    const events = game.trySwap(move.a, move.b)!;
    const fall = events.find((e) => e.type === 'fall');
    expect(fall?.type === 'fall' && fall.spawns.every((s) => s.fromY > s.to.y)).toBe(true);
    expect(game.board.flat().every(Boolean)).toBe(true);
  });
});

describe('progress and variety', () => {
  it('nothing locked is ever offered', () => {
    const locks = locksFor([]);
    expect(locks.cartridges.has('pipe')).toBe(true);
    for (let seed = 1; seed <= 30; seed++) {
      const run = new BattleRun(seed, { locks, cartridge: CARTRIDGES[0] });
      for (const c of run.cartridgeOffers) expect(locks.cartridges.has(c.id)).toBe(false);
      run.battle.hitEnemy(999999);
      run.settle();
      for (const c of run.offers) expect(locks.cards.has(c.id), c.id).toBe(false);
      run.choose(null);
      run.doors = [{ kind: 'shop' }];
      run.enter(0);
      for (const item of run.shop!.cards) expect(locks.cards.has(item.card.id), item.card.id).toBe(false);
      if (run.shop!.relic) expect(locks.relics.has(run.shop!.relic.relic.id)).toBe(false);
      if (run.shop!.mod) expect(locks.mods.has(run.shop!.mod.mod.id)).toBe(false);
    }
  });

  it('every new player can choose among three cartridges', () => {
    expect(new BattleRun(1, { locks: locksFor([]) }).cartridgeOffers.length).toBe(3);
  });

  it('earning an achievement opens what it promises', () => {
    expect(locksFor(['boss1']).cartridges.has('pipe')).toBe(false);
    expect(locksFor(ACHIEVEMENTS.map((a) => a.id)).cards.size).toBe(0);
  });

  it('every unlock names something real', () => {
    const ids = {
      cartridges: CARTRIDGES.map((c) => c.id),
      cards: REWARD_POOL.map((c) => c.id),
      relics: RELIC_POOL.map((r) => r.id),
      mods: GEM_MODS.map((m) => m.id),
    };
    for (const a of ACHIEVEMENTS) {
      for (const key of ['cartridges', 'cards', 'relics', 'mods'] as const) {
        for (const id of a.unlocks[key] ?? []) expect(ids[key], `${a.id}: ${id}`).toContain(id);
      }
    }
  });

  it('achievements test real stats', () => {
    const stats = emptyStats();
    const earned = () => ACHIEVEMENTS.filter((a) => a.test(stats, [])).map((a) => a.id);
    expect(earned()).toEqual([]);
    stats.fightsWon = 1;
    stats.maxChain = 5;
    expect(earned()).toEqual(['firstWin', 'chain5']);
  });

  it('runs track their stats', () => {
    const run = new BattleRun(5, { cartridge: CARTRIDGES[0] });
    run.battle.addShield(60);
    run.battle.hitEnemy(999999);
    run.settle();
    expect(run.stats.fightsWon).toBe(1);
    expect(run.stats.maxShield).toBe(60);
    expect(run.stats.coinsEarned).toBe(COINS_FIGHT + 15);
  });

  it('levels stack up as promised', () => {
    const at = (level: number) => new BattleRun(5, { cartridge: CARTRIDGES[0], level, firstEnemy: CHAPTERS[0].normals[0] });
    const base = at(0);
    expect(at(1).battle.enemy.hp).toBeGreaterThan(base.battle.enemy.hp);
    const attack = (r: BattleRun) => (r.battle.enemy.pattern[0][0] as { damage: number }).damage;
    expect(attack(at(2))).toBeGreaterThan(attack(base));
    const rich = at(0);
    rich.battle.hitEnemy(999999);
    rich.settle();
    const poor = at(3);
    poor.battle.hitEnemy(999999);
    poor.settle();
    expect(poor.coins).toBeLessThan(rich.coins);
    const junked = at(4).battle;
    expect(junked.discard.filter((c) => c.def.id === 'junk').length).toBe(1);
    expect(at(5).maxHp).toBe(START_HP - 15);
  });

  it('every mutator works over a whole fight', () => {
    for (const mutator of MUTATORS) {
      const run = new BattleRun(3, { cartridge: CARTRIDGES[1], mutator });
      const stats = playBattle(run.battle, oneStepBot);
      expect(typeof stats.won, mutator.id).toBe('boolean');
      expect(run.battle.phase, mutator.id).not.toBe('player');
    }
  });

  it('mutators change what they say they change', () => {
    const of = (id: string) => MUTATORS.find((m) => m.id === id)!;
    const run = (id: string) => new BattleRun(3, { cartridge: CARTRIDGES[1], mutator: of(id) });
    expect(run('glass').maxHp).toBe(START_HP - 15);
    expect(run('lucky').battle.luckyColor).not.toBeNull();
    expect(run('cramped').battle.energy).toBe(ENERGY_PER_TURN + 1);
    expect(run('cramped').battle.hand.length).toBe(3);
    const corners = run('corners').battle.game.board;
    expect(corners[0][0]?.kind).toBe('brick');
    expect(corners[7][7]?.kind).toBe('brick');
  });

  it('bosses vary between runs, and mutated elites survive a save', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) seen.add(new BattleRun(seed).bosses[0].id);
    expect(seen.size).toBe(2);
    const huge = mutated(CHAPTERS[0].elite, 'huge');
    expect(huge.hp).toBeGreaterThan(CHAPTERS[0].elite.hp);
    expect(enemyById(huge.id)?.hp).toBe(huge.hp);
    expect(enemyById(huge.id)?.name).toBe(huge.name);
  });

  it('a saved run keeps its gem changes, level, mutator and bosses', () => {
    const mutator = MUTATORS[0];
    const run = new BattleRun(5, { cartridge: CARTRIDGES[0], level: 2, mutator });
    run.gemMods.push(GEM_MODS[0]);
    run.battle.hitEnemy(999999);
    run.settle();
    run.choose(null);
    const back = BattleRun.restore(JSON.parse(JSON.stringify(run.serialize())))!;
    expect(back.gemMods).toEqual(run.gemMods);
    expect(back.level).toBe(2);
    expect(back.mutator).toBe(mutator);
    expect(back.bosses.map((b) => b.id)).toEqual(run.bosses.map((b) => b.id));
  });
});

describe('enemies and relics', () => {
  it('armor soaks damage first', () => {
    const b = battle([[{ kind: 'armor', amount: 10 }]]);
    b.endTurn();
    expect(b.enemyArmor).toBe(10);
    b.hitEnemy(4);
    expect(b.enemyArmor).toBe(6);
    expect(b.enemyHp).toBe(1000);
    b.hitEnemy(10);
    expect(b.enemyArmor).toBe(0);
    expect(b.enemyHp).toBe(996);
  });

  it('jam fills the deck with junk that costs energy to clear', () => {
    const b = battle([[{ kind: 'jam', count: 2 }]]);
    b.endTurn();
    const all = [...b.hand, ...b.drawPile, ...b.discard];
    expect(all.filter((c) => c.def.id === 'junk').length).toBe(2);
    for (let i = 0; i < 5 && !b.hand.some((c) => c.def.id === 'junk'); i++) b.endTurn();
    const junk = b.hand.find((c) => c.def.id === 'junk')!;
    expect(b.playCard(junk.uid, null)).not.toBeNull();
    expect(b.exhausted).toContain(junk);
  });

  it('drain lowers next turn energy, and charge raises it', () => {
    const b = battle([[{ kind: 'drain', amount: 1 }]]);
    b.endTurn();
    expect(b.energy).toBe(ENERGY_PER_TURN - 1);
    const c = battle();
    const uid = card(c, CARDS.charge);
    c.playCard(uid, null);
    c.endTurn();
    expect(c.energy).toBe(ENERGY_PER_TURN + 2);
  });

  it('pause cancels the coming attack and its crosshairs', () => {
    const b = battle([[{ kind: 'aim', count: 5, damage: 9 }]]);
    b.energy = 3;
    const uid = card(b, CARDS.freeze);
    b.playCard(uid, null);
    expect(b.incomingDamage()).toBe(0);
    b.endTurn();
    expect(b.hp).toBe(50);
    expect(b.frozen).toBe(false);
  });

  it('weaken never heals the player through negative attacks', () => {
    const b = battle([[{ kind: 'attack', damage: 2 }]]);
    const uid = card(b, CARDS.weaken);
    b.playCard(uid, null);
    expect(b.intentText).toBe('攻击 0');
    b.endTurn();
    expect(b.hp).toBe(50);
  });

  it('combo grows with each card played this turn', () => {
    const b = battle();
    const first = card(b, CARDS.punch, 501);
    const second = card(b, CARDS.combo, 502);
    b.playCard(first, null);
    b.playCard(second, null);
    expect(b.enemyHp).toBe(1000 - 4 - 10);
  });

  it('color bomb clears exactly one colour', () => {
    const b = battle();
    b.energy = 3;
    const color = b.game.board[0][0]!.color;
    let count = 0;
    b.game.forEachCell((c) => {
      if (c.color === color) count++;
    });
    const uid = card(b, CARDS.colorbomb);
    const events = b.playCard(uid, { x: 0, y: 0 })!;
    const first = events.find((e) => e.type === 'destroy');
    expect(first?.type === 'destroy' && first.cells.length).toBe(count);
  });

  const withRelic = (relic: Relic, pattern = IDLE) =>
    new Battle({ seed: 3, enemy: dummy(pattern), deck: STARTER_DECK, hp: 50, maxHp: 70, relics: [relic] });

  it('relics do what they say', () => {
    expect(withRelic(RELICS.startShield).shield).toBe(12);
    expect(withRelic(RELICS.extraDraw).hand.length).toBe(5);

    const free = withRelic(RELICS.firstFree);
    expect(free.costOf(free.hand[0])).toBe(free.hand[0].def.cost - 1);
    free.playCard(card(free, CARDS.twin, 501), null);
    expect(free.energy).toBe(ENERGY_PER_TURN);
    card(free, CARDS.punch, 502);
    expect(free.costOf(free.hand.at(-1)!)).toBe(1);

    const keep = withRelic(RELICS.shieldKeep);
    keep.addShield(10);
    keep.endTurn();
    expect(keep.shield).toBe(5);

    const mirror = withRelic(RELICS.markBounce, [[{ kind: 'aim', count: 8, damage: 1 }]]);
    let target = { x: 0, y: 0 };
    mirror.game.forEachCell((c, pos) => {
      if (c.mark) target = pos;
    });
    const before = mirror.enemyHp;
    mirror.playCard(card(mirror, CARDS.bomb, 501), target);
    expect(mirror.enemyHp).toBeLessThanOrEqual(before - 5);

    const hammer = withRelic(RELICS.breaker);
    hammer.onBoard((ctx) => ctx.transform({ x: 4, y: 4 }, ctx.game.newCell(-1, 'brick', { hp: 1 })));
    const hp = hammer.enemyHp;
    hammer.playCard(card(hammer, CARDS.bomb, 501), { x: 4, y: 4 });
    expect(hammer.enemyHp).toBeLessThanOrEqual(hp - 4);
  });

  it('win heal and max health apply on the run', () => {
    const run = new BattleRun(5, { cartridge: CARTRIDGES[0] });
    run.gainRelic(RELICS.maxHp);
    expect(run.maxHp).toBe(START_HP + 15);
    run.relics.push(RELICS.winHeal);
    run.battle.hp = 20;
    run.battle.hitEnemy(999999);
    run.settle();
    expect(run.hp).toBe(28);
  });

  it('no single telegraphed hit can kill from full health without any answer', () => {
    for (const enemy of ENEMIES) {
      for (const turn of [...enemy.pattern, ...(enemy.enraged ?? [])]) {
        const total = turn.reduce((sum, a) => {
          if (a.kind === 'attack') return sum + a.damage * (a.hits ?? 1);
          if (a.kind === 'aim') return sum + a.damage * a.count;
          if (a.kind === 'column') return sum + a.damage * HEIGHT;
          return sum;
        }, 0);
        expect(total, `${enemy.id}: ${JSON.stringify(turn)}`).toBeLessThan(START_HP);
      }
    }
  });

  it('every enemy art exists, and every enemy can act for many turns', () => {
    for (const enemy of ENEMIES) {
      const b = new Battle({ seed: 1, enemy, deck: STARTER_DECK, hp: 5000, maxHp: 5000 });
      b.enemyHp = 100000;
      for (let i = 0; i < 12 && b.phase === 'player'; i++) {
        expect(b.intentText.length, enemy.id).toBeGreaterThan(0);
        b.endTurn();
      }
      expect(b.phase, enemy.id).toBe('player');
    }
  });
});

describe('cartridges', () => {
  const byId = (id: string) => CARTRIDGES.find((c) => c.id === id)!;
  const withCart = (id: string, pattern = IDLE) =>
    new Battle({ seed: 3, enemy: dummy(pattern), deck: STARTER_DECK, hp: 50, maxHp: 70, cartridge: byId(id) });

  it('counter turns leftover shield into damage', () => {
    const b = withCart('counter', [[{ kind: 'attack', damage: 4 }]]);
    b.addShield(10);
    b.endTurn();
    expect(b.enemyHp).toBe(1000 - 6);
    expect(b.hp).toBe(50);
  });

  it('endless pipe stays connected after a turn ends, and draws one more', () => {
    const b = withCart('pipe');
    expect(b.game.wrap).toBe(true);
    expect(b.hand.length).toBe(5);
    b.endTurn();
    expect(b.game.wrap).toBe(true);
  });

  it('overclock gives energy for health but never kills by itself', () => {
    const b = withCart('overclock');
    expect(b.energy).toBe(ENERGY_PER_TURN + 1);
    b.endTurn();
    expect(b.hp).toBe(49);
    b.hp = 1;
    b.endTurn();
    expect(b.hp).toBe(1);
    expect(b.phase).toBe('player');
  });

  it('every cartridge likes real reward cards, and one is always offered', () => {
    const ids = new Set(REWARD_POOL.map((c) => c.id));
    for (const cartridge of CARTRIDGES) {
      for (const like of cartridge.likes) expect(ids.has(like), `${cartridge.id}: ${like}`).toBe(true);
      for (let seed = 1; seed <= 10; seed++) {
        const run = new BattleRun(seed, { cartridge });
        run.battle.hitEnemy(999999);
        run.settle();
        expect(run.offers.length).toBeGreaterThanOrEqual(1);
        expect(run.offers.some((c) => run.fits(c))).toBe(true);
      }
    }
  });

  it('every cartridge opens with a full deck of real cards', () => {
    for (const cartridge of CARTRIDGES) {
      const run = new BattleRun(1, { cartridge });
      expect(run.deck.length, cartridge.id).toBe(8);
      expect(run.deck.every(Boolean), cartridge.id).toBe(true);
      expect(new Set(run.deck.map((c) => c.id)).size, cartridge.id).toBeGreaterThanOrEqual(4);
    }
  });

  it('a cartridge visibly changes the board', () => {
    const count = (id: string, color: number) => {
      let n = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const b = new Battle({ seed, enemy: ENEMIES[0], deck: STARTER_DECK, hp: 70, maxHp: 70, cartridge: byId(id) });
        b.game.forEachCell((cell) => {
          if (cell.color === color) n++;
        });
      }
      return n / 20;
    };
    expect(count('red', GEM_ATTACK)).toBeGreaterThan(16);
    expect(count('counter', GEM_SHIELD)).toBeGreaterThan(16);
    expect(count('chain', GEM_HEAL)).toBe(0);
  });

  it('refills keep the cartridge colours, also on a clone', () => {
    const b = withCart('chain');
    const copy = b.clone();
    for (let i = 0; i < 6; i++) {
      const move = copy.game.validMoves()[0];
      copy.swap(move.a, move.b);
      copy.energy = 3;
      copy.game.forEachCell((cell) => expect(cell.color).not.toBe(GEM_HEAL));
    }
  });

  it('without a cartridge, the first win offers one instead of a card', () => {
    const run = new BattleRun(5);
    run.battle.hitEnemy(999999);
    run.settle();
    expect(run.phase).toBe('cartridge');
    expect(run.cartridgeOffers.length).toBe(3);
    run.chooseCartridge(run.cartridgeOffers[0]);
    expect(run.phase).toBe('map');
    expect(run.cartridge).toBe(run.cartridgeOffers[0]);
    expect(run.step).toBe(1);
  });
});

describe('bots and balance', () => {
  it('legal actions are always accepted', () => {
    const b = new Battle({ seed: 8, enemy: ENEMIES[2], deck: [...STARTER_DECK, ...REWARD_POOL], hp: 70, maxHp: 70 });
    for (let turn = 0; turn < 6 && b.phase === 'player'; turn++) {
      for (const action of legalActions(b).slice(0, 12)) {
        const copy = b.clone();
        const result = action.kind === 'swap' ? copy.swap(action.a, action.b) : action.kind === 'push' ? copy.push(action.from, action.dx, action.dy) : copy.playCard(action.uid, action.target);
        expect(result).not.toBeNull();
      }
      b.endTurn();
    }
  });

  it('clones do not leak into the real fight', () => {
    const b = new Battle({ seed: 8, enemy: ENEMIES[1], deck: STARTER_DECK, hp: 70, maxHp: 70 });
    const before = JSON.stringify({ board: b.game.board, hp: b.hp, enemy: b.enemyHp, hand: b.hand.map((c) => c.uid) });
    const copy = b.clone();
    for (let i = 0; i < 3; i++) copy.endTurn();
    expect(JSON.stringify({ board: b.game.board, hp: b.hp, enemy: b.enemyHp, hand: b.hand.map((c) => c.uid) })).toBe(before);
  });

  it('fights always finish, even on hazardous boards', () => {
    const rng = new Rng(4);
    const bot = randomBot((n) => rng.int(n));
    for (const enemy of ENEMIES) {
      for (let seed = 1; seed <= 5; seed++) {
        const b = new Battle({ seed, enemy, deck: STARTER_DECK, hp: 70, maxHp: 70 });
        playBattle(b, bot);
        expect(b.phase).not.toBe('player');
      }
    }
  });

  it('skill decides the outcome: thinking wins far more often than playing at random', () => {
    const rng = new Rng(4);
    const wins = (bot: Parameters<typeof playRun>[1], games: number) => {
      let n = 0;
      for (let seed = 1; seed <= games; seed++) if (playRun(seed * 7919, bot, sensibleChooser).run.phase === 'victory') n++;
      return n / games;
    };
    const random = wins(randomBot((n) => rng.int(n)), 40);
    const reckless = wins(aggressiveBot, 120);
    const careful = wins(oneStepBot, 120);
    expect(random).toBeLessThan(0.1);
    expect(careful).toBeGreaterThan(reckless + 0.1);
    expect(careful).toBeLessThan(0.99);
  }, 120000);

  it('a board stays the right size throughout', () => {
    const b = new Battle({ seed: 2, enemy: ENEMIES[3], deck: STARTER_DECK, hp: 70, maxHp: 70 });
    playBattle(b, plannerBot(1, 1));
    expect(b.game.board.length).toBe(HEIGHT);
    expect(b.game.board.every((row) => row.length === WIDTH)).toBe(true);
  }, 60000);
});
