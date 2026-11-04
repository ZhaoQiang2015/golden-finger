import { Rng } from '../core/rng';
import { Battle } from './battle';
import { CARDS, REWARD_POOL, STARTER_DECK, type CardDef } from './cards';
import { CARTRIDGES, type BattleCartridge } from './cartridges';
import { atLevel, CHAPTERS, enemyById, MUTATIONS, mutated, type Chapter, type EnemyDef } from './enemies';
import { EVENTS, type EventDef } from './events';
import { baseMods, GEM_MODS, type BoardMods, type GemMod } from './gems';
import { MUTATORS, type Mutator } from './mutators';
import { emptyStats, type Locks, type RunStats } from './progress';
import { RELICS, RELIC_POOL, type Relic } from './relics';

export const START_HP = 70;
export const REST_HEAL_RATIO = 0.3;
export const STEPS_PER_CHAPTER = 4;
const REWARD_CHOICES = 3;
const BOSS_HEAL_RATIO = 0.4;

export const COINS_FIGHT = 30;
export const COINS_ELITE = 60;
export const COINS_BOSS = 80;
export const PRICE_CARD = 35;
export const PRICE_RARE = 65;
export const PRICE_RELIC = 110;
export const PRICE_REMOVE = 50;
export const PRICE_HEAL = 30;
export const PRICE_MOD = 80;
export const SHOP_HEAL = 20;

export type Rating = 'S' | 'A' | 'B' | 'C';
const RATING_COINS: Record<Rating, number> = { S: 15, A: 5, B: 0, C: 0 };

/** Fast and unhurt earns the top mark. */
export function rateFight(turns: number, hpLost: number, maxHp: number): Rating {
  const lost = hpLost / maxHp;
  if (turns <= 4 && lost <= 0.1) return 'S';
  if (turns <= 6 && lost <= 0.25) return 'A';
  if (lost <= 0.5) return 'B';
  return 'C';
}

export interface FightReport {
  enemy: string;
  turns: number;
  hpLost: number;
  maxChain: number;
  maxHit: number;
  rating: Rating;
  coins: number;
  bonusCoins: number;
}

export type NodeKind = 'fight' | 'elite' | 'rest' | 'shop' | 'event' | 'boss' | 'forge';

export interface MapNode {
  kind: NodeKind;
  enemy?: EnemyDef;
  event?: EventDef;
}

export interface ShopStock {
  cards: { card: CardDef; price: number; sold: boolean }[];
  relic: { relic: Relic; price: number; sold: boolean } | null;
  mod: { mod: GemMod; price: number; sold: boolean } | null;
  removed: boolean;
}

export type RunPhase = 'map' | 'battle' | 'cartridge' | 'reward' | 'rest' | 'shop' | 'event' | 'forge' | 'victory' | 'gameover';

export interface RunOptions {
  chapters?: readonly Chapter[];
  cartridge?: BattleCartridge | null;
  /** The opening fight's enemy, when a lesson depends on it. */
  firstEnemy?: EnemyDef;
  /** The difficulty level, 0 for none. */
  level?: number;
  /** What has not been earned yet. Nothing is locked by default. */
  locks?: Locks;
  mutator?: Mutator | null;
}

export interface RunSave {
  v: 2;
  mods: string[];
  level: number;
  mutator: string | null;
  bosses: string[];
  stats: RunStats;
  seed: number;
  deck: string[];
  hp: number;
  maxHp: number;
  coins: number;
  chapter: number;
  step: number;
  cartridge: string;
  relics: string[];
  doors: { kind: NodeKind; enemy?: string; event?: string }[];
  fightsWon: number;
}

function cardById(id: string): CardDef {
  return (CARDS as Record<string, CardDef>)[id];
}

function starterDeck(cartridge: BattleCartridge): CardDef[] {
  return cartridge.starter.map(cardById);
}

