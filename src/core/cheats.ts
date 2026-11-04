import type { CheatId } from './types';

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface CheatDef {
  id: CheatId;
  /** Short label for the pixel font. */
  banner: string;
  name: string;
  blurb: string;
  code: readonly Direction[];
}

const U = 'up';
const D = 'down';
const L = 'left';
const R = 'right';

export const CHEATS: readonly CheatDef[] = [
  { id: 'clear', banner: 'CHEAT ON!', name: '金手指', blurb: '清除场上最多的一种颜色，并从 3 连锁起算。', code: [U, U, D, D, L, R, L, R] },
  { id: 'rewind', banner: 'REWIND +5', name: '倒带', blurb: '本关多 5 步。', code: [L, L, R, R, L, L, R, R] },
  { id: 'turbo', banner: 'TURBO x3', name: '连发', blurb: '接下来 3 步所有得分 ×3。', code: [D, D, D, U, U, U] },
  { id: 'recolor', banner: 'RECOLOR!', name: '改色', blurb: '把最少的颜色全部变成最多的颜色，通常会炸开。', code: [R, D, L, U, R, D, L, U] },
];

export const ARROWS: Record<Direction, string> = { up: '↑', down: '↓', left: '←', right: '→' };
