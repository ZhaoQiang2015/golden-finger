import { Texture } from 'pixi.js';
import { COLORS } from '../core/types';
import { INK, cssColor, GEM_PALETTES, GOLD, GREY, PIPE_GREEN, RED, WHITE } from './palette';
import type { BossInfo } from '../run/stages';

export const GEM_SIZE = 22;

type Shape = (x: number, y: number) => boolean;

/** Each colour has its own shape so the game stays readable for colour-blind players. */
const SHAPES: readonly Shape[] = [
  (x, y) => Math.abs(x) + Math.abs(y) <= 1, // diamond
  (x, y) => x * x + y * y <= 0.96, // circle
  (x, y) => y >= -0.95 && y <= 0.85 && Math.abs(x) <= (y + 0.95) * 0.58, // triangle
  (x, y) => Math.abs(x) <= 0.82 && Math.abs(y) <= 0.82, // square
  (x, y) => {
    // five-pointed star
    const angle = Math.atan2(y, x) + Math.PI / 2;
    const sector = ((angle % ((2 * Math.PI) / 5)) + (2 * Math.PI) / 5) % ((2 * Math.PI) / 5);
    const t = Math.abs(sector - Math.PI / 5) / (Math.PI / 5);
    const radius = 0.48 + 0.52 * t;
    return Math.hypot(x, y) <= radius;
  },
];

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext('2d')!];
}

function toTexture(canvas: HTMLCanvasElement): Texture {
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  return texture;
}

export function drawGem(ctx: CanvasRenderingContext2D, color: number, size = GEM_SIZE): void {
  const shape = SHAPES[color];
  const palette = GEM_PALETTES[color];
  const half = size / 2;
  const inside = (px: number, py: number) => {
    const nx = (px + 0.5 - half) / (half - 1);
    const ny = (py + 0.5 - half) / (half - 1);
    return shape(nx, ny);
  };
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      if (!inside(px, py)) continue;
      const edge = !inside(px - 1, py) || !inside(px + 1, py) || !inside(px, py - 1) || !inside(px, py + 1);
      // Light comes from the top left, in hard bands like a hand-drawn sprite.
      const shade = (px + py) / (size * 2);
      let fill = palette.base;
      if (edge) fill = palette.dark;
      else if (shade < 0.36) fill = palette.light;
      else if (shade > 0.66) fill = palette.dark;
      ctx.fillStyle = cssColor(fill);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  ctx.fillStyle = cssColor(WHITE);
  const glint = Math.floor(size * 0.34);
  if (inside(glint, glint)) ctx.fillRect(glint, glint, 2, 2);
}

function drawBomb(ctx: CanvasRenderingContext2D, color: number): void {
  const size = GEM_SIZE;
  const palette = GEM_PALETTES[color];
  const cx = 11;
  const cy = 12.5;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const d = Math.hypot(px + 0.5 - cx, py + 0.5 - cy);
      if (d > 8.8) continue;
      let fill = INK;
      if (d > 7.6) fill = palette.base;
      else if (px + py < 17 && d > 4 && d < 6.5) fill = GREY;
      ctx.fillStyle = cssColor(fill);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  ctx.fillStyle = cssColor(GREY);
  ctx.fillRect(13, 2, 2, 3);
  ctx.fillRect(15, 1, 3, 1);
  ctx.fillStyle = cssColor(GOLD);
  ctx.fillRect(18, 0, 2, 2);
}

