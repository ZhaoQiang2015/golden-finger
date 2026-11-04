import { Application, Container, Graphics, Sprite, Texture, TilingSprite, type FederatedPointerEvent } from 'pixi.js';
import type { Chip } from '../audio/chip';
import { HEIGHT, WIDTH, type Board, type Cell, type GameEvent, type Pos, type SpecialKind } from '../core/types';
import { classifySwipe, type Direction } from '../input/cheat';
import { CELL_A, CELL_B, FRAME, GEM_PALETTES, GOLD, GREEN, GREY, INK, PIPE_GREEN, RED, WHITE } from '../render/palette';
import { PixelText, textWidth } from '../render/pixelText';
import { buildTextures, type GameTextures } from '../render/textures';
import { easeIn, easeOut, easeOutBack, easeOutBounce, linear, Tweens } from '../render/tween';
import type { BattleEvent } from './battle';
import type { EnemyArt } from './enemies';
import { drawEnemy } from './enemyArt';

const VIEW_WIDTH = 216;
const MIN_HEIGHT = 390;
const CELL = 26;
const BOARD_X = 4;
const BOARD_PIXELS = CELL * WIDTH;
const STATUS_HEIGHT = 22;
const MIN_TOP = 70;
/** Comfortable height for the cards in CSS pixels. Spare height beyond this goes above the board. */
const HAND_CSS = 200;
const SWIPE_PIXELS = 6;
const SHIELD_BLUE = GEM_PALETTES[1].base;
/** Below this, a hit is not worth a number in the middle of the screen. */
const TALLY_MIN = 12;
const BIG_HIT = 45;
const HUGE_HIT = 90;
const INSANE_HIT = 180;

const BLOCKER_COLORS: Record<string, number> = { brick: 0xd87038, virus: 0x6cc000, tank: 0xa86000 };

function textureFrom(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  return texture;
}

function drawCrosshair(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = 'rgba(232, 56, 32, 0.28)';
  ctx.fillRect(0, 0, 26, 26);
  ctx.fillStyle = '#ff5038';
  const n = 26;
  for (const [x, y, w, h] of [
    [1, 1, 7, 2], [1, 1, 2, 7], [n - 8, 1, 7, 2], [n - 3, 1, 2, 7],
    [1, n - 3, 7, 2], [1, n - 8, 2, 7], [n - 8, n - 3, 7, 2], [n - 3, n - 8, 2, 7],
    [12, 9, 2, 8], [9, 12, 8, 2],
  ]) {
    ctx.fillRect(x, y, w, h);
  }
}

function drawSpecial(ctx: CanvasRenderingContext2D, kind: SpecialKind): void {
  const n = 22;
  const white = 'rgba(252, 252, 252, 0.95)';
  if (kind === 'row' || kind === 'col') {
    ctx.fillStyle = white;
    for (const offset of [5, 10, 15]) {
      if (kind === 'row') ctx.fillRect(1, offset, n - 2, 2);
      else ctx.fillRect(offset, 1, 2, n - 2);
    }
  } else if (kind === 'bomb') {
    ctx.fillStyle = '#0c0c14';
    ctx.fillRect(7, 8, 8, 8);
    ctx.fillRect(8, 7, 6, 10);
    ctx.fillStyle = white;
    ctx.fillRect(9, 9, 2, 2);
    ctx.fillStyle = '#fcc838';
    ctx.fillRect(14, 3, 3, 3);
    ctx.fillRect(12, 6, 2, 2);
  } else {
    const colors = ['#e83820', '#fcc838', '#58d854', '#3cbcfc', '#d868f8'];
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      ctx.fillStyle = colors[i % colors.length];
      ctx.fillRect(10 + Math.round(Math.cos(angle) * 8), 10 + Math.round(Math.sin(angle) * 8), 3, 3);
    }
    ctx.fillStyle = white;
    ctx.fillRect(9, 9, 4, 4);
  }
}

function cellX(x: number): number {
  return x * CELL + CELL / 2;
}

function cellY(y: number): number {
  return y * CELL + CELL / 2;
}

function key(p: Pos): string {
  return `${p.x},${p.y}`;
}

export interface HudPatch {
  enemyHp?: number;
  enemyArmor?: number;
  hp?: number;
  shield?: number;
  energy?: number;
}

export interface ViewInput {
  /** The final boss's tricks, which the page plays out. */
  onMeta(effect: 'crash' | 'flip' | 'lie'): Promise<void>;
  onHeads(): void;
  onSwipe(from: Pos, direction: Direction): void;
  onAim(pos: Pos | null): void;
  onAimRelease(pos: Pos | null): void;
  onAnyTouch(): void;
  isAiming(): boolean;
  onHud(patch: HudPatch): void;
  onHandChanged(): void;
  onEnemyAct(label: string): void;
}

interface Particle {
  sprite: Sprite;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

/** Draws the board and the enemy and replays rule events. All Chinese text lives in the page's DOM. */
export class BattleView {
  readonly tweens = new Tweens();
  private readonly textures: GameTextures;
  private readonly crosshair: Texture;
  private readonly bombRing: Texture;
  private readonly specials: Record<SpecialKind, Texture>;
  private readonly enemyTextures = new Map<EnemyArt, Texture>();
  private readonly root = new Container();
  private readonly boardRoot = new Container();
  private readonly cells = new Container();
  private readonly fx = new Container();
  private readonly enemyHolder = new Container();
  private readonly enemySprite = new Sprite();
  private readonly highlightLayer = new Graphics();
  private readonly backdrop = new Graphics();
  private readonly pipes = new Graphics();
  private readonly darkness = new Graphics();
  private readonly boardMarks = new Graphics();
  private readonly scan: TilingSprite;
  private readonly sprites = new Map<number, Container>();
  private readonly cellAt = new Map<string, number>();
  private readonly particles: Particle[] = [];
  private shakePower = 0;
  private time = 0;
  /** Below 1 during hit-stop and slow motion. Everything on the board runs by this clock. */
  private timeScale = 1;
  /** The running damage total for the current action. */
  private tally = 0;
  private tallySteps = 0;
  private tallyText: Container | null = null;
  private pixelScale = 1;
  private contentX = 0;
  private topHeight = MIN_TOP;
  private gesture: { x: number; y: number; from: Pos | null; moved: boolean } | null = null;

