import type { Cartridge } from '../core/game';
import { WIDTH, type Pos } from '../core/types';

const SEARCH_RADIUS_BY_LEVEL = [2, 4, WIDTH * 2];
const ECHO_CHAIN_BY_LEVEL = [0, 1, 2];

function mirror(p: Pos): Pos {
  return { x: WIDTH - 1 - p.x, y: p.y };
}

export const twinCartridge: Cartridge = {
  id: 'twin',
  label: '2P',
  name: '双打',
  describe: (level) => {
    const reach = level === 3 ? '棋盘任意位置' : `镜像位置附近 ${SEARCH_RADIUS_BY_LEVEL[level - 1]} 格内`;
    const chain = level > 1 ? `，连锁从 ${ECHO_CHAIN_BY_LEVEL[level - 1] + 1} 开始` : '';
    return `第二个手柄跟着你走：每走一步，它在${reach}找一步能消除的，免费多走一步${chain}。`;
  },

  echoChain: (level) => ECHO_CHAIN_BY_LEVEL[level - 1],

  /** Picks the legal move closest to the mirror image of the player's swap, if one is in reach. */
  echoMove(a, _b, game, level) {
    const target = mirror(a);
    const radius = SEARCH_RADIUS_BY_LEVEL[level - 1];
    let best = null;
    let bestDistance = Infinity;
    for (const move of game.validMoves()) {
      const distance = Math.abs(move.a.x - target.x) + Math.abs(move.a.y - target.y);
      if (distance <= radius && distance < bestDistance) {
        best = move;
        bestDistance = distance;
      }
    }
    return best;
  },
};
