import type { Cartridge } from '../core/game';
import { ballCartridge } from './ball';
import { bombCartridge } from './bomb';
import { chompCartridge } from './chomp';
import { coinCartridge } from './coin';
import { lineCartridge } from './line';
import { livesCartridge } from './lives';
import { pipeCartridge } from './pipe';
import { spreadCartridge } from './spread';
import { twinCartridge } from './twin';

export const STARTER_CARTRIDGES: readonly Cartridge[] = [bombCartridge, ballCartridge, pipeCartridge];

export const ALL_CARTRIDGES: readonly Cartridge[] = [
  ...STARTER_CARTRIDGES,
  coinCartridge,
  spreadCartridge,
  lineCartridge,
  chompCartridge,
  twinCartridge,
  livesCartridge,
];

export const MAX_CARTRIDGE_LEVEL = 3;
export const MAX_SLOTS = 3;