  constructor(
    private readonly app: Application,
    private readonly chip: Chip,
    private readonly input: ViewInput,
  ) {
    this.textures = buildTextures();
    this.crosshair = textureFrom(26, 26, drawCrosshair);
    // A small tag in the corner, so that the gem's colour stays visible: the player must match it.
    this.bombRing = textureFrom(11, 11, (ctx) => {
      ctx.fillStyle = '#e83820';
      ctx.fillRect(7, 0, 2, 2);
      ctx.fillStyle = '#0c0c14';
      ctx.fillRect(1, 1, 9, 10);
      ctx.fillStyle = '#fcfcfc';
      ctx.fillRect(0, 2, 1, 8);
      ctx.fillRect(10, 2, 1, 8);
      ctx.fillRect(2, 0, 7, 1);
    });
    this.specials = {
      row: textureFrom(22, 22, (ctx) => drawSpecial(ctx, 'row')),
      col: textureFrom(22, 22, (ctx) => drawSpecial(ctx, 'col')),
      bomb: textureFrom(22, 22, (ctx) => drawSpecial(ctx, 'bomb')),
      rainbow: textureFrom(22, 22, (ctx) => drawSpecial(ctx, 'rainbow')),
    };
    this.scan = new TilingSprite({ texture: this.textures.scanlines, width: VIEW_WIDTH, height: MIN_HEIGHT });
    this.buildScene();
    this.layout();
    window.addEventListener('resize', () => this.layout());
    app.ticker.add((ticker) => this.tick(ticker.deltaMS));
  }

  private buildScene(): void {
    const { stage } = this.app;
    stage.eventMode = 'static';
    stage.hitArea = { contains: () => true };
    stage.addChild(this.backdrop, this.root, this.scan);
    this.scan.eventMode = 'none';

    this.enemySprite.anchor.set(0.5);
    this.enemyHolder.addChild(this.enemySprite);
    this.root.addChild(this.enemyHolder, this.boardRoot);

    const frame = new Graphics()
      .rect(-2, -2, BOARD_PIXELS + 4, BOARD_PIXELS + 4)
      .fill(FRAME);
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        frame.rect(x * CELL, y * CELL, CELL, CELL).fill((x + y) % 2 ? CELL_A : CELL_B);
      }
    }
    const mask = new Graphics().rect(0, 0, BOARD_PIXELS, BOARD_PIXELS).fill(WHITE);
    this.cells.mask = mask;
    // Green bars on both edges show that the board wraps around.
    this.pipes
      .rect(-3, -2, 3, BOARD_PIXELS + 4)
      .fill(PIPE_GREEN)
      .rect(BOARD_PIXELS, -2, 3, BOARD_PIXELS + 4)
      .fill(PIPE_GREEN);
    this.pipes.visible = false;
    this.boardRoot.addChild(frame, this.pipes, mask, this.boardMarks, this.cells, this.darkness, this.highlightLayer, this.fx);

