import { Game, type ResolveContext } from '../core/game';
import { Rng } from '../core/rng';
import { HEIGHT, WIDTH, type GameEvent, type Pos } from '../core/types';
import type { BattleCartridge } from './cartridges';
import { baseMods, specialGemRule, type BoardMods } from './gems';
import { RELICS, type Relic } from './relics';
import type { CardDef } from './cards';
import { describeAction, VIRUS_DAMAGE, type EnemyAction, type EnemyDef } from './enemies';

export const GEM_ATTACK = 0;
export const GEM_SHIELD = 1;
export const GEM_HEAL = 2;
export const GEM_ENERGY = 3;
export const GEM_DRAW = 4;

const DAMAGE_PER_GEM = 2;
const SHIELD_PER_GEM = 2;
const HEAL_PER_GEM = 0.5;
/** Each link of a chain adds this to what its gems are worth. */
const CHAIN_STEP = 0.5;
/** Gems a card destroys pay out energy and cards at this rate, since they were not a real match. */
const LOOSE_GEMS_PER_POINT = 3;
/** What a jammed card does: nothing, except take up a slot in hand until 1 energy clears it. */
const JUNK_CARD: CardDef = {
  id: 'junk',
  name: '废牌',
  cost: 1,
  target: 'none',
  short: '花 1 清除',
  text: '敌人塞进来的废牌，没有任何效果。打出后这场战斗不再出现。',
  exhaust: true,
  play: () => undefined,
};

/** Gems a card destroys are worth more, so spending energy on a card beats most plain swaps. */
const CARD_GEM_WORTH = 1.5;
/** Gems can refund this much energy a turn. Without a cap, good boards let a turn run on forever. */
export const BONUS_ENERGY_CAP = 1;
const CHAIN_POWER_CAP = 3;
export const SWAP_COST = 1;
export const ENERGY_PER_TURN = 3;
const HAND_DRAW = 4;
export const MAX_HAND = 6;
export const TANK_STEPS = 2;
const MOVES_FOREVER = 1_000_000;
/** What a brick pushed off the edge does to the enemy. */
const BRICK_THROW_DAMAGE = 14;
/** A defused time bomb flies back for this share of its damage. */
const BOMB_RETURN = 1;
const LIT_PATCHES = 2;
/** What clearing a gem on the weak spot does, on top of breaking all armor. */
const WEAKSPOT_DAMAGE = 25;
const HEAD_DAMAGE_PER_GEM = 8;

export interface CardInstance {
  uid: number;
  def: CardDef;
  /** Infected by a boss: costs 1 more for the rest of the fight. */
  cursed?: boolean;
}

export type Decree = 'noColor' | 'cardsCost' | 'freeSwap' | 'doubleChain';

export const DECREE_TEXT: Record<Decree, string> = {
  noColor: '本回合这种宝石失效',
  cardsCost: '本回合所有牌多花 1 能量',
  freeSwap: '本回合交换不花能量',
  doubleChain: '本回合连锁价值翻倍',
};

export type BattleEvent =
  | GameEvent
  | { type: 'enemyHit'; amount: number; hp: number; armor: number; at?: Pos }
  | { type: 'enemyArmor'; amount: number; armor: number }
  | { type: 'playerHit'; amount: number; blocked: number; hp: number; shield: number; at?: Pos }
  | { type: 'shieldGain'; amount: number; shield: number; at?: Pos }
  | { type: 'heal'; amount: number; hp: number; at?: Pos }
  | { type: 'energy'; delta: number; energy: number; at?: Pos }
  | { type: 'hand' }
  | { type: 'heads' }
  /** The final boss reaching out of the game. */
  | { type: 'meta'; effect: 'crash' | 'flip' | 'lie' }
  | { type: 'cardPlayed'; def: CardDef }
  | { type: 'enemyAct'; label: string }
  | { type: 'enemyHeal'; amount: number; hp: number }
  | { type: 'turnStart'; turn: number }
  | { type: 'won' }
  | { type: 'lost' };

export type BattlePhase = 'player' | 'won' | 'lost';

export interface BattleOptions {
  seed: number;
  enemy: EnemyDef;
  deck: readonly CardDef[];
  hp: number;
  maxHp: number;
  cartridge?: BattleCartridge | null;
  relics?: readonly Relic[];
  mods?: BoardMods;
  /** Junk cards shuffled in from the start, from the higher difficulty levels. */
  startJunk?: number;
}