/** One attempt: a deck, a health bar and a purse carried along a route of three chapters. */
export class BattleRun {
  deck: CardDef[] = [...STARTER_DECK];
  hp = START_HP;
  maxHp = START_HP;
  coins = 0;
  chapter = 0;
  /** Doors passed in this chapter; the boss comes after the last. */
  step = 0;
  fightsWon = 0;
  phase: RunPhase = 'battle';
  battle: Battle;
  offers: CardDef[] = [];
  relicOffers: Relic[] = [];
  doors: MapNode[] = [];
  shop: ShopStock | null = null;
  event: EventDef | null = null;
  node: MapNode;
  relics: Relic[] = [];
  cartridge: BattleCartridge | null;
  cartridgeOffers: BattleCartridge[] = [];
  /** Coins and such from the fight just won, for the reward screen. */
  lastCoins = 0;
  lastReport: FightReport | null = null;
  /** The gem changes chosen so far, in order. */
  gemMods: GemMod[] = [];
  modOffers: GemMod[] = [];
  readonly level: number;
  readonly mutator: Mutator | null;
  /** This run's boss for each chapter. */
  bosses: EnemyDef[];
  stats: RunStats;
  private readonly locks: Locks | null;
  private rng: Rng;
  private readonly chapters: readonly Chapter[];

  constructor(seed: number, options: RunOptions = {}) {
    this.rng = new Rng(seed);
    this.chapters = options.chapters ?? CHAPTERS;
    this.cartridge = options.cartridge ?? null;
    this.level = options.level ?? 0;
    this.locks = options.locks ?? null;
    this.mutator = options.mutator ?? null;
    this.stats = emptyStats(this.level);
    this.bosses = this.chapters.map((chapter) => this.rng.pick(chapter.bosses));
    const hpCut = (this.level >= 5 ? 15 : 0) - (this.mutator?.maxHpDelta ?? 0);
    this.maxHp = START_HP - hpCut;
    this.hp = this.maxHp;
    if (this.cartridge) this.deck = starterDeck(this.cartridge);
    this.node = { kind: 'fight', enemy: options.firstEnemy ?? this.rng.pick(this.chapters[0].normals) };
    this.battle = this.newBattle();
    const open = CARTRIDGES.filter((c) => !this.locks?.cartridges.has(c.id));
    this.cartridgeOffers = this.rng.shuffle(open).slice(0, REWARD_CHOICES);
  }

  get chapterInfo(): Chapter {
    return this.chapters[this.chapter];
  }

  /** Before the first fight the cartridge simply replaces the battle that was waiting. */
  installBeforeStart(cartridge: BattleCartridge): void {
    this.cartridge = cartridge;
    this.deck = starterDeck(cartridge);
    this.battle = this.newBattle();
  }

  /** Whether a card fits this run's cartridge, for the mark on the reward screen. */
  fits(card: CardDef): boolean {
    return Boolean(this.cartridge?.likes.includes(card.id));
  }

  private newBattle(): Battle {
    return new Battle({
      seed: this.rng.int(2 ** 31),
      enemy: atLevel(this.node.enemy!, this.level, this.mutator?.enemyHpFactor),
      deck: this.deck,
      hp: this.hp,
      maxHp: this.maxHp,
      cartridge: this.cartridge,
      relics: this.relics,
      mods: this.boardMods(),
      startJunk: this.level >= 4 ? 1 : 0,
    });
  }

  /** Everything that shapes the board this run: the cartridge, the mutator and each gem change. */
  boardMods(): BoardMods {
    const mods = baseMods(this.cartridge?.colors);
    this.mutator?.mods?.(mods);
    for (const mod of this.gemMods) mod.apply(mods);
    return mods;
  }

  /** The colours on the board, with how common each is, for the map screen. */
  chapterBoss(): EnemyDef {
    return this.bosses[this.chapter];
  }