    stage.on('pointerdown', (e) => this.pointerDown(e));
    stage.on('pointermove', (e) => this.pointerMove(e));
    stage.on('pointerup', (e) => this.pointerUp(e));
    stage.on('pointerupoutside', (e) => this.pointerUp(e));
  }

  /** Keeps pixels square at a whole-number scale and places the page's panels around the board. */
  private layout(): void {
    const dpr = window.devicePixelRatio || 1;
    const physicalW = window.innerWidth * dpr;
    const physicalH = window.innerHeight * dpr;
    this.pixelScale = Math.max(1, Math.floor(Math.min(physicalW / VIEW_WIDTH, physicalH / MIN_HEIGHT)));
    const scale = this.pixelScale;
    const viewW = Math.ceil(physicalW / scale);
    const viewH = Math.ceil(physicalH / scale);
    this.app.renderer.resize(viewW * scale, viewH * scale);
    const canvas = this.app.canvas;
    canvas.style.width = `${(viewW * scale) / dpr}px`;
    canvas.style.height = `${(viewH * scale) / dpr}px`;
    this.app.stage.scale.set(scale);

    const unit = scale / dpr; // CSS pixels per game pixel.
    const spare = viewH - BOARD_PIXELS - STATUS_HEIGHT;
    const wantedHand = Math.ceil(HAND_CSS / unit);
    const top = Math.max(MIN_TOP, spare - wantedHand);
    this.topHeight = top;
    this.contentX = Math.floor((viewW - VIEW_WIDTH) / 2);
    this.root.position.set(this.contentX, 0);
    this.boardRoot.position.set(this.flippedBoard ? BOARD_X + BOARD_PIXELS : BOARD_X, top);

    const size = Math.min(top - 8, 64);
    const art = Math.max(2, Math.floor(size / 16));
    this.enemySprite.scale.set(art);
    this.enemyHolder.position.set(4 + (16 * art) / 2 + 2, top / 2);

    this.backdrop.clear().rect(0, 0, viewW, viewH).fill(INK);
    this.scan.width = viewW;
    this.scan.height = viewH;

    const left = (this.contentX + BOARD_X) * unit;
    const width = BOARD_PIXELS * unit;
    const panelLeft = (4 + 16 * art + 8 + this.contentX) * unit;
    this.place('enemyPanel', panelLeft, 2, left + width - panelLeft, top * unit - 6);
    const statusTop = (top + BOARD_PIXELS + 4) * unit;
    this.place('status', left, statusTop, width, (STATUS_HEIGHT - 4) * unit);
    const handTop = (top + BOARD_PIXELS + STATUS_HEIGHT) * unit + 2;
    this.place('handZone', left, handTop, width, window.innerHeight - handTop);
  }

  private place(id: string, left: number, top: number, width: number, height: number): void {
    const el = document.getElementById(id)!;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
  }

  // ---- Input ----

  private boardPos(e: FederatedPointerEvent): Pos | null {
    const raw = Math.floor((e.global.x / this.pixelScale - this.contentX - BOARD_X) / CELL);
    const x = this.flippedBoard ? WIDTH - 1 - raw : raw;
    const y = Math.floor((e.global.y / this.pixelScale - this.topHeight) / CELL);
    return x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT ? { x, y } : null;
  }

  private pointerDown(e: FederatedPointerEvent): void {
    this.input.onAnyTouch();
    const from = this.boardPos(e);
    this.gesture = { x: e.global.x / this.pixelScale, y: e.global.y / this.pixelScale, from, moved: false };
    if (this.input.isAiming()) this.input.onAim(from);
  }

  private pointerMove(e: FederatedPointerEvent): void {
    const gesture = this.gesture;
    if (!gesture) return;
    if (this.input.isAiming()) {
      this.input.onAim(this.boardPos(e));
      return;
    }
    if (!gesture.from || gesture.moved) return;
    const dx = (e.global.x / this.pixelScale - gesture.x) * (this.flippedBoard ? -1 : 1);
    const direction = classifySwipe(dx, e.global.y / this.pixelScale - gesture.y, SWIPE_PIXELS);
    if (!direction) return;
    gesture.moved = true;
    this.input.onSwipe(gesture.from, direction);
  }

  private pointerUp(e: FederatedPointerEvent): void {
    if (!this.gesture) return;
    this.gesture = null;
    if (this.input.isAiming()) this.input.onAimRelease(this.boardPos(e));
  }

  /** For the automated tests: true once no slow motion or hit-stop is left running. */
  isRunningNormally(): boolean {
    return this.timeScale === 1;
  }

  /** Where a cell's centre is in page coordinates, for the automated tests. */
  cellCss(p: Pos): { x: number; y: number } {
    const unit = this.pixelScale / (window.devicePixelRatio || 1);
    return {
      x: (this.contentX + BOARD_X + cellX(this.flippedBoard ? WIDTH - 1 - p.x : p.x)) * unit,
      y: (this.topHeight + cellY(p.y)) * unit,
    };
  }

  highlight(cells: Pos[]): void {
    const g = this.highlightLayer.clear();
    for (const c of cells) {
      // A light wash and a bright edge, so the gem's colour stays readable underneath.
      g.rect(c.x * CELL, c.y * CELL, CELL, CELL).fill({ color: WHITE, alpha: 0.12 });
      g.rect(c.x * CELL + 1, c.y * CELL + 1, CELL - 2, CELL - 2).stroke({ width: 2, color: GOLD });
    }
  }

  // ---- State ----

  /** Paints fixed board positions under the gems: a laser's row, a weak spot. */
  setBoardMarks(laserY: number | null, laserColor: number | null, weak: Pos | null): void {
    const g = this.boardMarks.clear();
    if (laserY !== null && laserColor !== null) {
      g.rect(0, laserY * CELL, BOARD_PIXELS, CELL).fill({ color: GEM_PALETTES[laserColor].base, alpha: 0.4 });
      g.rect(0, laserY * CELL, BOARD_PIXELS, 2).fill(RED);
      g.rect(0, laserY * CELL + CELL - 2, BOARD_PIXELS, 2).fill(RED);
    }
    if (weak) {
      g.rect(weak.x * CELL, weak.y * CELL, CELL, CELL).fill({ color: GOLD, alpha: 0.5 });
      g.rect(weak.x * CELL, weak.y * CELL, CELL, CELL).stroke({ width: 2, color: GOLD });
    }
  }

  private flippedBoard = false;

  /** Mirrors the board on screen. Touches are mirrored too, so a swipe goes where the eye expects. */
  setFlipped(flipped: boolean): void {
    this.flippedBoard = flipped;
    this.boardRoot.scale.x = flipped ? -1 : 1;
    this.boardRoot.x = flipped ? BOARD_X + BOARD_PIXELS : BOARD_X;
  }

  /** Replaces a gem's sprite after its disguise falls. */
  reveal(cells: Pos[], board: Board): void {
    for (const pos of cells) {
      const cell = board[pos.y][pos.x];
      const id = this.cellAt.get(key(pos));
      const old = id === undefined ? null : this.sprites.get(id);
      if (!cell || !old) continue;
      this.sprites.delete(id!);
      old.destroy({ children: true });
      const sprite = this.createCell(cell, pos.x, pos.y);
      sprite.scale.set(1.5);
      void this.tweens.to(sprite.scale, { x: 1, y: 1 }, 180, easeOutBack);
      this.burst(sprite.x, sprite.y, WHITE, 8);
    }
    this.chip.crack();
  }

  /** Screen-tearing colour bars, for the final boss's tricks. */
  async glitch(ms: number): Promise<void> {
    const bars = new Graphics();
    this.root.addChild(bars);
    this.shakePower = Math.max(this.shakePower, 8);
    await this.tweens.run(ms, (t) => {
      bars.clear();
      for (let i = 0; i < 14; i++) {
        bars.rect(0, Math.floor(Math.random() * 500), VIEW_WIDTH, 1 + Math.floor(Math.random() * 10)).fill({ color: GEM_PALETTES[i % GEM_PALETTES.length].base, alpha: 0.75 * (1 - t) });
      }
    });
    bars.destroy();
  }

  /** Covers every cell except these. Null turns the lights back on. */
  setLit(cells: Pos[] | null): void {
    const g = this.darkness.clear();
    if (!cells) return;
    const open = new Set(cells.map(key));
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        if (!open.has(key({ x, y }))) g.rect(x * CELL, y * CELL, CELL, CELL).fill({ color: INK, alpha: 0.94 });
      }
    }
  }

  setWrap(wrap: boolean): void {
    this.pipes.visible = wrap;
  }

  setEnemy(art: EnemyArt): void {
    let texture = this.enemyTextures.get(art);
    if (!texture) {
      texture = textureFrom(16, 16, (ctx) => drawEnemy(ctx, art));
      this.enemyTextures.set(art, texture);
    }
    this.enemySprite.texture = texture;
    this.enemySprite.tint = WHITE;
    this.enemyHolder.alpha = 0;
    this.enemyHolder.scale.set(1);
  }

  /** The enemy tears its way through the screen. Called once its wanted poster has gone. */
  enemyEntrance(boss: boolean): void {
    const holder = this.enemyHolder;
    holder.alpha = 1;
    holder.scale.set(0.2);
    this.shakePower = Math.max(this.shakePower, boss ? 10 : 5);
    const bars = new Graphics();
    this.root.addChild(bars);
    const color = (i: number) => GEM_PALETTES[i % GEM_PALETTES.length].base;
    void this.tweens
      .run(boss ? 460 : 260, (t) => {
        bars.clear();
        for (let i = 0; i < 7; i++) {
          bars.rect(0, Math.floor(Math.random() * this.topHeight), VIEW_WIDTH, 1 + Math.floor(Math.random() * 6)).fill({ color: color(i), alpha: 0.7 * (1 - t) });
        }
      })
      .then(() => bars.destroy());
    void this.tweens.to(holder.scale, { x: 1, y: 1 }, boss ? 420 : 280, easeOutBack);
  }

  showBoard(board: Board): void {
    this.cells.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.sprites.clear();
    this.cellAt.clear();
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const cell = board[y][x];
        if (cell) this.createCell(cell, x, y);
      }
    }
  }

  private cellTexture(cell: Cell): Texture {
    switch (cell.kind) {
      case 'brick':
        return this.textures.bricks[Math.min(cell.hp, 2) || 1];
      case 'virus':
        return this.textures.virus;
      case 'tank':
        return this.textures.tank;
      case 'bomb':
        return this.textures.bombs[cell.color];
      default:
        return this.textures.gems[cell.fake ?? cell.color];
    }
  }

  private createCell(cell: Cell, x: number, y: number): Container {
    const container = new Container();
    const body = new Sprite(this.cellTexture(cell));
    body.anchor.set(0.5);
    body.label = 'body';
    container.addChild(body);
    if (cell.kind === 'tank' || (cell.kind === 'brick' && cell.hp > 1)) {
      const hp = new PixelText(String(cell.hp), WHITE);
      hp.position.set(4, 3);
      hp.label = 'hp';
      container.addChild(hp);
    }
    if (cell.special) {
      const overlay = new Sprite(this.specials[cell.special]);
      overlay.anchor.set(0.5);
      overlay.label = 'special';
      container.addChild(overlay);
    }
    if (cell.kind === 'gem' && cell.fuse > 0) {
      const ring = new Sprite(this.bombRing);
      ring.position.set(1, -12);
      container.addChild(ring);
      const count = new PixelText(String(cell.fuse), WHITE);
      count.position.set(4, -10);
      count.label = 'fuse';
      container.addChild(count);
    }
    if (cell.mark) this.addMark(container);
    container.position.set(cellX(x), cellY(y));
    this.cells.addChild(container);
    this.sprites.set(cell.id, container);
    this.cellAt.set(key({ x, y }), cell.id);
    return container;
  }

  private addMark(container: Container): void {
    if (container.getChildByLabel('mark')) return;
    const mark = new Sprite(this.crosshair);
    mark.anchor.set(0.5);
    mark.label = 'mark';
    container.addChild(mark);
  }

  // ---- Event playback ----

  async play(events: BattleEvent[]): Promise<void> {
    for (const event of events) await this.playEvent(event);
    await this.finishTally();
  }

  /** Adds a hit to the number climbing above the board. */
  private addToTally(amount: number): void {
    if (amount <= 0) return;
    this.tally += amount;
    this.tallySteps++;
    this.chip.tally(this.tallySteps);
    if (this.tally < TALLY_MIN) return;
    this.tallyText?.destroy({ children: true });
    const label = String(this.tally);
    const scale = Math.min(5, 2 + Math.floor(this.tally / 40));
    const holder = new Container();
    const width = textWidth(label) + 4;
    // A dark plate keeps the number readable over any gems behind it.
    holder.addChild(new Graphics().rect(-2, -2, width, 11).fill({ color: INK, alpha: 0.85 }));
    holder.addChild(new PixelText(label, this.tally >= HUGE_HIT ? RED : this.tally >= BIG_HIT ? GOLD : WHITE));
    holder.scale.set(scale);
    holder.position.set(BOARD_PIXELS / 2 - (textWidth(label) * scale) / 2, 8);
    this.fx.addChild(holder);
    this.tallyText = holder;
    this.shakePower = Math.max(this.shakePower, Math.min(8, scale * 1.5));
  }

  /** Lets the last hits land, then gives a big total its moment. */
  private async finishTally(): Promise<void> {
    if (this.tally === 0) return;
    await this.tweens.wait(170); // Flying resources take this long to arrive.
    const total = this.tally;
    const text = this.tallyText;
    this.tally = 0;
    this.tallySteps = 0;
    this.tallyText = null;
    if (total >= BIG_HIT) {
      const word = total >= INSANE_HIT ? 'INSANE!' : total >= HUGE_HIT ? 'HUGE!' : 'GREAT!';
      this.chip.bigHit();
      const flash = new Graphics().rect(0, 0, BOARD_PIXELS, BOARD_PIXELS).fill({ color: WHITE, alpha: 0.45 });
      this.fx.addChild(flash);
      this.shakePower = 12;
      // Hit-stop: the whole board holds its breath for an instant.
      this.timeScale = 0.08;
      await this.tweens.wait(total >= HUGE_HIT ? 24 : 14);
      this.timeScale = 1;
      this.popBanner(word, total >= HUGE_HIT ? RED : GOLD);
      void this.tweens.to(flash, { alpha: 0 }, 160, easeIn).then(() => flash.destroy());
    }
    if (text) void this.tweens.to(text, { alpha: 0 }, 320, easeIn).then(() => text.destroy({ children: true }));
  }

  async playDenied(a: Pos, b: Pos): Promise<void> {
    const sprite = this.spriteAt(a);
    this.chip.denied();
    if (!sprite) return;
    const home = { x: sprite.x, y: sprite.y };
    await this.tweens.to(sprite.position, { x: home.x + Math.sign(b.x - a.x) * 6, y: home.y + Math.sign(b.y - a.y) * 6 }, 60);
    await this.tweens.to(sprite.position, home, 90);
  }

  private spriteAt(pos: Pos): Container | null {
    const id = this.cellAt.get(key(pos));
    return id === undefined ? null : (this.sprites.get(id) ?? null);
  }

  /** Where a resource flies to: the enemy's sprite, or the bar it fills. */
  private boardPoint(p: Pos): { x: number; y: number } {
    return { x: BOARD_X + cellX(p.x), y: this.topHeight + cellY(p.y) };
  }

  private statusPoint(fraction: number): { x: number; y: number } {
    return { x: BOARD_X + BOARD_PIXELS * fraction, y: this.topHeight + BOARD_PIXELS + 12 };
  }

  private fly(from: Pos | undefined, to: { x: number; y: number }, color: number, onLand: () => void): void {
    if (!from) {
      onLand();
      return;
    }
    const start = this.boardPoint(from);
    const dot = new Sprite(this.textures.pixel);
    dot.width = 4;
    dot.height = 4;
    dot.tint = color;
    dot.position.set(start.x, start.y);
    this.root.addChild(dot);
    void this.tweens.to(dot.position, to, 150, easeIn).then(() => {
      dot.destroy();
      onLand();
    });
  }

  private async playEvent(event: BattleEvent): Promise<void> {
    switch (event.type) {
      case 'swap':
        await this.playSwap(event.a, event.b, event.wrapped);
        break;
      case 'match':
        await this.playMatch(event);
        break;
      case 'destroy':
        await this.playDestroy(event);
        break;
      case 'explode':
        await this.playExplosion(event.cells);
        break;
      case 'ball':
        await this.playBall(event.path, event.hits);
        break;
      case 'beam':
        await this.playBeam(event.from, event.rays);
        break;
      case 'lineBlast':
        await this.playLine(event.cells);
        break;
      case 'spawnBomb': {
        const sprite = this.createCell(event.cell, event.pos.x, event.pos.y);
        sprite.scale.set(0.2);
        this.chip.coin();
        await this.tweens.to(sprite.scale, { x: 1, y: 1 }, 150, easeOutBack);
        break;
      }
      case 'chomp':
        await this.playChomp(event.y, event.fromLeft);
        break;
      case 'fall':
        await this.playFall(event);
        break;
      case 'shift':
        await this.playShift(event.moves);
        break;
      case 'transform':
        await this.playTransform(event.previousId, event.cell, event.pos);
        break;
      case 'damage': {
        const container = this.sprites.get(event.id);
        const body = container?.getChildByLabel('body') as Sprite | null;
        if (!container || !body) break;
        this.chip.crack();
        this.burst(container.x, container.y, GREY, 3);
        (container.getChildByLabel('hp') as PixelText | null)?.setText(String(event.hp));
        body.tint = RED;
        void this.tweens.wait(90).then(() => {
          if (!body.destroyed) body.tint = WHITE;
        });
        break;
      }
      case 'fuse':
        this.chip.fuse();
        for (const bomb of event.bombs) {
          const container = this.sprites.get(bomb.id);
          const text = container?.getChildByLabel('fuse') as PixelText | null;
          text?.setText(String(Math.max(bomb.fuse, 0)));
          text?.setColor(bomb.fuse <= 1 ? RED : WHITE);
        }
        await this.tweens.wait(160);
        break;
      case 'mark':
        for (const id of event.ids) {
          const container = this.sprites.get(id);
          if (!container) continue;
          if (event.on) this.addMark(container);
          else container.getChildByLabel('mark')?.destroy();
        }
        if (event.on) {
          this.chip.alarm();
          await this.tweens.wait(180);
        }
        break;
      case 'shuffle':
        this.popBanner('SHUFFLE', WHITE);
        await this.tweens.wait(300);
        this.showBoard(event.board);
        break;
      case 'enemyHit': {
        const { hp, amount, armor } = event;
        this.fly(event.at, { x: this.enemyHolder.x, y: this.enemyHolder.y }, RED, () => {
          this.input.onHud({ enemyHp: hp, enemyArmor: armor });
          if (amount > 0) {
            this.chip.hit(amount);
            this.hurtEnemy();
            this.popAt(`-${amount}`, GOLD, this.enemyHolder.x + 18, this.enemyHolder.y - 10);
            this.addToTally(amount);
          } else {
            this.chip.blocked();
            this.popAt('ARMOR', SHIELD_BLUE, this.enemyHolder.x + 18, this.enemyHolder.y - 10);
          }
        });
        break;
      }
      case 'shieldGain': {
        const { shield, amount } = event;
        const to = this.statusPoint(0.76);
        this.fly(event.at, to, SHIELD_BLUE, () => {
          this.input.onHud({ shield });
          this.chip.shield();
          this.popAt(`+${amount}`, SHIELD_BLUE, to.x - 6, to.y - 14);
        });
        break;
      }
      case 'heal': {
        const { hp, amount } = event;
        const to = this.statusPoint(0.3);
        this.fly(event.at, to, GREEN, () => {
          this.input.onHud({ hp });
          this.chip.heal();
          this.popAt(`+${amount}`, GREEN, to.x, to.y - 14);
        });
        break;
      }
      case 'energy': {
        const { energy, delta } = event;
        if (delta > 0) {
          const to = this.statusPoint(0.92);
          this.fly(event.at, to, GOLD, () => {
            this.input.onHud({ energy });
            this.chip.coin();
          });
        } else {
          this.input.onHud({ energy });
        }
        break;
      }
      case 'playerHit':
        await this.playPlayerHit(event);
        break;
      case 'enemyArmor':
        this.input.onHud({ enemyArmor: event.armor });
        this.chip.shield();
        this.popAt(`+${event.amount}`, SHIELD_BLUE, this.enemyHolder.x + 18, this.enemyHolder.y - 10);
        await this.tweens.wait(200);
        break;
      case 'enemyHeal':
        this.input.onHud({ enemyHp: event.hp });
        this.chip.heal();
        this.popAt(`+${event.amount}`, GREEN, this.enemyHolder.x + 18, this.enemyHolder.y - 10);
        await this.tweens.wait(220);
        break;
      case 'hand':
        this.input.onHandChanged();
        break;
      case 'heads':
        this.input.onHeads();
        break;
      case 'meta':
        await this.input.onMeta(event.effect);
        break;
      case 'cardPlayed':
        this.chip.card();
        break;
      case 'enemyAct':
        this.input.onEnemyAct(event.label);
        await this.lungeEnemy();
        break;
      case 'turnStart':
        this.input.onEnemyAct('');
        break;
      case 'won':
        await this.playKillingBlow();
        break;
      default:
        break;
    }
  }

  private async playPlayerHit(event: Extract<BattleEvent, { type: 'playerHit' }>): Promise<void> {
    this.input.onHud({ hp: event.hp, shield: event.shield });
    const hpAt = this.statusPoint(0.3);
    if (event.amount > 0) {
      this.chip.hurt();
      this.shakePower = Math.max(this.shakePower, 5 + Math.min(event.amount / 4, 8));
      this.popAt(`-${event.amount}`, RED, hpAt.x, hpAt.y - 16);
      this.flashScreen();
    } else {
      this.chip.blocked();
      this.popAt('BLOCK', SHIELD_BLUE, hpAt.x, hpAt.y - 16);
    }
    if (event.at) {
      const p = this.boardPoint(event.at);
      this.burst(p.x - BOARD_X, p.y - this.topHeight, RED, 5);
    }
    await this.tweens.wait(event.at ? 90 : 280);
  }

  private flashScreen(): void {
    const g = new Graphics().rect(0, 0, BOARD_PIXELS, BOARD_PIXELS).fill({ color: RED, alpha: 0.35 });
    this.fx.addChild(g);
    void this.tweens.to(g, { alpha: 0 }, 220, easeIn).then(() => g.destroy());
  }

  private async playMatch(event: Extract<GameEvent, { type: 'match' }>): Promise<void> {
    this.chip.match(event.chain);
    const flashes: Promise<void>[] = [];
    for (const group of event.groups) {
      for (const c of group.cells) {
        const sprite = this.spriteAt(c);
        if (sprite) flashes.push(this.tweens.to(sprite.scale, { x: 1.25, y: 1.25 }, 80, easeOut));
      }
    }
    if (event.chain >= 2) this.popBanner(`${event.chain} CHAIN!`, event.chain >= 4 ? RED : GOLD);
    this.shakePower = Math.max(this.shakePower, Math.min(1 + event.chain, 7));
    await Promise.all(flashes);
  }

  private async playDestroy(event: Extract<GameEvent, { type: 'destroy' }>): Promise<void> {
    for (const cell of event.cells) {
      const sprite = this.sprites.get(cell.id);
      if (sprite) {
        this.sprites.delete(cell.id);
        const color = cell.color >= 0 ? GEM_PALETTES[cell.color].base : BLOCKER_COLORS[cell.kind] ?? GREY;
        this.burst(sprite.x, sprite.y, color, event.cause === 'match' ? 6 : 4);
        sprite.destroy({ children: true });
      }
      if (this.cellAt.get(key(cell.pos)) === cell.id) this.cellAt.delete(key(cell.pos));
    }
    if (event.cells.some((c) => c.color < 0)) this.chip.crack();
    await this.tweens.wait(event.cause === 'match' ? 40 : 15);
  }

  private async playSwap(a: Pos, b: Pos, wrapped: boolean): Promise<void> {
    const spriteA = this.spriteAt(a);
    const spriteB = this.spriteAt(b);
    const idA = this.cellAt.get(key(a));
    const idB = this.cellAt.get(key(b));
    if (idA === undefined || idB === undefined || !spriteA || !spriteB) return;
    this.cellAt.set(key(a), idB);
    this.cellAt.set(key(b), idA);
    this.chip.swap();
    if (wrapped) {
      spriteA.position.set(cellX(b.x), cellY(b.y));
      spriteB.position.set(cellX(a.x), cellY(a.y));
      await this.tweens.wait(90);
      return;
    }
    await Promise.all([
      this.tweens.to(spriteA.position, { x: cellX(b.x), y: cellY(b.y) }, 110),
      this.tweens.to(spriteB.position, { x: cellX(a.x), y: cellY(a.y) }, 110),
    ]);
  }

  private async playExplosion(cells: Pos[]): Promise<void> {
    this.chip.explosion();
    this.shakePower = Math.max(this.shakePower, 8);
    const g = new Graphics();
    cells.forEach((c, i) => g.rect(c.x * CELL, c.y * CELL, CELL, CELL).fill(i === 0 ? WHITE : GOLD));
    this.fx.addChild(g);
    await this.tweens.to(g, { alpha: 0 }, 190, easeIn);
    g.destroy();
  }

  private async playLine(cells: Pos[]): Promise<void> {
    this.chip.beam();
    this.shakePower = Math.max(this.shakePower, 5);
    const g = new Graphics();
    for (const c of cells) g.rect(c.x * CELL, c.y * CELL, CELL, CELL).fill({ color: WHITE, alpha: 0.8 });
    this.fx.addChild(g);
    await this.tweens.to(g, { alpha: 0 }, 170, easeIn);
    g.destroy();
  }

  private async playBall(path: Pos[], hits: Pos[]): Promise<void> {
    const ball = new Sprite(this.textures.ball);
    ball.anchor.set(0.5);
    ball.position.set(cellX(path[0].x), cellY(path[0].y));
    this.fx.addChild(ball);
    let count = 0;
    for (let i = 1; i < path.length; i++) {
      const p = path[i];
      if (Math.abs(path[i - 1].x - p.x) > 1) ball.position.set(cellX(p.x), cellY(p.y));
      else await this.tweens.to(ball.position, { x: cellX(p.x), y: cellY(p.y) }, 34, linear);
      if (hits.some((h) => h.x === p.x && h.y === p.y)) {
        this.chip.bounce(count++);
        const hit = this.spriteAt(p);
        if (hit) hit.alpha = 0.25;
        this.burst(ball.x, ball.y, WHITE, 3);
      }
    }
    ball.destroy();
  }

  private async playBeam(from: Pos, rays: Pos[][]): Promise<void> {
    this.chip.beam();
    this.shakePower = Math.max(this.shakePower, 3);
    const g = new Graphics();
    for (const ray of rays) {
      let lastX = cellX(from.x);
      let lastY = cellY(from.y);
      for (const p of ray) {
        const x = cellX(p.x);
        const y = cellY(p.y);
        if (Math.abs(x - lastX) <= CELL) g.moveTo(lastX, lastY).lineTo(x, y).stroke({ width: 3, color: GOLD });
        lastX = x;
        lastY = y;
      }
    }
    this.fx.addChild(g);
    await this.tweens.to(g, { alpha: 0 }, 170, easeIn);
    g.destroy();
  }

  private async playChomp(y: number, fromLeft: boolean): Promise<void> {
    this.chip.chomp();
    const monster = new Sprite(this.textures.chomper[0]);
    monster.anchor.set(0.5);
    monster.scale.x = fromLeft ? 1 : -1;
    const startX = fromLeft ? -CELL : BOARD_PIXELS + CELL;
    const endX = fromLeft ? BOARD_PIXELS + CELL : -CELL;
    monster.position.set(startX, cellY(y));
    this.fx.addChild(monster);
    await this.tweens.run(320, (t) => {
      monster.x = startX + (endX - startX) * t;
      monster.texture = this.textures.chomper[Math.floor(t * 12) % 2];
      const column = Math.floor(monster.x / CELL);
      if (column >= 0 && column < WIDTH) {
        const sprite = this.spriteAt({ x: column, y });
        if (sprite) sprite.alpha = 0;
      }
    });
    monster.destroy();
  }

  private remap(moves: { id: number; from: Pos; to: Pos }[]): void {
    for (const move of moves) {
      if (this.cellAt.get(key(move.from)) === move.id) this.cellAt.delete(key(move.from));
    }
    for (const move of moves) this.cellAt.set(key(move.to), move.id);
  }

  private async playFall(event: Extract<GameEvent, { type: 'fall' }>): Promise<void> {
    const anims: Promise<void>[] = [];
    this.chip.fall();
    this.remap(event.moves);
    for (const move of event.moves) {
      const sprite = this.sprites.get(move.id);
      if (sprite) anims.push(this.tweens.to(sprite.position, { y: cellY(move.to.y) }, 90 + (move.to.y - move.from.y) * 30, easeOutBounce));
    }
    for (const spawn of event.spawns) {
      const sprite = this.createCell(spawn.cell, spawn.to.x, spawn.to.y);
      sprite.y = cellY(spawn.fromY);
      anims.push(this.tweens.to(sprite.position, { y: cellY(spawn.to.y) }, 90 + (spawn.to.y - spawn.fromY) * 30, easeOutBounce));
    }
    await Promise.all(anims);
  }

  private async playShift(moves: { id: number; from: Pos; to: Pos }[]): Promise<void> {
    this.remap(moves);
    this.chip.alarm();
    await Promise.all(
      moves.map((move) => {
        const sprite = this.sprites.get(move.id);
        return sprite ? this.tweens.to(sprite.position, { x: cellX(move.to.x), y: cellY(move.to.y) }, 130) : Promise.resolve();
      }),
    );
  }

  private async playTransform(previousId: number, cell: Cell, pos: Pos): Promise<void> {
    const previous = this.sprites.get(previousId);
    if (previous) {
      this.sprites.delete(previousId);
      previous.destroy({ children: true });
    }
    const sprite = this.createCell(cell, pos.x, pos.y);
    sprite.scale.set(0.3);
    void this.tweens.to(sprite.scale, { x: 1, y: 1 }, 150, easeOutBack);
    if (cell.kind === 'virus') this.chip.infect();
    await this.tweens.wait(cell.kind === 'gem' ? 30 : 90);
  }

  // ---- Small effects ----

  private hurtEnemy(): void {
    this.enemySprite.tint = 0xfc7460;
    this.enemySprite.x = Math.random() < 0.5 ? -3 : 3;
    void this.tweens.wait(90).then(() => {
      this.enemySprite.tint = WHITE;
      this.enemySprite.x = 0;
    });
  }

  private async lungeEnemy(): Promise<void> {
    await this.tweens.to(this.enemyHolder.scale, { x: 1.3, y: 1.3 }, 110, easeOut);
    await this.tweens.to(this.enemyHolder.scale, { x: 1, y: 1 }, 150);
    await this.tweens.wait(160);
  }

  /** Slow motion as the last hit lands, with the enemy swelling and the sound rising. */
  private async playKillingBlow(): Promise<void> {
    this.chip.playMusicOff();
    this.chip.finisher();
    this.timeScale = 0.18;
    void this.tweens.to(this.enemyHolder.scale, { x: 1.5, y: 1.5 }, 90, easeOut);
    this.enemySprite.tint = 0xfc7460;
    await this.tweens.wait(100);
    this.timeScale = 1;
  }

  /** A string of blasts across the enemy, then a white flash where it stood. */
  async enemyDown(): Promise<void> {
    const cx = this.enemyHolder.x - BOARD_X;
    const cy = this.enemyHolder.y - this.topHeight;
    this.shakePower = 12;
    for (let i = 0; i < 6; i++) {
      this.chip.crack();
      this.burst(cx + (Math.random() - 0.5) * 34, cy + (Math.random() - 0.5) * 34, i % 2 ? GOLD : RED, 10);
      this.enemyHolder.alpha = i % 2 ? 0.3 : 1;
      await this.tweens.wait(60);
    }
    this.chip.explosion();
    this.enemyHolder.alpha = 0;
    this.enemySprite.tint = WHITE;
    this.burst(cx, cy, WHITE, 26);
    await this.tweens.wait(300);
  }

  async playerDown(): Promise<void> {
    this.shakePower = 12;
    await this.tweens.wait(500);
  }

  private burst(x: number, y: number, color: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const sprite = new Sprite(this.textures.pixel);
      const size = 1 + Math.floor(Math.random() * 3);
      sprite.width = size;
      sprite.height = size;
      sprite.tint = color;
      sprite.position.set(x, y);
      this.fx.addChild(sprite);
      const angle = Math.random() * Math.PI * 2;
      const speed = 30 + Math.random() * 90;
      const life = 220 + Math.random() * 200;
      this.particles.push({ sprite, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40, life, maxLife: life });
    }
  }

  private popAt(label: string, color: number, x: number, y: number): void {
    const text = new PixelText(label, color);
    text.scale.set(2);
    text.position.set(Math.max(0, x - textWidth(label)), y);
    this.root.addChild(text);
    void this.tweens.to(text, { y: y - 14, alpha: 0 }, 620, easeIn).then(() => text.destroy({ children: true }));
  }

  popBanner(label: string, color: number): void {
    const holder = new Container();
    const width = textWidth(label) + 6;
    holder.addChild(new Graphics().rect(-width / 2, -7, width, 14).fill({ color: INK, alpha: 0.8 }));
    const text = new PixelText(label, color);
    text.position.set(-textWidth(label) / 2, -3);
    holder.addChild(text);
    holder.position.set(BOARD_PIXELS / 2, BOARD_PIXELS / 2);
    holder.scale.set(0.5);
    this.fx.addChild(holder);
    void this.tweens
      .to(holder.scale, { x: 2, y: 2 }, 120, easeOutBack)
      .then(() => this.tweens.wait(260))
      .then(() => this.tweens.to(holder, { alpha: 0 }, 220, easeIn))
      .then(() => holder.destroy({ children: true }));
  }

  private tick(rawDeltaMs: number): void {
    const deltaMs = rawDeltaMs * this.timeScale;
    this.tweens.tick(deltaMs);
    this.time += deltaMs / 1000;
    const seconds = deltaMs / 1000;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= deltaMs;
      if (p.life <= 0) {
        p.sprite.destroy();
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += 300 * seconds;
      p.sprite.x += p.vx * seconds;
      p.sprite.y += p.vy * seconds;
      p.sprite.alpha = p.life / p.maxLife;
    }
    const pulse = 0.82 + 0.18 * Math.sin(this.time * 7);
    for (const container of this.sprites.values()) {
      const mark = container.getChildByLabel('mark');
      if (mark) mark.alpha = pulse;
    }
    this.enemySprite.y = Math.round(Math.sin(this.time * 2.6) * 1.5);
    if (this.shakePower > 0.2) {
      this.root.x = this.contentX + Math.round((Math.random() - 0.5) * this.shakePower);
      this.root.y = Math.round((Math.random() - 0.5) * this.shakePower);
      this.shakePower *= Math.pow(0.0015, seconds);
    } else {
      this.root.position.set(this.contentX, 0);
    }
  }
}
