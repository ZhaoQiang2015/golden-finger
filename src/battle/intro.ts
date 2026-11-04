import type { Chip } from '../audio/chip';

const WIDTH = 160;

interface Scene {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
}

const INK = '#0c0c14';

function console_(s: Scene, slotGlow: boolean): { slotX: number; slotY: number } {
  const { ctx, w, h } = s;
  const x = Math.round(w / 2 - 44);
  const y = Math.round(h * 0.56);
  ctx.fillStyle = '#585878';
  ctx.fillRect(x, y, 88, 44);
  ctx.fillStyle = '#8c8ca8';
  ctx.fillRect(x, y, 88, 4);
  ctx.fillStyle = '#30304c';
  ctx.fillRect(x + 6, y + 30, 76, 8);
  // The slot on top.
  const slotX = Math.round(w / 2 - 20);
  ctx.fillStyle = slotGlow ? '#fcc838' : '#18182c';
  ctx.fillRect(slotX, y - 2, 40, 4);
  // A power light and two buttons.
  ctx.fillStyle = slotGlow ? '#58d854' : '#a81000';
  ctx.fillRect(x + 8, y + 12, 4, 4);
  ctx.fillStyle = '#18182c';
  ctx.fillRect(x + 62, y + 12, 8, 6);
  ctx.fillRect(x + 72, y + 12, 8, 6);
  return { slotX, slotY: y - 2 };
}

function cartridge(s: Scene, cy: number): void {
  const { ctx, w } = s;
  const x = Math.round(w / 2 - 18);
  ctx.fillStyle = '#8c8ca8';
  ctx.fillRect(x, cy, 36, 40);
  ctx.fillStyle = '#5c5c78';
  ctx.fillRect(x, cy + 32, 36, 8);
  ctx.fillStyle = '#fcc838';
  ctx.fillRect(x + 5, cy + 5, 26, 22);
  ctx.fillStyle = '#a81000';
  ctx.fillRect(x + 9, cy + 10, 18, 4);
  ctx.fillRect(x + 9, cy + 18, 12, 4);
}

function puffs(s: Scene, cy: number, t: number): void {
  const { ctx, w } = s;
  // Dust blown out of the cartridge's open end.
  for (let i = 0; i < 18; i++) {
    const seed = i * 37;
    const spread = ((seed % 31) - 15) * (0.4 + t * 2.2);
    const rise = t * (20 + (seed % 26));
    ctx.fillStyle = i % 3 === 0 ? '#fcf0a8' : '#bcbcbc';
    ctx.fillRect(Math.round(w / 2 + spread), Math.round(cy + 42 + rise), 2, 2);
  }
}

function noise(s: Scene, density: number): void {
  const { ctx, w, h } = s;
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < w * h * density; i++) {
    const v = Math.floor(Math.random() * 256);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(Math.floor(Math.random() * w), Math.floor(Math.random() * h), 2, 1);
  }
}

/** Every boot goes wrong in its own way: this machine is broken, after all. */
const GLITCHES: ((s: Scene, t: number) => void)[] = [
  (s) => {
    for (let i = 0; i < 12; i++) {
      s.ctx.fillStyle = ['#e83820', '#3cbcfc', '#58d854', '#fcc838', '#d868f8'][i % 5];
      s.ctx.fillRect(0, Math.floor(Math.random() * s.h), s.w, 2 + Math.floor(Math.random() * 10));
    }
  },
  (s, t) => {
    s.ctx.fillStyle = INK;
    s.ctx.fillRect(0, 0, s.w, s.h);
    s.ctx.fillStyle = '#58d854';
    s.ctx.font = '8px monospace';
    for (let y = 0; y < s.h; y += 10) {
      if (y / s.h > t * 1.4) break;
      s.ctx.fillText(Math.random().toString(16).slice(2, 26).toUpperCase(), 2, y + 8);
    }
  },
  (s) => {
    const { ctx, w, h } = s;
    ctx.fillStyle = INK;
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 6) {
      ctx.fillStyle = y % 12 === 0 ? '#a81000' : '#18182c';
      ctx.fillRect(Math.floor(Math.random() * 30) - 15, y, w + 30, 3);
    }
    ctx.fillStyle = '#fcfcfc';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('ERROR', w / 2 + Math.floor(Math.random() * 8) - 4, h / 2);
    ctx.textAlign = 'left';
  },
];

/**
 * The opening: blow on the cartridge, push it in, and watch the old TV struggle to start. It waits
 * for one tap, which is also what browsers need before they allow any sound.
 */
export function playIntro(chip: Chip): Promise<void> {
  return new Promise((resolve) => {
    const root = document.getElementById('intro')!;
    const canvas = root.querySelector('canvas')!;
    const prompt = root.querySelector('p')!;
    root.hidden = false;
    const height = Math.round((WIDTH * window.innerHeight) / Math.max(window.innerWidth, 1));
    canvas.width = WIDTH;
    canvas.height = height;
    const scene: Scene = { ctx: canvas.getContext('2d')!, w: WIDTH, h: height };
    const glitch = GLITCHES[Math.floor(Math.random() * GLITCHES.length)];
    const hoverY = Math.round(height * 0.2);
    const slotY = Math.round(height * 0.56) - 2;
    let stage: 'wait' | 'blow' | 'insert' | 'static' | 'glitch' | 'done' = 'wait';
    let stageStart = performance.now();
    let frame = 0;

    const go = (next: typeof stage) => {
      stage = next;
      stageStart = performance.now();
      if (next === 'blow') chip.blow();
      if (next === 'insert') window.setTimeout(() => chip.insertCartridge(), 300);
      if (next === 'static') chip.tvStatic(0.55);
      if (next === 'glitch') chip.bootTune();
    };

    const finish = () => {
      if (stage === 'done') return;
      stage = 'done';
      window.cancelAnimationFrame(frame);
      root.hidden = true;
      resolve();
    };

    root.addEventListener('click', () => {
      chip.unlock();
      if (stage === 'wait') {
        prompt.textContent = '再点一下跳过';
        go('blow');
      } else {
        finish();
      }
    });

    const draw = (now: number) => {
      if (stage === 'done') return;
      const elapsed = now - stageStart;
      const { ctx, w, h } = scene;
      if (stage === 'wait' || stage === 'blow' || stage === 'insert') {
        ctx.fillStyle = INK;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#18182c';
        ctx.fillRect(0, Math.round(h * 0.56) + 44, w, h);
      }
      if (stage === 'wait') {
        const bob = Math.round(Math.sin(now / 400) * 2);
        console_(scene, false);
        cartridge(scene, hoverY + bob);
      } else if (stage === 'blow') {
        const t = elapsed / 650;
        console_(scene, false);
        // The cartridge shakes while the dust comes out.
        cartridge(scene, hoverY + Math.round(Math.sin(now / 25) * 1.5));
        puffs(scene, hoverY, t);
        if (t >= 1) go('insert');
      } else if (stage === 'insert') {
        const t = Math.min(1, elapsed / 340);
        const eased = t * t;
        const y = hoverY + (slotY - 22 - hoverY) * eased;
        cartridge(scene, Math.round(y));
        console_(scene, t >= 1);
        if (elapsed > 620) go('static');
      } else if (stage === 'static') {
        noise(scene, 0.35);
        if (elapsed > 550) go('glitch');
      } else if (stage === 'glitch') {
        const t = elapsed / 700;
        glitch(scene, t);
        if (t >= 1) {
          // The picture collapses to a line, like an old set settling down.
          finish();
          return;
        }
      }
      frame = window.requestAnimationFrame(draw);
    };
    frame = window.requestAnimationFrame(draw);
  });
}