  /** Call once the current battle has ended. */
  settle(): void {
    if (this.battle.phase === 'lost') {
      this.hp = 0;
      this.phase = 'gameover';
      return;
    }
    if (this.battle.phase !== 'won') return;
    const hpLost = Math.max(0, this.hp - this.battle.hp);
    this.hp = this.battle.hp;
    if (this.relics.includes(RELICS.winHeal)) this.hp = Math.min(this.maxHp, this.hp + 8);
    this.fightsWon++;
    const { kind } = this.node;
    const base = kind === 'boss' ? COINS_BOSS : kind === 'elite' ? COINS_ELITE : COINS_FIGHT;
    const factor = (this.relics.includes(RELICS.coinBoost) ? 1.5 : 1) * (this.mutator?.coinFactor ?? 1) * (this.level >= 3 ? 0.75 : 1);
    const rating = rateFight(this.battle.turn, hpLost, this.maxHp);
    const bonusCoins = RATING_COINS[rating];
    const coins = Math.round(base * factor);
    this.lastCoins = coins + bonusCoins;
    this.coins += this.lastCoins;
    this.lastReport = {
      enemy: this.battle.enemy.name,
      turns: this.battle.turn,
      hpLost,
      maxChain: this.battle.stats.maxChain,
      maxHit: this.battle.stats.maxHit,
      rating,
      coins,
      bonusCoins,
    };
    this.collectStats();
    this.stats.fightsWon = this.fightsWon;
    this.stats.coinsEarned += this.lastCoins;
    if (kind === 'boss') this.stats.bossesBeaten++;
    if (kind === 'boss' && this.chapter + 1 >= this.chapters.length) {
      this.stats.won = true;
      this.phase = 'victory';
      return;
    }
    if (!this.cartridge) {
      this.phase = 'cartridge';
      return;
    }
    this.rollOffers();
    this.relicOffers = kind === 'boss' || kind === 'elite' ? this.rollRelics(2) : [];
    if (kind === 'boss') this.hp = Math.min(this.maxHp, this.hp + Math.round(this.maxHp * BOSS_HEAL_RATIO));
    this.phase = 'reward';
  }

  private collectStats(): void {
    const { stats } = this.battle;
    this.stats.maxChain = Math.max(this.stats.maxChain, stats.maxChain);
    this.stats.maxHit = Math.max(this.stats.maxHit, stats.maxHit);
    this.stats.maxSpecials = Math.max(this.stats.maxSpecials, stats.specials);
    this.stats.maxShield = Math.max(this.stats.maxShield, stats.maxShield);
    this.stats.cartridge = this.cartridge?.id ?? null;
  }

  /** One offer always suits the cartridge, so every reward screen has a direction to follow. */
  private rollOffers(): void {
    this.offers = this.rollCards(REWARD_CHOICES, true);
  }

  private rollCards(count: number, includeLiked: boolean): CardDef[] {
    const pool = this.rng.shuffle(this.openCards()).filter((card) => !card.rare || this.rng.int(2) === 0);
    const liked = includeLiked ? pool.find((card) => this.fits(card)) : undefined;
    const rest = pool.filter((card) => card !== liked);
    return this.rng.shuffle([...(liked ? [liked] : []), ...rest.slice(0, count - (liked ? 1 : 0))]);
  }

  private openCards(): CardDef[] {
    return [...new Set(REWARD_POOL)].filter((card) => !this.locks?.cards.has(card.id));
  }

  private rollRelics(count: number): Relic[] {
    const open = RELIC_POOL.filter((relic) => !this.relics.includes(relic) && !this.locks?.relics.has(relic.id));
    return this.rng.shuffle(open).slice(0, count);
  }

  private rollMods(count: number): GemMod[] {
    const mods = this.boardMods();
    const open = GEM_MODS.filter((mod) => !this.locks?.mods.has(mod.id) && (!mod.can || mod.can(mods)));
    return this.rng.shuffle([...open]).slice(0, count);
  }

  /** First-time players get their cartridge after the first fight, in place of a card. */
  chooseCartridge(cartridge: BattleCartridge): void {
    if (this.phase !== 'cartridge') return;
    this.cartridge = cartridge;
    this.deck = starterDeck(cartridge);
    this.toMap();
  }

  /** Adds an offered card, or nothing when `index` is null. Then a relic if one is on offer. */
  choose(index: number | null): void {
    if (this.phase !== 'reward') return;
    if (index !== null) this.deck.push(this.offers[index]);
    this.offers = [];
    if (this.relicOffers.length > 0) return; // The reward screen asks for the relic next.
    this.toMap();
  }

