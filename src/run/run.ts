import { ALL_CARTRIDGES, MAX_CARTRIDGE_LEVEL, MAX_SLOTS, STARTER_CARTRIDGES } from '../cartridges';
import { Game, type Cartridge, type InstalledCartridge } from '../core/game';
import { Rng } from '../core/rng';
import type { CheatId, GameEvent } from '../core/types';
import { STAGES, type Stage } from './stages';

export const START_LIVES = 3;
export const START_CHEAT_CHARGES = 1;
export const LIFE_ON_BOSS = 1;

export type Offer =
  | { kind: 'new'; cartridge: Cartridge; level: 1 }
  | { kind: 'upgrade'; cartridge: Cartridge; level: number }
  | { kind: 'life' };

export type RunPhase = 'pick' | 'play' | 'victory' | 'gameover';
export type LevelOutcome = 'continue' | 'cleared' | 'bossDefeated' | 'failed' | 'victory' | 'gameover';

export interface RunOptions {
  stages?: readonly Stage[];
  /** Cartridges this player has unlocked. */
  unlocked?: readonly Cartridge[];
}

export class Run {
  phase: RunPhase = 'pick';
  stageIndex = 0;
  lives = START_LIVES;
  installed: InstalledCartridge[] = [];
  offers: Offer[] = [];
  cheatCharges = START_CHEAT_CHARGES;
  totalScore = 0;
  bossesDefeated = 0;
  game: Game | null = null;
  private readonly rng: Rng;
  readonly stages: readonly Stage[];
  private readonly unlocked: readonly Cartridge[];

  constructor(seed: number, options: RunOptions = {}) {
    this.rng = new Rng(seed);
    this.stages = options.stages ?? STAGES;
    this.unlocked = options.unlocked ?? ALL_CARTRIDGES;
    this.offers = this.firstOffers();
  }

  get stage(): Stage {
    return this.stages[this.stageIndex];
  }

  get slotsFull(): boolean {
    return this.installed.length >= MAX_SLOTS;
  }

  /** Takes an offer. A new cartridge with no free slot needs `replaceSlot` to eject one. */
  pick(offerIndex: number, replaceSlot?: number): void {
    const offer = this.offers[offerIndex];
    if (this.phase !== 'pick' || !offer) throw new Error('No such offer');
    if (offer.kind === 'life') {
      this.lives++;
    } else if (offer.kind === 'upgrade') {
      this.installed.find((c) => c.def.id === offer.cartridge.id)!.level = offer.level;
      this.lives += offer.cartridge.livesOnPick ?? 0;
    } else {
      const entry = { def: offer.cartridge, level: 1 };
      if (this.slotsFull) {
        if (replaceSlot === undefined || !this.installed[replaceSlot]) throw new Error('Choose a slot to replace');
        this.installed[replaceSlot] = entry;
      } else {
        this.installed.push(entry);
      }
      this.lives += offer.cartridge.livesOnPick ?? 0;
    }
    this.startStage();
  }

  /** Call after each move has been played to find out what happens next. */
  checkOutcome(): LevelOutcome {
    const game = this.game;
    if (!game || this.phase !== 'play') throw new Error('No stage in progress');
    if (game.score >= this.stage.target) {
      const wasBoss = Boolean(this.stage.boss);
      this.totalScore += game.score;
      if (wasBoss) {
        this.bossesDefeated++;
        this.lives += LIFE_ON_BOSS;
        this.cheatCharges++;
      }
      this.stageIndex++;
      if (this.stageIndex >= this.stages.length) {
        this.phase = 'victory';
        return 'victory';
      }
      this.phase = 'pick';
      this.offers = this.buildOffers();
      return wasBoss ? 'bossDefeated' : 'cleared';
    }
    if (game.movesLeft > 0) return 'continue';
    this.lives--;
    if (this.lives <= 0) {
      this.totalScore += game.score;
      this.phase = 'gameover';
      return 'gameover';
    }
    this.startStage();
    return 'failed';
  }

  /** Spends a charge. Returns null if the player has none left. */
  useCheat(id: CheatId): GameEvent[] | null {
    if (this.cheatCharges <= 0 || !this.game || this.phase !== 'play') return null;
    this.cheatCharges--;
    return this.game.useCheat(id);
  }

  private startStage(): void {
    this.phase = 'play';
    this.game = new Game({
      seed: this.rng.int(2 ** 31),
      moves: this.stage.moves,
      cartridges: this.installed,
      rules: this.stage.rules,
      lives: this.lives,
    });
  }

  /** The very first choice uses the starters, so a new player meets the simplest rules. */
  private firstOffers(): Offer[] {
    return this.rng
      .shuffle(this.unlocked.filter((c) => STARTER_CARTRIDGES.includes(c)))
      .slice(0, 3)
      .map((cartridge): Offer => ({ kind: 'new', cartridge, level: 1 }));
  }

  private buildOffers(): Offer[] {
    const fresh: Offer[] = this.unlocked
      .filter((c) => !this.installed.some((i) => i.def.id === c.id))
      .map((cartridge) => ({ kind: 'new', cartridge, level: 1 }));
    const upgrades: Offer[] = this.installed
      .filter((c) => c.level < MAX_CARTRIDGE_LEVEL)
      .map((c) => ({ kind: 'upgrade', cartridge: c.def, level: c.level + 1 }));
    this.rng.shuffle(fresh);
    this.rng.shuffle(upgrades);
    // Keep a real choice between growing wider and growing stronger.
    const offers: Offer[] = [...fresh.slice(0, 2), ...upgrades.slice(0, 1)];
    for (const extra of [...upgrades.slice(1), ...fresh.slice(2)]) {
      if (offers.length < 3) offers.push(extra);
    }
    if (offers.length < 3) offers.push({ kind: 'life' });
    return this.rng.shuffle(offers);
  }
}