const SHELL_COLORS: Record<string, number> = {
  bomb: RED,
  ball: 0x3cbcfc,
  pipe: PIPE_GREEN,
  coin: GOLD,
  spread: 0xfc7460,
  line: 0xd868f8,
  chomp: 0x58d854,
  twin: 0x6888fc,
  lives: 0xfc98b8,
  punch: 0xe83820,
  uppercut: 0xa81000,
  guard: 0x3cbcfc,
  wall: 0x0058a8,
  paint: 0xd868f8,
  power: 0xfc7460,
  defuse: 0x58d854,
  turbo: 0xfcc838,
  bash: 0x3cbcfc,
  redtide: 0xe83820,
  bluetide: 0x3cbcfc,
  bigbomb: 0xa81000,
  guardup: 0x0058a8,
  vamp: 0xa81000,
  redraw: 0x6888fc,
  quake: 0xa86000,
  colorbomb: 0xd868f8,
  freeze: 0x3cbcfc,
  weaken: 0x8c8ca8,
  combo: 0xfc7460,
  charge: 0xfcc838,
  junk: 0x484868,
  makebomb: 0xe83820,
  makeline: 0x3cbcfc,
  rainbowmaker: 0xd868f8,
  snowball: 0xfcfcfc,
  fuse: 0xfcc838,
  fortify: 0x0058a8,
  shieldblast: 0x3cbcfc,
  chainpower: 0x58d854,
};

/** Each label is a small 8x6 picture; '#' uses the dark ink and '+' uses white. */
const LABEL_ART: Record<string, string[]> = {
  bomb: ['.....#+.', '...##...', '..####..', '.######.', '.######.', '..####..'],
  ball: ['....++..', '....++..', '........', '........', '.######.', '........'],
  pipe: ['.######.', '.######.', '..#++#..', '..#++#..', '..#++#..', '..#++#..'],
  coin: ['..####..', '.#+++##.', '.#+#+##.', '.#+#+##.', '.#+++##.', '..####..'],
  spread: ['#..#..#.', '.#.#.#..', '..###...', '...#....', '...#....', '...#....'],
  line: ['...##...', '...##...', '...##...', '...##...', '...##...', '...##...'],
  chomp: ['..####..', '.#+##+#.', '.######.', '.#.#.##.', '.#.#.#..', '..#.#...'],
  twin: ['.##..##.', '#++##++#', '#++##++#', '.##..##.', '........', '........'],
  lives: ['.##.##..', '#######.', '#######.', '.#####..', '..###...', '...#....'],
  punch: ['..####..', '.#+#+##.', '.######.', '.######.', '..####..', '..####..'],
  uppercut: ['...##...', '..####..', '.#+#+##.', '.######.', '..####..', '..####..'],
  guard: ['.######.', '.#++++#.', '.#++++#.', '..#++#..', '..#++#..', '...##...'],
  wall: ['##.##.##', '########', '.##.##.#', '########', '##.##.##', '########'],
  paint: ['.#####..', '.#++++#.', '.#####..', '...#....', '..###...', '..###...'],
  power: ['...#....', '..##....', '.####...', '...###..', '....##..', '....#...'],
  defuse: ['#..##..#', '.#.##.#.', '..####..', '..####..', '.#.##.#.', '#..##..#'],
  turbo: ['..#..#..', '.##.##..', '###.###.', '.##.##..', '..#..#..', '........'],
  bash: ['.####.+.', '.#++#.++', '.#++#+++', '..##..++', '...#..+.', '........'],
  redtide: ['...#....', '..###...', '.#####..', '.#####..', '..###...', '........'],
  bluetide: ['..####..', '.######.', '.######.', '.######.', '..####..', '........'],
  bigbomb: ['#..#+..#', '..###...', '.#####..', '#######.', '.#####..', '#..#...#'],
  guardup: ['...#....', '..###...', '.#####..', '...#....', '.######.', '.######.'],
  vamp: ['.#....#.', '.##..##.', '.######.', '.#+##+#.', '.######.', '..#..#..'],
  redraw: ['..####..', '.#....#.', '#.....##', '#....###', '.#......', '..####..'],
  quake: ['#..#..#.', '.##.##.#', '........', '#.##.##.', '.#..#..#', '........'],
  colorbomb: ['.+.##.+.', '...##...', '.######.', '.######.', '...##...', '.+.##.+.'],
  freeze: ['.##.##..', '.##.##..', '.##.##..', '.##.##..', '.##.##..', '.##.##..'],
  weaken: ['..##....', '.####...', '...##...', '...###..', '....###.', '.....##.'],
  combo: ['#.#.#.#.', '#.#.#.#.', '#.#.#.#.', '#.#.#.#.', '........', '#.#.#.#.'],
  charge: ['....##..', '...##...', '..####..', '...##...', '..##....', '.##.....'],
  junk: ['#.#..#.#', '.#.##.#.', '#.#..#.#', '.#.##.#.', '#.#..#.#', '.#.##.#.'],
  makebomb: ['.....#+.', '..###...', '.#####..', '.##+##..', '.#####..', '..###...'],
  makeline: ['........', '########', '++++++++', '########', '........', '........'],
  rainbowmaker: ['..####..', '.#....#.', '#..++..#', '#.+..+.#', '........', '........'],
  snowball: ['...#....', '...#....', '..###...', '.#####..', '.#####..', '..###...'],
  fuse: ['#.......', '.#......', '..##....', '....#+..', '.....+..', '......+.'],
  fortify: ['#.##.##.', '########', '#.#..#.#', '#.#..#.#', '########', '########'],
  shieldblast: ['#..##..#', '..####..', '.#+##+#.', '.######.', '..####..', '#..##..#'],
  chainpower: ['.##..##.', '#..##..#', '.##..##.', '#..##..#', '.##..##.', '........'],
};

