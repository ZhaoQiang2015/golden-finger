import { cssColor, INK, WHITE } from '../render/palette';
import { drawBoss } from '../render/textures';
import type { EnemyArt } from './enemies';

interface Art {
  /** Left half of a 16x16 sprite, eight characters a row. The right half mirrors it. */
  half: string[];
  colors: Record<string, number>;
}

const EYES = { W: WHITE, k: INK };

const ART: Partial<Record<EnemyArt, Art>> = {
  brick: {
    colors: { ...EYES, r: 0x8c4010, R: 0xd87038 },
    half: [
      '........', '..rrrrrr', '.rRRRrRR', '.rrrrrrr', '.rRRrRRR', '.rrrrrrr', '.rRWWRRr', '.rRWkRRr',
      '.rrrrrrr', '.rRRrRRR', '.rRkkkkk', '.rRkWkWk', '.rrrrrrr', '..rr.rr.', '..rr.rr.', '........',
    ],
  },
  sniper: {
    colors: { ...EYES, g: 0x38a838, G: 0x90e060, r: 0xe83820 },
    half: [
      '..g.....', '...g....', '....g...', '...gGGGG', '..gGGGGG', '.gGGrrGG', '.gGrWWrG', '.gGrWkrG',
      '.gGGrrGG', '..gGGGGG', '...gGkkG', 'g..gGGGG', '.g.gGGGG', '..ggGGGG', '...gg.gg', '..g...g.',
    ],
  },
  germ: {
    colors: { ...EYES, g: 0x4c8c00, G: 0x8cd000, p: 0xd868f8 },
    half: [
      '....g...', '.g..gg..', '..g.GGGG', '...GGGGG', '..GGpGGG', 'ggGGGGGG', '..GGWWGG', '.GGGWkGG',
      '.GGGGGGG', 'ggGGGGkk', '..GGGkWk', '..GpGGkk', '...GGGGG', '..g.GGGG', '.g..gg..', '....g...',
    ],
  },
  crab: {
    colors: { ...EYES, b: 0x0058a8, B: 0x3cbcfc, g: 0x8c8ca8 },
    half: [
      '........', '.BB.....', 'BBBB..W.', 'B.BB..k.', 'BBBB..g.', '.BB.bbbb', '..BbBBBB', '..bBBgBB',
      '.bBBBBgB', '.bBBBBBB', '.bBBkkkk', '..bBBBBB', '...bbbbb', '..b.b.b.', '.b..b..b', '........',
    ],
  },
  knight: {
    colors: { ...EYES, s: 0x8c8ca8, S: 0xd0d0e8, r: 0xe83820, d: 0x484868 },
    half: [
      '......rr', '.....rrr', '....SSSS', '...SSSSS', '...Sddkd', '...Sdddd', '...SSSSS', '.s..SSSS',
      '.ss.dSSS', '.Ss.dSSr', '.Ss.dSSr', '.ss.dSSS', '.s..dSSS', '....dSS.', '...ddSS.', '...ddd..',
    ],
  },
  glitch: {
    colors: { ...EYES, c: 0x00e8d8, m: 0xfc40c0, y: 0xfce038, d: 0x202040 },
    half: [
      '..c...m.', 'm...dddd', '...ddddd', '.c.dmcdd', '..dddddd', 'y.dWWddd', '..dWkddd', '.mdddddc',
      '..dddddd', 'c.dkkkkk', '..dkWkWk', '.y.ddddd', '...ddddm', 'm.c.dddd', '.....c..', '..y.....',
    ],
  },
  wasp: {
    colors: { ...EYES, y: 0xfcc838, k2: INK, w: 0xc0ecfc, o: 0xa86000 },
    half: [
      '........', '.ww.....', 'wwww....', 'wwwww.yy', '.wwwwyyy', '..wwyWWy', '...yyWky', '...yyyyy',
      '...kkkkk', '...yyyyy', '...kkkkk', '...yyyyy', '....kkkk', '.....yyy', '......oo', '.......o',
    ],
  },
  ghost: {
    colors: { ...EYES, d: 0x5848a8, D: 0x8878e8, l: 0xc8c0fc },
    half: [
      '.....ddd', '....dDDD', '...dDDDD', '..dDlDDD', '..dDDDDD', '..dDWWDD', '..dDWkDD', '..dDDDDD',
      '..dDDDDD', '..dDDkkk', '..dDDDDD', '..dDDDDD', '..dDDDDD', '..dDdDDd', '..d.d.d.', '.....d..',
    ],
  },
  golem: {
    colors: { ...EYES, g: 0x585878, G: 0x8c8ca8, o: 0xfc7460 },
    half: [
      '....gggg', '...gGGGG', '...gGGgG', '...gGoGG', '...gGGGG', '.gggGkkk', 'gGGggggg', 'gGGgGGGG',
      'gGGgGgGG', 'gGGgGGGG', 'gGGgGGgG', '.ggggggg', '...gGGG.', '...gGGG.', '..ggGGG.', '..gggg..',
    ],
  },
  phantom: {
    colors: { ...EYES, a: 0x3c3c64, b: 0x5858a0, c: 0xfc40c0 },
    half: [
      '.......a', '....a.bb', '...a.bbb', '..a.bbbb', '...bbbbb', '.a.bccbb', '...bWWbb', 'a..bWkbb',
      '...bbbbb', '.a.bbkkk', '...bbbbb', '..a.bbbb', '...a.bbb', '.a...bb.', '...a..b.', '.......a',
    ],
  },
  mage: {
    colors: { ...EYES, p: 0x6c20a8, P: 0xd868f8, y: 0xfcc838, f: 0xfcd8a8, b: 0xfcfcfc },
    half: [
      '.......y', '......pP', '.....pPP', '....pPPP', '...pPPPy', '..ppppPP', '....ffff', '....fWkf',
      '....ffff', '...bbfff', '...bbbbb', '..pPPbbb', '.ypPPPPP', '.y.pPPPP', '.y.pPPPP', '.y.ppppp',
    ],
  },
  brickking: {
    colors: { ...EYES, r: 0x8c4010, R: 0xd87038, y: 0xfcc838, Y: 0xa86000 },
    half: [
      'y..y..y.', 'yYyyYyyy', 'YYYYYYYY', '.rrrrrrr', '.rRRrRRR', '.rrrrrrr', '.rRWWRRr', '.rRWkRRr',
      '.rrrrrrr', '.rRrRRRR', '.rRkkkkk', '.rRkWkWk', '.rrrrrrr', 'rrrr.rrr', 'rRRr.rRR', 'rrrr.rrr',
    ],
  },
  hive: {
    colors: { ...EYES, y: 0xfcc838, o: 0xa86000, w: 0xc0ecfc, c: 0xe83820 },
    half: [
      '.......c', '......cc', '.ww..yyy', 'wwww.yyy', 'wwwwyyWW', 'wwwwyyWk', '.wwwyyyy', '..wwookk',
      '...yyyyy', '..ooooo.', '.yyyyyyy', '.ooooooo', '..yyyyyy', '..oooooo', '...yyyyy', '.....ooo',
    ],
  },
  twins: {
    colors: { ...EYES, s: 0x585878, S: 0x8c8ca8, r: 0xe83820, b: 0x3cbcfc, g: 0x58d854 },
    half: [
      's.s.s.s.', 'ssssssss', 's.SSSSSS', 's.SrrrrS', 'ssSrWWrS', 's.SrWkrS', 's.SrrrrS', 'ssSSSSSS',
      's.SgSgSg', 's.SSSSSS', 'ssSbbbbS', 's.SbWWbS', 's.SbWkbS', 'ssSbbbbS', 's.SSSSSS', 'ssssssss',
    ],
  },
  hydra: {
    colors: { ...EYES, g: 0x005c24, G: 0x00a844, r: 0xe83820, s: 0x8c8ca8 },
    half: [
      'GG....GG', 'GWG..GWk', 'GGG..GGG', '.Gr...Gr', '.GG...GG', '..GG..GG', '...GG.GG', '....GGGG',
      '...ssGGG', '..sGGGGG', '.sGGGsGG', '.sGGGGGs', '.sGGsGGG', '..sGGGGG', '...sssss', '........',
    ],
  },
};

/** Draws an enemy on a 16x16 canvas. */
export function drawEnemy(ctx: CanvasRenderingContext2D, art: EnemyArt): void {
  if (art === 'tank' || art === 'virus' || art === 'bug') {
    drawBoss(ctx, art);
    return;
  }
  const sprite = ART[art]!;
  sprite.half.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      ctx.fillStyle = cssColor(sprite.colors[ch] ?? INK);
      ctx.fillRect(x, y, 1, 1);
      ctx.fillRect(15 - x, y, 1, 1);
    });
  });
}