export class Battle {
  game: Game;
  readonly enemy: EnemyDef;
  enemyHp: number;
  strength = 0;
  hp: number;
  readonly maxHp: number;
  readonly cartridge: BattleCartridge | null;
  readonly relics: readonly Relic[];
  readonly mods: BoardMods;
  enemyArmor = 0;
  /** Engines: effects from cards that keep building for the rest of the fight. */
  redEngine = 0;
  redStack = 0;
  fuseDamage = 0;
  keepShield = false;
  chainPower = false;
  chainRefund = 0;
  /** This turn's doubled colour, from the lucky mutator. */
  luckyColor: number | null = null;
  readonly stats = { maxChain: 0, maxHit: 0, specials: 0, maxShield: 0 };
  private actionDamage = 0;
  /** What the player did this turn, for an enemy that mirrors it. */
  turnDamage = 0;
  turnShield = 0;
  /** The moving weak spot, for an enemy that has one. */
  weakSpot: Pos | null = null;
  private weakDir = 1;
  /** A row the coming laser will sweep, and the colour it feeds on. */
  laser: { y: number; color: number } | null = null;
  /** The enemy's stance this turn, multiplying what it takes. */
  stance: 'guard' | 'open' | null = null;
  /** The colour viruses spread through this turn. */
  plagueColor: number | null = null;
  decree: Decree | null = null;
  decreeColor = 0;
  /** Health of each head; a head at zero no longer acts. */
  headHp: number[] = [];
  /** The board is shown mirrored, and swipes follow what the eye sees. */
  flipped = false;
  /** The enemy's health bar is not telling the truth. */
  hudLies = false;
  /** Which cells can be seen when the lights are out; null when they are on. */
  lit: Set<number> | null = null;
  shield = 0;
  energy = 0;
  turn = 0;
  phase: BattlePhase = 'player';
  hand: CardInstance[] = [];
  drawPile: CardInstance[] = [];
  discard: CardInstance[] = [];
  /** Cards that left the fight for good. */
  exhausted: CardInstance[] = [];
  intent: EnemyAction[] = [];
  /** Extra points per red and blue gem this turn. */
  attackBonus = 0;
  shieldBonus = 0;
  /** The next card played takes effect twice. */
  doubleNext = false;
  bonusEnergy = 0;
  /** Added to the next turn's energy: positive from cards, negative from enemies. */
  nextEnergy = 0;
  cardsThisTurn = 0;
  /** The enemy loses its coming turn. */
  frozen = false;
  private chainPaid = false;
  private redPaid = false;
  private nextJunkUid = 10000;
  /** Which attack the enemy is on, counted separately for each of its two patterns. */
  private patternStep = 0;
  private wasEnraged = false;
  private inEnemyPhase = false;
  private rng: Rng;
  private out: BattleEvent[] = [];

  constructor(options: BattleOptions, bare = false) {
    this.rng = new Rng(options.seed);
    this.enemy = options.enemy;
    this.enemyHp = options.enemy.hp;
    this.hp = options.hp;
    this.maxHp = options.maxHp;
    this.cartridge = options.cartridge ?? null;
    this.relics = options.relics ?? [];
    this.mods = options.mods ?? baseMods(options.cartridge?.colors);
    this.game = new Game(
      {
        seed: this.rng.int(2 ** 31),
        moves: MOVES_FOREVER,
        colorPool: this.mods.pool,
        upward: this.mods.upward,
        rules: [specialGemRule({ bigBomb: this.relics.includes(RELICS.bigBomb), crossLine: this.relics.includes(RELICS.crossLine) })],
      },
      bare,
    );
    if (bare) return;
    this.game.extraWrap = Boolean(this.cartridge?.alwaysWrap);
    if (this.mods.specialRain > 0) {
      const chance = this.mods.specialRain;
      this.game.onSpawn = (cell, game) => {
        if (game.random().next() < chance) cell.special = game.random().pick(['row', 'col', 'bomb'] as const);
      };
    }
    if (this.mods.corners) {
      for (const [x, y] of [[0, 0], [WIDTH - 1, 0], [0, HEIGHT - 1], [WIDTH - 1, HEIGHT - 1]]) {
        this.game.board[y][x] = this.game.newCell(-1, 'brick', { hp: 2 });
      }
    }
    this.headHp = (options.enemy.heads ?? []).map((head) => head.hp);
    this.enemyArmor = options.enemy.startArmor ?? 0;
    this.strength = options.enemy.startStrength ?? 0;
    this.drawPile = this.rng.shuffle(options.deck.map((def, uid) => ({ uid, def })));
    this.addJunk(JUNK_CARD, options.startJunk ?? 0);
    this.beginTurn();
    this.flush(); // The opening state is drawn directly, so nothing needs replaying.
  }

  /** The copy has its own randomness and a reshuffled draw pile, so a bot cannot peek ahead. */
  clone(): Battle {
    const copy = new Battle(
      { seed: this.rng.int(2 ** 31), enemy: this.enemy, deck: [], hp: this.hp, maxHp: this.maxHp, cartridge: this.cartridge, relics: this.relics, mods: this.mods },
      true,
    );
    copy.game = this.game.clone();
    copy.enemyHp = this.enemyHp;
    copy.strength = this.strength;
    copy.shield = this.shield;
    copy.energy = this.energy;
    copy.turn = this.turn;
    copy.phase = this.phase;
    copy.hand = [...this.hand];
    copy.drawPile = copy.rng.shuffle([...this.drawPile]);
    copy.discard = [...this.discard];
    copy.exhausted = [...this.exhausted];
    copy.intent = this.intent;
    copy.attackBonus = this.attackBonus;
    copy.shieldBonus = this.shieldBonus;
    copy.doubleNext = this.doubleNext;
    copy.bonusEnergy = this.bonusEnergy;
    copy.nextEnergy = this.nextEnergy;
    copy.weakSpot = this.weakSpot && { ...this.weakSpot };
    copy.weakDir = this.weakDir;
    copy.laser = this.laser;
    copy.stance = this.stance;
    copy.plagueColor = this.plagueColor;
    copy.decree = this.decree;
    copy.decreeColor = this.decreeColor;
    copy.headHp = [...this.headHp];
    copy.flipped = this.flipped;
    copy.hudLies = this.hudLies;
    copy.turnDamage = this.turnDamage;
    copy.turnShield = this.turnShield;
    copy.lit = this.lit && new Set(this.lit);
    copy.redEngine = this.redEngine;
    copy.redStack = this.redStack;
    copy.fuseDamage = this.fuseDamage;
    copy.keepShield = this.keepShield;
    copy.chainPower = this.chainPower;
    copy.chainRefund = this.chainRefund;
    copy.luckyColor = this.luckyColor;
    copy.cardsThisTurn = this.cardsThisTurn;
    copy.frozen = this.frozen;
    copy.enemyArmor = this.enemyArmor;
    copy.chainPaid = this.chainPaid;
    copy.redPaid = this.redPaid;
    copy.nextJunkUid = this.nextJunkUid;
    copy.patternStep = this.patternStep;
    copy.wasEnraged = this.wasEnraged;
    return copy;
  }

