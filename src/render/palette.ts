/** An original limited palette in the spirit of 8-bit consoles. */
export const INK = 0x0c0c14;
export const PANEL = 0x18182c;
export const FRAME = 0x5858a0;
export const CELL_A = 0x20203a;
export const CELL_B = 0x282846;
export const WHITE = 0xfcfcfc;
export const GREY = 0x8c8ca8;
export const GOLD = 0xfcc838;
export const RED = 0xe83820;
export const GREEN = 0x58d854;
export const PIPE_GREEN = 0x00a844;
export const PIPE_DARK = 0x005c24;

export interface GemPalette {
  base: number;
  light: number;
  dark: number;
}

export const GEM_PALETTES: readonly GemPalette[] = [
  { base: 0xe83820, light: 0xfca890, dark: 0x8c1000 }, // red diamond
  { base: 0x3cbcfc, light: 0xc0ecfc, dark: 0x0058a8 }, // blue circle
  { base: 0x58d854, light: 0xc8fcb0, dark: 0x007818 }, // green triangle
  { base: 0xfcc838, light: 0xfcf0a8, dark: 0xa86000 }, // yellow square
  { base: 0xd868f8, light: 0xf4c4fc, dark: 0x6c20a8 }, // purple star
];

export function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