/** Cartridge art: a small plastic shell with a label. Drawn on a 16x16 grid. */
export function drawCartridge(ctx: CanvasRenderingContext2D, id: string): void {
  ctx.fillStyle = cssColor(GREY);
  ctx.fillRect(1, 1, 14, 14);
  ctx.fillStyle = cssColor(0x5c5c78);
  ctx.fillRect(1, 12, 14, 3);
  ctx.fillStyle = cssColor(SHELL_COLORS[id] ?? GREY);
  ctx.fillRect(3, 3, 10, 8);
  (LABEL_ART[id] ?? []).forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      ctx.fillStyle = cssColor(ch === '+' ? WHITE : INK);
      ctx.fillRect(4 + x, 4 + y, 1, 1);
    });
  });
}

function drawBrick(ctx: CanvasRenderingContext2D, hp: number): void {
  const reinforced = hp >= 2;
  ctx.fillStyle = cssColor(reinforced ? 0x585878 : 0x8c4010);
  ctx.fillRect(1, 1, 20, 20);
  ctx.fillStyle = cssColor(reinforced ? 0x9c9cbc : 0xd87038);
  for (let row = 0; row < 3; row++) {
    const offset = row % 2 ? 6 : 0;
    for (let col = -1; col < 3; col++) {
      const x = 2 + col * 10 + offset;
      ctx.fillRect(Math.max(2, x), 2 + row * 6, Math.min(8, x + 8 - Math.max(2, x)), 5);
    }
  }
  if (reinforced) {
    ctx.fillStyle = cssColor(WHITE);
    for (const [x, y] of [[3, 3], [17, 3], [3, 17], [17, 17]]) ctx.fillRect(x, y, 2, 2);
  }
}