  get intentText(): string {
    return this.intent.map((action) => describeAction(action, this.strength)).join('，');
  }

  get marksLeft(): number {
    let n = 0;
    this.game.forEachCell((cell) => {
      if (cell.mark) n++;
    });
    return n;
  }

  /** What would land if the turn ended right now: the number shown next to the enemy. */
  incomingDamage(): number {
    let total = 0;
    const hit = (damage: number) => Math.max(0, damage + this.strength);
    for (const action of this.frozen ? [] : this.intent) {
      if (action.kind === 'attack') total += hit(action.damage) * (action.hits ?? 1);
      if (action.kind === 'aim' || action.kind === 'column') total += this.marksLeft * hit(action.damage);
      if (action.kind === 'mirror') total += Math.round(this.turnDamage * action.ratio);
      if (action.kind === 'laser') total += this.laserHits() * hit(action.damage);
    }
    this.game.forEachCell((cell) => {
      if (cell.kind === 'gem' && cell.fuse === 1) total += cell.hp;
    });
    this.game.forEachCell((cell, pos) => {
      if (cell.kind === 'tank' && pos.y >= HEIGHT - TANK_STEPS) total += cell.fuse + this.strength;
    });
    return total + this.game.count('virus') * VIRUS_DAMAGE;
  }

  /** The soonest a tank on the board reaches the bottom, in turns; null without tanks. */
  turnsUntilTank(): number | null {
    let lowest = -1;
    this.game.forEachCell((cell, pos) => {
      if (cell.kind === 'tank') lowest = Math.max(lowest, pos.y);
    });
    return lowest < 0 ? null : Math.ceil((HEIGHT - lowest) / TANK_STEPS);
  }

  /** What a card costs right now, with discounts applied. */
  costOf(card: CardInstance): number {
    const discount = this.cardsThisTurn === 0 && this.has(RELICS.firstFree) ? 1 : 0;
    const extra = (card.cursed ? 1 : 0) + (this.decree === 'cardsCost' ? 1 : 0);
    return Math.max(0, card.def.cost - discount + extra);
  }

  /** How many gems the coming laser would strike. */
  laserHits(): number {
    if (!this.laser) return 0;
    const { y, color } = this.laser;
    return this.game.board[y].filter((cell) => cell?.color === color).length;
  }

  /** What each swap costs right now. */
  get swapCost(): number {
    return this.decree === 'freeSwap' ? 0 : SWAP_COST;
  }

  /** The heads that can still act, for the panel. */
  headsAlive(): { name: string; hp: number; color: number }[] {
    return (this.enemy.heads ?? []).map((head, i) => ({ name: head.name, hp: this.headHp[i], color: head.color })).filter((h) => h.hp > 0);
  }

  /** A failed swap gives away any disguised gem involved. Returns those it exposed. */
  expose(a: Pos, b: Pos): Pos[] {
    const shown: Pos[] = [];
    for (const p of [a, b]) {
      const cell = this.game.board[p.y]?.[p.x];
      if (cell && cell.fake !== undefined) {
        cell.fake = undefined;
        shown.push(p);
      }
    }
    return shown;
  }

  canPlay(card: CardInstance): boolean {
    return this.phase === 'player' && this.costOf(card) <= this.energy && card.def.playable !== false;
  }

  private has(relic: Relic): boolean {
    return this.relics.includes(relic);
  }

  /** True while the player still has something to spend energy on. */
  canAct(): boolean {
    if (this.phase !== 'player') return false;
    if (this.energy >= this.swapCost && this.game.validMoves().length > 0) return true;
    return this.hand.some((card) => this.canPlay(card));
  }

  swap(a: Pos, b: Pos): BattleEvent[] | null {
    if (this.phase !== 'player' || this.energy < this.swapCost) return null;
    const events = this.game.trySwap(a, b);
    if (!events) return null;
    this.actionDamage = 0;
    this.setEnergy(this.energy - this.swapCost);
    this.absorb(events);
    return this.flush();
  }

  /** Whether this brick can be slid in this direction. Pushing off the edge is allowed. */
  canPush(from: Pos, dx: number, dy: number): boolean {
    if (this.phase !== 'player' || this.enemy.mechanic !== 'push' || this.energy < SWAP_COST) return false;
    if (this.game.board[from.y]?.[from.x]?.kind !== 'brick') return false;
    const x = from.x + dx;
    const y = from.y + dy;
    if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return true;
    return this.game.board[y][x]?.kind === 'gem';
  }

  /** Slides a brick, trading places with the gem behind it. Off the edge, it hits the enemy. */
  push(from: Pos, dx: number, dy: number): BattleEvent[] | null {
    if (!this.canPush(from, dx, dy)) return null;
    this.actionDamage = 0;
    this.setEnergy(this.energy - SWAP_COST);
    const to = { x: from.x + dx, y: from.y + dy };
    const offEdge = to.x < 0 || to.x >= WIDTH || to.y < 0 || to.y >= HEIGHT;
    this.onBoard((ctx) => {
      const { board } = ctx.game;
      if (offEdge) {
        ctx.destroy([from], 'rule', 0);
        return;
      }
      const brick = board[from.y][from.x]!;
      const gem = board[to.y][to.x]!;
      board[to.y][to.x] = brick;
      board[from.y][from.x] = gem;
      ctx.emit({
        type: 'shift',
        moves: [
          { id: brick.id, from, to },
          { id: gem.id, from: to, to: from },
        ],
      });
    });
    if (offEdge) this.hitEnemy(BRICK_THROW_DAMAGE, from);
    return this.flush();
  }

