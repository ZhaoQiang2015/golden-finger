import type { Cartridge } from '../core/game';

const FACTOR_PER_LIFE = 0.12;

export const livesCartridge: Cartridge = {
  id: 'lives',
  label: 'LIFE',
  name: '续命',
  livesOnPick: 1,
  describe: (level) =>
    `插上或升级时 +1 条命。每剩一条命，所有得分 +${Math.round(FACTOR_PER_LIFE * level * 100)}%。活得越稳，分越高。`,

  scoreFactor: (game, level) => 1 + FACTOR_PER_LIFE * level * game.lives,
};