  chooseRelic(index: number | null): void {
    if (this.phase !== 'reward') return;
    if (index !== null) this.gainRelic(this.relicOffers[index]);
    this.relicOffers = [];
    if (this.node.kind === 'boss') {
      this.modOffers = this.rollMods(REWARD_CHOICES);
      this.phase = 'forge';
      return;
    }
    this.toMap();
  }

  /** Changes the board for the rest of the run, or skips with null. */
  chooseMod(index: number | null): void {
    if (this.phase !== 'forge') return;
    if (index !== null) this.gemMods.push(this.modOffers[index]);
    this.modOffers = [];
    this.toMap();
  }

  gainRelic(relic: Relic): void {
    this.relics.push(relic);
    if (relic === RELICS.maxHp) {
      this.maxHp += 15;
      this.hp = Math.min(this.maxHp, this.hp + 15);
    }
  }

  private toMap(): void {
    if (this.node.kind === 'boss') {
      this.chapter++;
      this.step = 0;
    } else {
      this.step++;
    }
    this.doors = this.rollDoors();
    this.phase = 'map';
  }

  private rollDoors(): MapNode[] {
    const chapter = this.chapterInfo;
    if (this.step >= STEPS_PER_CHAPTER) return [{ kind: 'boss', enemy: this.chapterBoss() }];
    const fight = (): MapNode => ({ kind: 'fight', enemy: this.rng.pick(chapter.normals) });
    if (this.step === 0) return [fight()];
    const extras: NodeKind[] = ['elite', 'rest', 'shop', 'event', 'forge'];
    this.rng.shuffle(extras);
    const count = (this.rng.int(3) === 0 ? 2 : 1) + (this.mutator?.extraDoors ?? 0);
    const doors: MapNode[] = [fight()];
    for (const kind of extras.slice(0, count)) {
      if (kind === 'elite') doors.push({ kind, enemy: this.rollElite(chapter) });
      else if (kind === 'event') doors.push({ kind, event: this.rng.pick(EVENTS) });
      else doors.push({ kind });
    }
    return this.rng.shuffle(doors);
  }

  private rollElite(chapter: Chapter): EnemyDef {
    return this.rng.int(2) === 0 ? chapter.elite : mutated(chapter.elite, this.rng.pick(MUTATIONS).id);
  }

  /** Walks through a door. */
  enter(index: number): void {
    if (this.phase !== 'map') return;
    this.node = this.doors[index];
    switch (this.node.kind) {
      case 'fight':
      case 'elite':
      case 'boss':
        this.battle = this.newBattle();
        this.phase = 'battle';
        break;
      case 'rest':
        this.phase = 'rest';
        break;
      case 'shop':
        this.shop = this.rollShop();
        this.phase = 'shop';
        break;
      case 'event':
        this.event = this.node.event!;
        this.phase = 'event';
        break;
      case 'forge':
        this.modOffers = this.rollMods(REWARD_CHOICES);
        this.phase = 'forge';
        break;
    }
  }

  private rollShop(): ShopStock {
    const cards = this.rollCards(4, true).map((card) => ({ card, price: card.rare ? PRICE_RARE : PRICE_CARD, sold: false }));
    const relic = this.rollRelics(1)[0];
    const mod = this.rollMods(1)[0];
    return {
      cards,
      relic: relic ? { relic, price: PRICE_RELIC, sold: false } : null,
      mod: mod ? { mod, price: PRICE_MOD, sold: false } : null,
      removed: false,
    };
  }

  /** Leaves a rest, shop or event screen. */
  leave(): void {
    if (this.phase === 'rest' || this.phase === 'shop' || this.phase === 'event') this.toMap();
  }

  restHeal(): void {
    if (this.phase !== 'rest') return;
    this.heal(Math.round(this.maxHp * REST_HEAL_RATIO));
    this.toMap();
  }

  removeCard(index: number): void {
    this.deck.splice(index, 1);
  }

  heal(amount: number): void {
    this.hp = Math.min(this.maxHp, this.hp + amount);
  }