  /** Cells the player can see, marked gems included. Null means the whole board. */
  litCells(): Pos[] | null {
    if (!this.lit) return null;
    const cells = new Set(this.lit);
    this.game.forEachCell((cell, pos) => {
      if (cell.mark) cells.add(pos.y * WIDTH + pos.x);
    });
    return [...cells].map((n) => ({ x: n % WIDTH, y: Math.floor(n / WIDTH) }));
  }

  private lightUp(center: Pos, radius: number): void {
    if (!this.lit) return;
    for (let y = center.y - radius; y <= center.y + radius; y++) {
      for (let x = center.x - radius; x <= center.x + radius; x++) {
        if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT) this.lit.add(y * WIDTH + x);
      }
    }
  }

  playCard(uid: number, target: Pos | null): BattleEvent[] | null {
    const index = this.hand.findIndex((card) => card.uid === uid);
    if (index < 0) return null;
    const card = this.hand[index];
    if (!this.canPlay(card)) return null;
    if (card.def.target !== 'none' && !target) return null;
    this.actionDamage = 0;
    this.setEnergy(this.energy - this.costOf(card));
    this.cardsThisTurn++;
    this.hand.splice(index, 1);
    (card.def.exhaust ? this.exhausted : this.discard).push(card);
    this.out.push({ type: 'cardPlayed', def: card.def }, { type: 'hand' });
    const times = this.doubleNext ? 2 : 1;
    this.doubleNext = false;
    for (let i = 0; i < times && this.phase === 'player'; i++) card.def.play(this, target);
    return this.flush();
  }

  /** Discards the hand, lets the enemy act, and starts the next turn if the player survives. */
  endTurn(): BattleEvent[] {
    if (this.phase !== 'player') return [];
    this.discard.push(...this.hand);
    this.hand = [];
    this.out.push({ type: 'hand' });
    this.attackBonus = 0;
    this.shieldBonus = 0;
    this.doubleNext = false;
    this.game.extraWrap = Boolean(this.cartridge?.alwaysWrap);

    this.inEnemyPhase = true;
    this.enemyPhase();
    this.inEnemyPhase = false;
    if (this.phase === 'player' && this.cartridge?.shieldCounter && this.shield > 0) {
      this.hitEnemy(this.shield);
    }
    if (this.phase === 'player') this.beginTurn();
    return this.flush();
  }

  // ---- For cards ----

  hitEnemy(amount: number, at?: Pos): void {
    if (this.phase !== 'player' && this.phase !== 'won') return;
    const stanced = this.stance === 'guard' ? Math.ceil(amount / 2) : this.stance === 'open' ? amount * 2 : amount;
    const absorbed = Math.min(this.enemyArmor, stanced);
    this.enemyArmor -= absorbed;
    const dealt = stanced - absorbed;
    this.enemyHp = Math.max(0, this.enemyHp - dealt);
    this.actionDamage += stanced;
    if (!this.inEnemyPhase) this.turnDamage += stanced;
    this.stats.maxHit = Math.max(this.stats.maxHit, this.actionDamage);
    this.out.push({ type: 'enemyHit', amount: dealt, hp: this.enemyHp, armor: this.enemyArmor, at });
    this.checkWon();
  }

  addShield(amount: number, at?: Pos): void {
    this.shield += amount;
    if (!this.inEnemyPhase) this.turnShield += amount;
    this.stats.maxShield = Math.max(this.stats.maxShield, this.shield);
    this.out.push({ type: 'shieldGain', amount, shield: this.shield, at });
  }

  heal(amount: number, at?: Pos): void {
    const healed = Math.min(amount, this.maxHp - this.hp);
    if (healed <= 0) return;
    this.hp += healed;
    this.out.push({ type: 'heal', amount: healed, hp: this.hp, at });
  }

  gainEnergy(amount: number, at?: Pos): void {
    this.setEnergy(this.energy + amount, at);
  }

  draw(count: number): void {
    let drew = false;
    for (let i = 0; i < count && this.hand.length < MAX_HAND; i++) {
      if (this.drawPile.length === 0) {
        if (this.discard.length === 0) break;
        this.drawPile = this.rng.shuffle(this.discard);
        this.discard = [];
      }
      this.hand.push(this.drawPile.pop()!);
      drew = true;
    }
    if (drew) this.out.push({ type: 'hand' });
  }

  /** Lets a card change the board. What it destroys pays out like any other cleared gem. */
  onBoard(effect: (ctx: ResolveContext) => void): void {
    this.absorb(this.game.act(effect));
  }

  /** Status cards dropped into the discard pile, which clog hands until they are spent. */
  addJunk(junk: CardDef, count: number): void {
    for (let i = 0; i < count; i++) this.discard.push({ uid: this.nextJunkUid++, def: junk });
  }

  clearMarks(): void {
    const ids: number[] = [];
    this.game.forEachCell((cell) => {
      if (cell.mark) {
        cell.mark = false;
        ids.push(cell.id);
      }
    });
    if (ids.length > 0) this.out.push({ type: 'mark', ids, on: false });
  }

  // ---- Internals ----

  private setEnergy(energy: number, at?: Pos): void {
    const delta = energy - this.energy;
    this.energy = energy;
    this.out.push({ type: 'energy', delta, energy, at });
  }

  private flush(): BattleEvent[] {
    const events = this.out;
    this.out = [];
    return events;
  }

  private checkWon(): void {
    if (this.enemyHp > 0 || this.phase !== 'player') return;
    this.phase = 'won';
    this.out.push({ type: 'won' });
  }

  /** Copies board events to the output, turning each gem cleared into its reward along the way. */
  private absorb(events: GameEvent[]): void {
    let chain = 1;
    for (const event of events) {
      this.out.push(event);
      if (event.type === 'match') {
        chain = event.chain;
        for (const group of event.groups) this.payMatchBonus(group.color, group.cells[0]);
        this.stats.maxChain = Math.max(this.stats.maxChain, chain);
        if (chain >= 2 && this.chainPower && this.chainRefund < CHAIN_POWER_CAP && !this.inEnemyPhase) {
          this.chainRefund++;
          this.gainEnergy(1, event.groups[0].cells[0]);
        }
        if (chain >= 3 && !this.chainPaid && this.has(RELICS.chainEnergy) && !this.inEnemyPhase) {
          this.chainPaid = true;
          this.gainEnergy(1, event.groups[0].cells[0]);
        }
      } else if (event.type === 'destroy') {
        this.payRelics(event);
        if (event.cause !== 'rule') this.payGems(event, chain);
      }
    }
  }

  private payRelics(event: Extract<GameEvent, { type: 'destroy' }>): void {
    if (this.lit) for (const cell of event.cells) this.lightUp(cell.pos, 1);
    if (this.inEnemyPhase) return; // Crosshairs firing and tanks landing are not the player's doing.
    const bombs = event.cells.filter((c) => c.kind === 'gem' && (c.fuse ?? 0) > 0);
    if (bombs.length > 0) {
      this.hitEnemy(bombs.reduce((sum, c) => sum + Math.round((c.hp ?? 0) * BOMB_RETURN), 0), bombs[0].pos);
    }
    const specials = event.cells.filter((c) => c.special);
    if (specials.length > 0) {
      this.stats.specials += specials.length;
      const perSpecial = this.fuseDamage + (this.has(RELICS.spark) ? 4 : 0);
      if (perSpecial > 0) this.hitEnemy(perSpecial * specials.length, specials[0].pos);
    }
    if (this.has(RELICS.markBounce)) {
      const marks = event.cells.filter((c) => c.mark);
      if (marks.length > 0) this.hitEnemy(marks.length * 5, marks[0].pos);
    }
    if (this.has(RELICS.breaker)) {
      const blockers = event.cells.filter((c) => c.color < 0);
      if (blockers.length > 0) this.hitEnemy(blockers.length * 4, blockers[0].pos);
    }
  }

  private payMatchBonus(color: number, at: Pos): void {
    if (color === GEM_ENERGY) this.refundEnergy(1, at);
    if (color === GEM_DRAW) {
      this.draw(1);
      if (this.mods.purpleHit > 0) this.hitEnemy(this.mods.purpleHit, at);
    }
    if (color === GEM_ATTACK && this.redEngine > 0) this.redStack += this.redEngine;
  }

  /** Effects of a gem's position or colour on this enemy, separate from what the gem pays. */
  private strikeMechanics(event: Extract<GameEvent, { type: 'destroy' }>): void {
    const spot = this.weakSpot;
    if (spot && event.cells.some((c) => c.pos.x === spot.x && c.pos.y === spot.y)) {
      this.enemyArmor = 0;
      this.hitEnemy(WEAKSPOT_DAMAGE, spot);
      this.out.push({ type: 'enemyArmor', amount: 0, armor: 0 });
    }
    if (this.headHp.length > 0) {
      const heads = this.enemy.heads!;
      let changed = false;
      for (const cell of event.cells) {
        heads.forEach((head, i) => {
          if (head.color === cell.color && this.headHp[i] > 0) {
            this.headHp[i] = Math.max(0, this.headHp[i] - HEAD_DAMAGE_PER_GEM);
            changed = true;
          }
        });
      }
      if (changed) this.out.push({ type: 'heads' });
    }
  }

  private payGems(event: Extract<GameEvent, { type: 'destroy' }>, chain: number): void {
    if (!this.inEnemyPhase) this.strikeMechanics(event);
    const counts = [0, 0, 0, 0, 0];
    let at: Pos | undefined;
    for (const cell of event.cells) {
      if (cell.color < 0) continue;
      if (this.decree === 'noColor' && cell.color === this.decreeColor) continue;
      counts[cell.color]++;
      at ??= cell.pos;
    }
    if (!at) return;
    const c = this.cartridge;
    const chainFactor = (c?.chainFactor ?? 1) * (this.decree === 'doubleChain' ? 2 : 1);
    const chainWorth = 1 + (chain - 1) * CHAIN_STEP * chainFactor;
    const causeWorth = event.cause === 'match' ? 1 : event.cause === 'special' ? (c?.cardGemFactor ? 1.2 : 0.7) : (c?.cardGemFactor ?? CARD_GEM_WORTH);
    const worth = chainWorth * causeWorth;
    const lucky = (color: number) => (this.luckyColor === color ? 2 : 1);
    const { gemBonus } = this.mods;
    const first = (color: number): Pos | undefined => event.cells.find((c) => c.color === color)?.pos;
    if (counts[GEM_ATTACK] > 0) {
      if (!this.redPaid && !this.inEnemyPhase && this.has(RELICS.redFirst)) {
        this.redPaid = true;
        this.hitEnemy(6, first(GEM_ATTACK));
      }
      this.hitEnemy(Math.round(counts[GEM_ATTACK] * (DAMAGE_PER_GEM + this.attackBonus + this.redStack + gemBonus[GEM_ATTACK] + (c?.redBonus ?? 0)) * worth * lucky(GEM_ATTACK)), first(GEM_ATTACK));
    }
    if (counts[GEM_SHIELD] > 0) {
      this.addShield(Math.round(counts[GEM_SHIELD] * (SHIELD_PER_GEM + this.shieldBonus + gemBonus[GEM_SHIELD]) * worth * lucky(GEM_SHIELD)), first(GEM_SHIELD));
      if (this.mods.blueSplash > 0) this.hitEnemy(counts[GEM_SHIELD] * this.mods.blueSplash, first(GEM_SHIELD));
    }
    if (counts[GEM_HEAL] > 0) this.heal(Math.round(counts[GEM_HEAL] * (HEAL_PER_GEM + gemBonus[GEM_HEAL]) * worth * lucky(GEM_HEAL)), first(GEM_HEAL));
    if (event.cause === 'match') return; // Energy and cards from a match were paid per group.
    const energy = Math.floor(counts[GEM_ENERGY] / LOOSE_GEMS_PER_POINT);
    if (energy > 0) this.refundEnergy(energy, first(GEM_ENERGY));
    const cards = Math.floor(counts[GEM_DRAW] / LOOSE_GEMS_PER_POINT);
    if (cards > 0) this.draw(cards);
  }

  private refundEnergy(amount: number, at?: Pos): void {
    const granted = Math.min(amount, this.mods.bonusEnergyCap - this.bonusEnergy);
    if (granted <= 0) return;
    this.bonusEnergy += granted;
    this.gainEnergy(granted, at);
  }

  private beginTurn(): void {
    this.turn++;
    this.turnDamage = 0;
    this.turnShield = 0;
    this.bonusEnergy = 0;
    this.cardsThisTurn = 0;
    this.chainPaid = false;
    this.redPaid = false;
    this.chainRefund = 0;
    if (this.mods.luckyColor) this.luckyColor = this.rng.pick([...new Set(this.mods.pool)]);
    if (!this.keepShield) this.shield = this.has(RELICS.shieldKeep) ? Math.floor(this.shield / 2) : 0;
    if (this.turn === 1 && this.has(RELICS.startShield)) this.shield += 12;
    this.energy = Math.max(1, ENERGY_PER_TURN + (this.cartridge?.extraEnergy ?? 0) + this.mods.extraEnergy + this.nextEnergy);
    this.nextEnergy = 0;
    if (this.cartridge?.hpLossPerTurn && this.turn > 1) {
      this.hp = Math.max(1, this.hp - this.cartridge.hpLossPerTurn);
      this.out.push({ type: 'playerHit', amount: this.cartridge.hpLossPerTurn, blocked: 0, hp: this.hp, shield: 0 });
    }
    if (this.enemy.mechanic === 'dark') {
      this.lit = new Set();
      for (let i = 0; i < LIT_PATCHES; i++) this.lightUp({ x: this.rng.int(WIDTH), y: this.rng.int(HEIGHT) }, 1);
    }
    this.laser = null;
    this.stance = null;
    this.decree = null;
    this.moveWeakSpot();
    if (this.enemy.mechanic === 'plague') this.plagueColor = this.rng.pick(this.mods.pool);
    this.intent = this.chooseIntent();
    this.telegraph();
    if (this.cartridge?.specialsPerTurn) this.artisanTurn(this.cartridge.specialsPerTurn);
    this.draw(HAND_DRAW + (this.cartridge?.extraDraw ?? 0) + (this.has(RELICS.extraDraw) ? 1 : 0) + this.mods.drawDelta);
    this.out.push({ type: 'turnStart', turn: this.turn });
  }

  private artisanTurn(count: number): void {
    this.onBoard((ctx) => {
      const gems = ctx.game.plainGems().filter((p) => !ctx.game.board[p.y][p.x]!.special);
      this.rng.shuffle(gems);
      for (const p of gems.slice(0, count)) {
        const cell = ctx.game.board[p.y][p.x]!;
        ctx.transform(p, ctx.game.newCell(cell.color, 'gem', { special: this.rng.int(2) === 0 ? 'row' : 'col', mark: cell.mark }));
      }
    });
  }

  private moveWeakSpot(): void {
    if (this.enemy.mechanic !== 'weakspot') return;
    if (!this.weakSpot) {
      this.weakSpot = { x: this.rng.int(WIDTH), y: 2 + this.rng.int(HEIGHT - 3) };
      return;
    }
    let x = this.weakSpot.x + this.weakDir;
    if (x < 0 || x >= WIDTH) {
      this.weakDir = -this.weakDir;
      x = this.weakSpot.x + this.weakDir;
    }
    this.weakSpot = { x, y: this.weakSpot.y };
  }

  private chooseIntent(): EnemyAction[] {
    if (this.enemy.heads) {
      const acting = this.enemy.heads.flatMap((head, i) => (this.headHp[i] > 0 ? head.actions : []));
      if (acting.length > 0) return acting;
    }
    const enraged = this.enemy.enraged && this.enemyHp * 2 < this.enemy.hp;
    if (enraged && !this.wasEnraged) {
      this.wasEnraged = true;
      this.patternStep = 0;
    }
    const pattern = enraged ? this.enemy.enraged! : this.enemy.pattern;
    return pattern[this.patternStep++ % pattern.length];
  }

  /** Crosshairs go on as soon as the intent shows, because they are the puzzle of the turn. */
  private telegraph(): void {
    const ids: number[] = [];
    for (const action of this.intent) {
      if (action.kind === 'laser') this.laser = { y: this.rng.int(HEIGHT), color: this.rng.pick(this.mods.pool) };
      if (action.kind === 'stance') this.stance = action.mode;
      if (action.kind === 'decree') this.rollDecree();
      if (action.kind === 'aim') {
        const gems = this.game.plainGems().filter((p) => !this.game.board[p.y][p.x]!.mark);
        this.rng.shuffle(gems);
        for (const p of gems.slice(0, action.count)) ids.push(this.markCell(p));
      } else if (action.kind === 'column') {
        const x = this.bestColumn();
        for (let y = 0; y < HEIGHT; y++) {
          if (this.game.board[y][x]?.kind === 'gem') ids.push(this.markCell({ x, y }));
        }
      }
    }
    if (ids.length > 0) this.out.push({ type: 'mark', ids, on: true });
  }

  private rollDecree(): void {
    this.decree = this.rng.pick(['noColor', 'cardsCost', 'freeSwap', 'doubleChain'] as const);
    this.decreeColor = this.rng.pick(this.mods.pool);
  }

  private markCell(p: Pos): number {
    const cell = this.game.board[p.y][p.x]!;
    cell.mark = true;
    return cell.id;
  }

  private bestColumn(): number {
    const open: number[] = [];
    for (let x = 0; x < WIDTH; x++) {
      let gems = 0;
      for (let y = 0; y < HEIGHT; y++) if (this.game.board[y][x]?.kind === 'gem') gems++;
      if (gems >= HEIGHT - 2) open.push(x);
    }
    return open.length > 0 ? this.rng.pick(open) : this.rng.int(WIDTH);
  }

  private hurtPlayer(amount: number, at?: Pos): void {
    if (this.phase !== 'player' || amount <= 0) return;
    const blocked = Math.min(this.shield, amount);
    this.shield -= blocked;
    const dealt = amount - blocked;
    this.hp = Math.max(0, this.hp - dealt);
    this.out.push({ type: 'playerHit', amount: dealt, blocked, hp: this.hp, shield: this.shield, at });
    if (this.hp <= 0) {
      this.phase = 'lost';
      this.out.push({ type: 'lost' });
    }
  }

  private enemyPhase(): void {
    this.hazards();
    if (this.frozen) {
      this.frozen = false;
      this.clearMarks();
      this.out.push({ type: 'enemyAct', label: '它被冻住了' });
      return;
    }
    for (const action of this.intent) {
      if (this.phase !== 'player') return;
      this.out.push({ type: 'enemyAct', label: describeAction(action, this.strength) });
      this.resolve(action);
    }
  }

  /** Viruses and tanks already on the board act before the enemy's new move. */
  private hazards(): void {
    const viruses = this.game.count('virus');
    if (viruses > 0) {
      this.hurtPlayer(viruses * VIRUS_DAMAGE);
      if (this.phase === 'player') {
        this.onBoard((ctx) => (this.enemy.mechanic === 'plague' ? this.spreadPlague(ctx) : this.spreadVirus(ctx)));
      }
    }
    this.tickBombs();
    for (let step = 0; step < TANK_STEPS && this.phase === 'player'; step++) {
      if (this.game.count('tank') > 0) this.onBoard((ctx) => this.advanceTanks(ctx));
    }
  }

  /** Each time bomb counts down, and the ones reaching zero go off where they sit. */
  private tickBombs(): void {
    const ticking: { id: number; fuse: number }[] = [];
    const blasts: { pos: Pos; damage: number }[] = [];
    this.game.forEachCell((cell, pos) => {
      if (cell.kind !== 'gem' || !cell.fuse) return;
      cell.fuse--;
      ticking.push({ id: cell.id, fuse: cell.fuse });
      if (cell.fuse === 0) blasts.push({ pos, damage: cell.hp });
    });
    if (ticking.length === 0) return;
    this.out.push({ type: 'fuse', bombs: ticking });
    for (const { pos, damage } of blasts) {
      if (this.phase !== 'player') return;
      this.hurtPlayer(damage, pos);
    }
    if (blasts.length === 0 || this.phase !== 'player') return;
    this.onBoard((ctx) => {
      for (const { pos } of blasts) {
        const cells: Pos[] = [];
        for (let y = pos.y - 1; y <= pos.y + 1; y++) {
          for (let x = pos.x - 1; x <= pos.x + 1; x++) {
            if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT) cells.push({ x, y });
          }
        }
        ctx.emit({ type: 'explode', center: pos, cells });
        ctx.destroy(cells, 'rule', 0);
      }
    });
  }

  /** Every gem of the plague colour touching a virus falls to it, however many that is. */
  private spreadPlague(ctx: ResolveContext): void {
    const { game } = ctx;
    const targets = new Map<number, Pos>();
    game.forEachCell((cell, pos) => {
      if (cell.kind !== 'virus') return;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = pos.x + dx;
        const y = pos.y + dy;
        if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) continue;
        const near = game.board[y][x];
        if (near?.kind === 'gem' && near.color === this.plagueColor) targets.set(y * WIDTH + x, { x, y });
      }
    });
    for (const pos of targets.values()) ctx.transform(pos, game.newCell(-1, 'virus', { hp: 1 }));
  }

  private spreadVirus(ctx: ResolveContext): void {
    const { game } = ctx;
    const targets: Pos[] = [];
    game.forEachCell((cell, pos) => {
      if (cell.kind !== 'virus') return;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = pos.x + dx;
        const y = pos.y + dy;
        if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT && game.board[y][x]?.kind === 'gem') targets.push({ x, y });
      }
    });
    if (targets.length > 0) ctx.transform(this.rng.pick(targets), game.newCell(-1, 'virus', { hp: 1 }));
  }

  private advanceTanks(ctx: ResolveContext): void {
    const { game } = ctx;
    const shifts: { id: number; from: Pos; to: Pos }[] = [];
    for (let y = HEIGHT - 1; y >= 0; y--) {
      for (let x = 0; x < WIDTH; x++) {
        const cell = game.board[y][x];
        if (cell?.kind !== 'tank') continue;
        if (y === HEIGHT - 1) {
          this.hurtPlayer(Math.max(0, cell.fuse + this.strength), { x, y });
          ctx.destroy([{ x, y }], 'rule', 0);
          continue;
        }
        const below = game.board[y + 1][x];
        // Other blockers hold a tank in place until the way is clear.
        if (!below || below.kind === 'gem') {
          game.board[y + 1][x] = cell;
          game.board[y][x] = below;
          shifts.push({ id: cell.id, from: { x, y }, to: { x, y: y + 1 } });
          if (below) shifts.push({ id: below.id, from: { x, y: y + 1 }, to: { x, y } });
        }
      }
    }
    if (shifts.length > 0) ctx.emit({ type: 'shift', moves: shifts });
  }

  private resolve(action: EnemyAction): void {
    switch (action.kind) {
      case 'attack':
        for (let i = 0; i < (action.hits ?? 1); i++) this.hurtPlayer(Math.max(0, action.damage + this.strength));
        break;
      case 'aim':
      case 'column':
        this.fireMarks(Math.max(0, action.damage + this.strength));
        break;
      case 'wall':
        this.onBoard((ctx) => this.placeBlockers(ctx, 'brick', action.count, action.hp));
        break;
      case 'infect':
        this.onBoard((ctx) => this.placeBlockers(ctx, 'virus', action.count, 1));
        break;
      case 'tank':
        this.onBoard((ctx) => {
          const open: Pos[] = [];
          for (let x = 0; x < WIDTH; x++) if (ctx.game.board[0][x]?.kind === 'gem') open.push({ x, y: 0 });
          if (open.length > 0) {
            ctx.transform(this.rng.pick(open), ctx.game.newCell(-1, 'tank', { hp: action.hp, fuse: action.damage }));
          }
        });
        break;
      case 'buff':
        this.strength += action.strength;
        break;
      case 'laser': {
        const { laser } = this;
        if (laser) {
          const struck = this.laserHits();
          for (let i = 0; i < struck; i++) this.hurtPlayer(Math.max(0, action.damage + this.strength), { x: i, y: laser.y });
        }
        break;
      }
      case 'stance':
      case 'decree':
        break; // Both took effect when announced.
      case 'disguise':
        this.onBoard((ctx) => {
          const gems = ctx.game.plainGems().filter((p) => ctx.game.board[p.y][p.x]!.fake === undefined);
          this.rng.shuffle(gems);
          const pool = this.mods.pool;
          for (const p of gems.slice(0, action.count)) {
            const cell = ctx.game.board[p.y][p.x]!;
            const others = pool.filter((c) => c !== cell.color);
            if (others.length > 0) ctx.transform(p, ctx.game.newCell(cell.color, 'gem', { fake: this.rng.pick(others), mark: cell.mark }));
          }
        });
        break;
      case 'rise':
        this.onBoard((ctx) => {
          for (let y = HEIGHT - 1; y >= 0; y--) {
            const row = ctx.game.board[y];
            if (row.some((cell) => cell?.kind === 'gem')) {
              row.forEach((cell, x) => {
                if (cell?.kind === 'gem') ctx.transform({ x, y }, ctx.game.newCell(-1, 'brick', { hp: action.hp }));
              });
              return;
            }
          }
        });
        break;
      case 'curse': {
        const clean = [...this.drawPile, ...this.discard].filter((card) => !card.cursed);
        this.rng.shuffle(clean);
        for (const card of clean.slice(0, action.count)) card.cursed = true;
        break;
      }
      case 'steal': {
        const pile = this.discard.length > 0 ? this.discard : this.drawPile;
        if (pile.length > 0) {
          const [stolen] = pile.splice(this.rng.int(pile.length), 1);
          this.exhausted.push(stolen);
          this.out.push({ type: 'enemyAct', label: `偷走了「${stolen.def.name}」` });
        }
        break;
      }
      case 'meta':
        if (action.effect === 'flip') this.flipped = !this.flipped;
        if (action.effect === 'lie') this.hudLies = !this.hudLies;
        this.out.push({ type: 'meta', effect: action.effect });
        break;
      case 'plant':
        this.onBoard((ctx) => {
          const gems = ctx.game.plainGems().filter((p) => !ctx.game.board[p.y][p.x]!.fuse);
          this.rng.shuffle(gems);
          for (const p of gems.slice(0, action.count)) {
            const cell = ctx.game.board[p.y][p.x]!;
            ctx.transform(p, ctx.game.newCell(cell.color, 'gem', { fuse: action.fuse, hp: Math.max(0, action.damage + this.strength), mark: cell.mark }));
          }
        });
        break;
      case 'mirror': {
        this.hurtPlayer(Math.round(this.turnDamage * action.ratio));
        const armor = Math.round(this.turnShield * action.ratio);
        if (armor > 0 && this.phase === 'player') {
          this.enemyArmor += armor;
          this.out.push({ type: 'enemyArmor', amount: armor, armor: this.enemyArmor });
        }
        break;
      }
      case 'armor':
        this.enemyArmor += action.amount;
        this.out.push({ type: 'enemyArmor', amount: action.amount, armor: this.enemyArmor });
        break;
      case 'jam':
        this.addJunk(JUNK_CARD, action.count);
        break;
      case 'drain':
        this.nextEnergy -= action.amount;
        break;
      case 'heal': {
        const healed = Math.min(action.amount, this.enemy.hp - this.enemyHp);
        this.enemyHp += healed;
        this.out.push({ type: 'enemyHeal', amount: healed, hp: this.enemyHp });
        break;
      }
    }
  }

  private fireMarks(damage: number): void {
    const marked: Pos[] = [];
    this.game.forEachCell((cell, pos) => {
      if (cell.mark) marked.push(pos);
    });
    for (const pos of marked) this.hurtPlayer(damage, pos);
    if (this.phase !== 'player' || marked.length === 0) return;
    this.onBoard((ctx) => ctx.destroy(marked, 'rule', 0));
  }

  private placeBlockers(ctx: ResolveContext, kind: 'brick' | 'virus', count: number, hp: number): void {
    const gems = ctx.game.plainGems();
    this.rng.shuffle(gems);
    for (const pos of gems.slice(0, count)) ctx.transform(pos, ctx.game.newCell(-1, kind, { hp }));
  }
}
