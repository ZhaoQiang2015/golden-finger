import type { Cartridge } from '../core/game';

const MULTIPLIER_BY_LEVEL = [2, 2.5, 3];

export const pipeCartridge: Cartridge = {
  id: 'pipe',
  label: 'PIPE',
  name: '水管',
  wrap: true,
  describe: (level) =>
    `棋盘左右相通，可以跨边交换和匹配；炸弹和弹球也能穿越。跨边消除得分 ×${MULTIPLIER_BY_LEVEL[level - 1]}。`,

  scoreMultiplier: (group, level) => (group.wrapped ? MULTIPLIER_BY_LEVEL[level - 1] : 1),
};