function drawVirus(ctx: CanvasRenderingContext2D): void {
  const cx = 11;
  const cy = 11;
  for (let py = 0; py < GEM_SIZE; py++) {
    for (let px = 0; px < GEM_SIZE; px++) {
      const dx = px + 0.5 - cx;
      const dy = py + 0.5 - cy;
      const angle = Math.atan2(dy, dx);
      const radius = 7.4 + 2.6 * Math.max(0, Math.cos(angle * 6));
      const d = Math.hypot(dx, dy);
      if (d > radius) continue;
      ctx.fillStyle = cssColor(d > radius - 1.2 ? 0x204c00 : d < 3 ? 0xc8fc40 : 0x6cc000);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  ctx.fillStyle = cssColor(INK);
  ctx.fillRect(7, 8, 3, 3);
  ctx.fillRect(13, 8, 3, 3);
  ctx.fillRect(8, 14, 7, 1);
  ctx.fillStyle = cssColor(RED);
  ctx.fillRect(8, 9, 1, 1);
  ctx.fillRect(14, 9, 1, 1);
}

function drawTank(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = cssColor(INK);
  ctx.fillRect(2, 1, 5, 18);
  ctx.fillRect(15, 1, 5, 18);
  ctx.fillStyle = cssColor(GREY);
  for (let y = 2; y < 19; y += 3) {
    ctx.fillRect(3, y, 3, 1);
    ctx.fillRect(16, y, 3, 1);
  }
  ctx.fillStyle = cssColor(0xa86000);
  ctx.fillRect(6, 3, 10, 13);
  ctx.fillStyle = cssColor(GOLD);
  ctx.fillRect(8, 6, 6, 6);
  ctx.fillStyle = cssColor(INK);
  ctx.fillRect(10, 12, 2, 9);
}

function drawCoin(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = cssColor(0xa86000);
  ctx.fillRect(2, 0, 5, 9);
  ctx.fillRect(0, 2, 9, 5);
  ctx.fillStyle = cssColor(GOLD);
  ctx.fillRect(2, 1, 5, 7);
  ctx.fillRect(1, 2, 7, 5);
  ctx.fillStyle = cssColor(WHITE);
  ctx.fillRect(3, 2, 1, 4);
}

function drawChomper(ctx: CanvasRenderingContext2D, open: boolean): void {
  const size = 24;
  const cx = 12;
  const cy = 12;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const dx = px + 0.5 - cx;
      const dy = py + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      if (d > 11) continue;
      const inMouth = open && dx > 0 && Math.abs(dy) < dx * 0.75;
      if (inMouth) continue;
      ctx.fillStyle = cssColor(d > 9.6 ? 0x007818 : 0x58d854);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  ctx.fillStyle = cssColor(WHITE);
  ctx.fillRect(9, 4, 4, 4);
  ctx.fillStyle = cssColor(INK);
  ctx.fillRect(11, 5, 2, 2);
  // Teeth, so that it reads as a monster and not a pie chart.
  ctx.fillStyle = cssColor(WHITE);
  if (open) {
    ctx.fillRect(16, 8, 2, 2);
    ctx.fillRect(19, 6, 2, 2);
    ctx.fillRect(16, 14, 2, 2);
    ctx.fillRect(19, 16, 2, 2);
  } else {
    for (let x = 14; x < 22; x += 3) ctx.fillRect(x, 12, 2, 2);
  }
}

/** 16x16 boss portraits. Letters index the colour table below. */
const BOSS_ART: Record<BossInfo['id'], { rows: string[]; colors: Record<string, number> }> = {
  tank: {
    colors: { k: INK, d: 0x5c3800, b: 0xa86000, g: GOLD, r: RED, w: WHITE, s: GREY },
    rows: [
      '.....gggggg.....',
      '....gbbbbbbg....',
      '...gbbbbbbbbg...',
      '..kkkkkkkkkkkk..',
      '...bwwbbbbwwb...',
      '...bwkbbbbkwb...',
      '...bbbbddbbbb...',
      '....bkkkkkkb....',
      '....bwkwkwkb....',
      '.....bbbbbb.....',
      '.ssssddggddssss.',
      'skkkkddggddkkkks',
      'sksksddddddsksks',
      'skkkkddddddkkkks',
      '.ssss.dddd.ssss.',
      '......kkkk......',
    ],
  },
  virus: {
    colors: { k: 0x102800, d: 0x204c00, m: 0x6cc000, l: 0xc8fc40, r: RED, w: WHITE, p: 0xd868f8 },
    rows: [
      '...p...pp...p...',
      '....p.pppp.p....',
      '.....pppppp.....',
      'd...dmmmmmmd...d',
      '.d.dmmmmmmmmd.d.',
      '..dmmlmmmmlmmd..',
      '.dmmwwmmmmwwmmd.',
      'dmmmwrmmmmrwmmmd',
      'dmmmmmmmmmmmmmmd',
      '.dmmmmkkkkmmmmd.',
      '..dmmkwkwkkmmd..',
      '...dmmkkkkmmd...',
      '.d..dmmmmmmd..d.',
      'd....dmmmmd....d',
      '......dddd......',
      '.....d....d.....',
    ],
  },
  bug: {
    colors: { k: INK, r: RED, o: 0xfc7460, w: WHITE, b: 0x3cbcfc, g: 0x58d854, m: 0xd868f8 },
    rows: [
      '..r..........r..',
      '...r........r...',
      '....rrrrrrrr....',
      '...rorrrrrror...',
      'b.rrwwrrrrwwrr.m',
      '.brrwkrrrrkwrrm.',
      '..rrrrrrrrrrrr..',
      'g.roookkkkooor.g',
      '.groookkkkoorg..',
      '..roooowwoooor..',
      'm.rooookkoooor.b',
      '.mroooowwoooorb.',
      '..roookkkkooor..',
      '.r.rooooooooor.r',
      'r...rrrrrrrr...r',
      '...r........r...',
    ],
  },
};

export function drawBoss(ctx: CanvasRenderingContext2D, id: BossInfo['id']): void {
  const art = BOSS_ART[id];
  art.rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      ctx.fillStyle = cssColor(art.colors[ch] ?? WHITE);
      ctx.fillRect(x, y, 1, 1);
    });
  });
}

function canvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): Texture {
  const [canvas, ctx] = makeCanvas(width, height);
  draw(ctx);
  return toTexture(canvas);
}

export interface GameTextures {
  gems: Texture[];
  bombs: Texture[];
  pixel: Texture;
  ball: Texture;
  scanlines: Texture;
  cartridges: Record<string, Texture>;
  bricks: Record<number, Texture>;
  virus: Texture;
  tank: Texture;
  coin: Texture;
  chomper: [Texture, Texture];
  bosses: Record<BossInfo['id'], Texture>;
}

export function buildTextures(): GameTextures {
  const gems: Texture[] = [];
  const bombs: Texture[] = [];
  for (let color = 0; color < COLORS; color++) {
    gems.push(canvasTexture(GEM_SIZE, GEM_SIZE, (ctx) => drawGem(ctx, color)));
    bombs.push(canvasTexture(GEM_SIZE, GEM_SIZE, (ctx) => drawBomb(ctx, color)));
  }
  return {
    gems,
    bombs,
    pixel: canvasTexture(1, 1, (ctx) => {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 1, 1);
    }),
    ball: canvasTexture(8, 8, (ctx) => {
      ctx.fillStyle = cssColor(WHITE);
      ctx.fillRect(2, 0, 4, 8);
      ctx.fillRect(0, 2, 8, 4);
      ctx.fillStyle = cssColor(GREY);
      ctx.fillRect(5, 5, 1, 1);
    }),
    // Two logical rows repeated: a clear row and a faint dark row.
    scanlines: canvasTexture(2, 2, (ctx) => {
      ctx.fillStyle = 'rgba(0,0,0,0.20)';
      ctx.fillRect(0, 1, 2, 1);
    }),
    cartridges: Object.fromEntries(
      Object.keys(SHELL_COLORS).map((id) => [id, canvasTexture(16, 16, (ctx) => drawCartridge(ctx, id))]),
    ),
    bricks: {
      1: canvasTexture(GEM_SIZE, GEM_SIZE, (ctx) => drawBrick(ctx, 1)),
      2: canvasTexture(GEM_SIZE, GEM_SIZE, (ctx) => drawBrick(ctx, 2)),
    },
    virus: canvasTexture(GEM_SIZE, GEM_SIZE, drawVirus),
    tank: canvasTexture(GEM_SIZE, GEM_SIZE, drawTank),
    coin: canvasTexture(9, 9, drawCoin),
    chomper: [canvasTexture(24, 24, (ctx) => drawChomper(ctx, true)), canvasTexture(24, 24, (ctx) => drawChomper(ctx, false))],
    bosses: {
      tank: canvasTexture(16, 16, (ctx) => drawBoss(ctx, 'tank')),
      virus: canvasTexture(16, 16, (ctx) => drawBoss(ctx, 'virus')),
      bug: canvasTexture(16, 16, (ctx) => drawBoss(ctx, 'bug')),
    },
  };
}