  /** Damage from outside a fight never kills: the run ends in battle, not on a menu. */
  lose(amount: number): void {
    this.hp = Math.max(1, this.hp - amount);
  }

  randomCard(rareOnly = false): CardDef {
    const pool = this.openCards().filter((card) => !rareOnly || card.rare);
    return this.rng.pick(pool.length > 0 ? pool : this.openCards());
  }

  randomRelic(): Relic | null {
    return this.rollRelics(1)[0] ?? null;
  }

  flip(): boolean {
    return this.rng.int(2) === 0;
  }

  buyCard(index: number): boolean {
    const item = this.shop?.cards[index];
    if (!item || item.sold || this.coins < item.price) return false;
    this.coins -= item.price;
    item.sold = true;
    this.deck.push(item.card);
    return true;
  }

  buyRelic(): boolean {
    const item = this.shop?.relic;
    if (!item || item.sold || this.coins < item.price) return false;
    this.coins -= item.price;
    item.sold = true;
    this.gainRelic(item.relic);
    return true;
  }

  buyMod(): boolean {
    const item = this.shop?.mod;
    if (!item || item.sold || this.coins < item.price) return false;
    this.coins -= item.price;
    item.sold = true;
    this.gemMods.push(item.mod);
    return true;
  }

  buyRemoval(index: number): boolean {
    if (!this.shop || this.shop.removed || this.coins < PRICE_REMOVE || this.deck.length <= 4) return false;
    this.coins -= PRICE_REMOVE;
    this.shop.removed = true;
    this.removeCard(index);
    return true;
  }

  buyHeal(): boolean {
    if (!this.shop || this.coins < PRICE_HEAL || this.hp >= this.maxHp) return false;
    this.coins -= PRICE_HEAL;
    this.heal(SHOP_HEAL);
    return true;
  }

  /** Only meaningful on the map, the one place a run is safe to resume from. */
  serialize(): RunSave | null {
    if (this.phase !== 'map' || !this.cartridge) return null;
    return {
      v: 2,
      mods: this.gemMods.map((mod) => mod.id),
      level: this.level,
      mutator: this.mutator?.id ?? null,
      bosses: this.bosses.map((boss) => boss.id),
      stats: this.stats,
      seed: this.rng.int(2 ** 31),
      deck: this.deck.map((card) => card.id),
      hp: this.hp,
      maxHp: this.maxHp,
      coins: this.coins,
      chapter: this.chapter,
      step: this.step,
      cartridge: this.cartridge.id,
      relics: this.relics.map((relic) => relic.id),
      doors: this.doors.map((door) => ({ kind: door.kind, enemy: door.enemy?.id, event: door.event?.id })),
      fightsWon: this.fightsWon,
    };
  }

  static restore(save: RunSave, locks?: Locks): BattleRun | null {
    if (save.v !== 2) return null;
    const cartridge = CARTRIDGES.find((c) => c.id === save.cartridge);
    const deck = save.deck.map(cardById);
    const bosses = save.bosses.map(enemyById);
    if (!cartridge || deck.some((card) => !card) || bosses.some((boss) => !boss)) return null;
    const run = new BattleRun(save.seed, {
      cartridge,
      level: save.level,
      locks,
      mutator: MUTATORS.find((m) => m.id === save.mutator) ?? null,
    });
    run.bosses = bosses as EnemyDef[];
    run.stats = save.stats;
    run.gemMods = save.mods.map((id) => GEM_MODS.find((mod) => mod.id === id)).filter((m): m is GemMod => Boolean(m));
    run.deck = deck;
    run.hp = save.hp;
    run.maxHp = save.maxHp;
    run.coins = save.coins;
    run.chapter = save.chapter;
    run.step = save.step;
    run.fightsWon = save.fightsWon;
    run.relics = save.relics.map((id) => RELIC_POOL.find((relic) => relic.id === id)).filter((r): r is Relic => Boolean(r));
    run.doors = save.doors.map((door) => ({
      kind: door.kind,
      enemy: door.enemy ? enemyById(door.enemy) : undefined,
      event: EVENTS.find((e) => e.id === door.event),
    }));
    run.phase = 'map';
    return run;
  }
}
