import { Application, Container, Graphics, Sprite, TilingSprite, type FederatedPointerEvent } from 'pixi.js';
import type { Chip } from '../audio/chip';
import { MAX_SLOTS } from '../cartridges';
import { CHEATS } from '../core/cheats';
import type { Game, InstalledCartridge } from '../core/game';
import { HEIGHT, WIDTH, type Board, type Cell, type GameEvent, type Pos } from '../core/types';
import { classifySwipe, SwipeTracker, type Direction } from '../input/cheat';
import type { BossInfo } from '../run/stages';
import { CELL_A, CELL_B, FRAME, GEM_PALETTES, GOLD, GREEN, GREY, INK, PANEL, PIPE_DARK, PIPE_GREEN, RED, WHITE } from './palette';
import { GLYPH_ADVANCE, PixelText, textWidth } from './pixelText';
import { buildTextures, type GameTextures } from './textures';
import { easeIn, easeOut, easeOutBack, easeOutBounce, linear, Tweens } from './tween';

/** The designed area. Bigger screens show it centred, with the casing filling the rest. */
export const VIEW_WIDTH = 256;
export const VIEW_HEIGHT = 456;
const CELL_SIZE = 26;
const BOARD_X = 24;
const BOARD_Y = 96;
const BOARD_PIXELS = CELL_SIZE * WIDTH;
const PAD_Y = BOARD_Y + BOARD_PIXELS + 12;
const DPAD_X = VIEW_WIDTH / 2;
const DPAD_Y = PAD_Y + 86;
const DPAD_ARM = 42;
const DPAD_WIDE = 16;
const SWIPE_PIXELS = 8;
const SOUND_BUTTON = { x: VIEW_WIDTH - 44, y: PAD_Y + 6, width: 34, height: 15 };
const INPUT_SLOTS = 8;
const DIM = 0x484868;

const ARROW: Record<Direction, string> = { up: '^', down: 'v', left: '<', right: '>' };

const BLOCKER_COLORS: Record<string, number> = { brick: 0xd87038, virus: 0x6cc000, tank: 0xa86000 };

interface Particle {
  sprite: Sprite;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

interface HudState {
  world: string;
  lives: number;
  target: number;
  installed: InstalledCartridge[];
  cheatCharges: number;
  showCodeTip: boolean;
}

export interface RendererInput {
  onSwipeBoard(from: Pos, direction: Direction): void;
  onPadInput(direction: Direction): void;
  onToggleSound(): void;
  onAnyTouch(): void;
}

interface Gesture {
  x: number;
  y: number;
  moved: boolean;
  from: Pos | null;
  pad: SwipeTracker | null;
}

function cellX(x: number): number {
  return BOARD_X + x * CELL_SIZE + CELL_SIZE / 2;
}

function cellY(y: number): number {
  return BOARD_Y + y * CELL_SIZE + CELL_SIZE / 2;
}

function key(p: Pos): string {
  return `${p.x},${p.y}`;
}

/** Which arm of the cross a tap landed on, or null if it missed the cross. */
function dpadArm(x: number, y: number): Direction | null {
  const dx = x - DPAD_X;
  const dy = y - DPAD_Y;
  if (Math.abs(dx) <= 6 && Math.abs(dy) <= 6) return null;
  if (Math.abs(dx) <= DPAD_WIDE && Math.abs(dy) <= DPAD_ARM) return dy < 0 ? 'up' : 'down';
  if (Math.abs(dy) <= DPAD_WIDE && Math.abs(dx) <= DPAD_ARM) return dx < 0 ? 'left' : 'right';
  return null;
}

/** Every visual lives here. It reads game state and plays events, but never decides any rules. */
export class Renderer {
  readonly tweens = new Tweens();
  private readonly textures: GameTextures;
  private readonly casing = new Graphics();
  private readonly root = new Container();
  private readonly screenFx = new Container();
  private readonly boardLayer = new Container();
  private readonly fxLayer = new Container();
  private readonly sprites = new Map<number, Container>();
  /** Tracks which cell each sprite occupies during playback, since the game state is already final. */
  private readonly cellAt = new Map<string, number>();
  private readonly particles: Particle[] = [];
  private readonly pipes = new Container();
  private readonly bossHolder = new Container();
  private readonly bossSprite = new Sprite();
  private readonly scan: TilingSprite;
  private readonly vignette = new Graphics();

  private readonly worldText = new PixelText('', WHITE);
  private readonly scoreText = new PixelText('', GOLD);
  private readonly targetText = new PixelText('', GREY);
  private readonly livesText = new PixelText('', RED);
  private readonly movesText = new PixelText('', WHITE);
  private readonly factorText = new PixelText('', GOLD);
  private readonly progressBar = new Graphics();
  private readonly slotLayer = new Container();
  private readonly chargeText = new PixelText('', GOLD);
  private readonly tipText = new PixelText('', GREY);
  private readonly soundText = new PixelText('', WHITE);
  private readonly inputSlots: PixelText[] = [];
  private readonly hintGraphic = new Graphics();

  private installed: InstalledCartridge[] = [];
  private disabledIds = new Set<string>();
  private shakePower = 0;
  private target = 1;
  private gesture: Gesture | null = null;
  private pixelScale = 1;
  private hintToken = 0;
  private contentX = 0;
  private contentY = 0;
  private viewWidth = VIEW_WIDTH;
  private viewHeight = VIEW_HEIGHT;
  private bossActive = false;
  private bossTime = 0;

  constructor(
    private readonly app: Application,
    private readonly chip: Chip,
    private readonly input: RendererInput,
  ) {
    this.textures = buildTextures();
    this.scan = new TilingSprite({ texture: this.textures.scanlines, width: VIEW_WIDTH, height: VIEW_HEIGHT });
    this.buildScene();
    this.layout();
    window.addEventListener('resize', () => this.layout());
    app.ticker.add((ticker) => this.tick(ticker.deltaMS));
  }

  private buildScene(): void {
    const { stage } = this.app;
    stage.eventMode = 'static';
    stage.addChild(this.casing, this.root);

    // HUD
    this.worldText.position.set(8, 8);
    this.livesText.position.set(8, 20);
    this.factorText.position.set(8, 32);
    this.scoreText.position.set(0, 8);
    this.targetText.position.set(0, 20);
    this.movesText.position.set(0, 32);
    this.progressBar.position.set(8, 44);
    this.root.addChild(this.worldText, this.scoreText, this.targetText, this.livesText, this.movesText, this.factorText, this.progressBar);
    this.bossSprite.anchor.set(0.5);
    this.bossSprite.scale.set(2.5);
    this.bossHolder.position.set(VIEW_WIDTH / 2, 23);
    this.bossHolder.addChild(this.bossSprite);
    this.bossHolder.visible = false;
    this.root.addChild(this.bossHolder);
    this.slotLayer.position.set(8, 54);
    this.root.addChild(this.slotLayer);

    // Board frame, checker and sliding-gem mask
    const frame = new Graphics()
      .rect(BOARD_X - 3, BOARD_Y - 3, BOARD_PIXELS + 6, BOARD_PIXELS + 6)
      .fill(FRAME)
      .rect(BOARD_X - 1, BOARD_Y - 1, BOARD_PIXELS + 2, BOARD_PIXELS + 2)
      .fill(INK);
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        frame.rect(BOARD_X + x * CELL_SIZE, BOARD_Y + y * CELL_SIZE, CELL_SIZE, CELL_SIZE).fill((x + y) % 2 ? CELL_A : CELL_B);
      }
    }
    this.root.addChild(frame);
    this.buildPipes();
    this.root.addChild(this.pipes);

    const mask = new Graphics().rect(BOARD_X, BOARD_Y, BOARD_PIXELS, BOARD_PIXELS).fill(WHITE);
    this.root.addChild(mask);
    this.boardLayer.mask = mask;
    this.root.addChild(this.boardLayer, this.hintGraphic, this.fxLayer);

    this.buildPad();

    // CRT: darkened scanlines over everything, without a shader, so that old phones keep up.
    this.scan.eventMode = 'none';
    this.vignette.eventMode = 'none';
    this.root.addChild(this.screenFx);
    stage.addChild(this.scan, this.vignette);

    stage.hitArea = { contains: () => true };
    stage.on('pointerdown', (e) => this.pointerDown(e));
    stage.on('pointermove', (e) => this.pointerMove(e));
    stage.on('pointerup', (e) => this.pointerUp(e));
    stage.on('pointerupoutside', (e) => this.pointerUp(e));
  }

  private buildPipes(): void {
    const g = new Graphics();
    for (const x of [0, BOARD_X + BOARD_PIXELS + 4]) {
      g.rect(x, BOARD_Y - 3, 20, BOARD_PIXELS + 6).fill(PIPE_GREEN);
      g.rect(x + 3, BOARD_Y - 3, 3, BOARD_PIXELS + 6).fill(0x80f080);
      g.rect(x + 15, BOARD_Y - 3, 5, BOARD_PIXELS + 6).fill(PIPE_DARK);
    }
    this.pipes.addChild(g);
    this.pipes.visible = false;
  }

  private buildPad(): void {
    const pad = new Container();
    const panel = new Graphics();
    // A cross-shaped controller pad, which signals "press or swipe here" without any words.
    panel.rect(DPAD_X - DPAD_WIDE, DPAD_Y - DPAD_ARM, DPAD_WIDE * 2, DPAD_ARM * 2).fill(0x30304c);
    panel.rect(DPAD_X - DPAD_ARM, DPAD_Y - DPAD_WIDE, DPAD_ARM * 2, DPAD_WIDE * 2).fill(0x30304c);
    panel.rect(DPAD_X - 6, DPAD_Y - 6, 12, 12).fill(0x20203a);
    // Purely decorative A and B buttons, because a controller without them looks wrong.
    for (const [x, y] of [[VIEW_WIDTH - 62, DPAD_Y + 10], [VIEW_WIDTH - 32, DPAD_Y - 10]]) {
      panel.circle(x, y, 11).fill(0x8c1000).circle(x, y - 1, 10).fill(RED);
    }
    panel.rect(22, DPAD_Y + 2, 26, 7).fill(0x30304c).rect(22, DPAD_Y + 14, 26, 7).fill(0x30304c);
    pad.addChild(panel);

    this.chargeText.position.set(16, PAD_Y + 10);
    this.tipText.position.set(16, PAD_Y + 139);
    const soundBox = new Graphics()
      .rect(SOUND_BUTTON.x, SOUND_BUTTON.y, SOUND_BUTTON.width, SOUND_BUTTON.height)
      .stroke({ width: 1, color: FRAME });
    this.soundText.position.set(SOUND_BUTTON.x + 4, SOUND_BUTTON.y + 4);
    pad.addChild(this.chargeText, this.tipText, soundBox, this.soundText);

    const totalWidth = INPUT_SLOTS * (GLYPH_ADVANCE + 6) - 6;
    for (let i = 0; i < INPUT_SLOTS; i++) {
      const text = new PixelText('-', DIM);
      text.position.set(DPAD_X - totalWidth / 2 + i * (GLYPH_ADVANCE + 6), PAD_Y + 26);
      this.inputSlots.push(text);
      pad.addChild(text);
    }
    this.root.addChild(pad);
  }

  /** Fills the whole screen: the game keeps its size and the console casing takes up the rest. */
  private layout(): void {
    const dpr = window.devicePixelRatio || 1;
    const physicalWidth = window.innerWidth * dpr;
    const physicalHeight = window.innerHeight * dpr;
    // Whole-number scales keep every pixel square.
    this.pixelScale = Math.max(1, Math.floor(Math.min(physicalWidth / VIEW_WIDTH, physicalHeight / VIEW_HEIGHT)));
    this.viewWidth = Math.ceil(physicalWidth / this.pixelScale);
    this.viewHeight = Math.ceil(physicalHeight / this.pixelScale);
    this.app.renderer.resize(this.viewWidth * this.pixelScale, this.viewHeight * this.pixelScale);
    const canvas = this.app.canvas;
    canvas.style.width = `${(this.viewWidth * this.pixelScale) / dpr}px`;
    canvas.style.height = `${(this.viewHeight * this.pixelScale) / dpr}px`;
    this.app.stage.scale.set(this.pixelScale);

    this.contentX = Math.floor((this.viewWidth - VIEW_WIDTH) / 2);
    // Spare height goes mostly above the game, which keeps the board within reach of a thumb.
    this.contentY = Math.floor(((this.viewHeight - VIEW_HEIGHT) * 2) / 3);
    this.root.position.set(this.contentX, this.contentY);

    const padTop = this.contentY + PAD_Y;
    this.casing
      .clear()
      .rect(0, 0, this.viewWidth, this.viewHeight)
      .fill(INK)
      .rect(0, padTop, this.viewWidth, this.viewHeight - padTop)
      .fill(PANEL)
      .rect(0, padTop, this.viewWidth, 1)
      .fill(FRAME)
      .rect(0, padTop + 2, this.viewWidth, 1)
      .fill(0x30304c);
    this.scan.width = this.viewWidth;
    this.scan.height = this.viewHeight;
    this.vignette.clear();
    for (let i = 0; i < 6; i++) {
      this.vignette.rect(i, i, this.viewWidth - 2 * i, this.viewHeight - 2 * i).stroke({ width: 1, color: 0x000000, alpha: 0.28 - i * 0.04 });
    }
  }

  // ---- Input ----

  private toView(e: FederatedPointerEvent): { x: number; y: number } {
    return { x: e.global.x / this.pixelScale - this.contentX, y: e.global.y / this.pixelScale - this.contentY };
  }

  private pointerDown(e: FederatedPointerEvent): void {
    this.input.onAnyTouch();
    this.clearHint();
    const { x, y } = this.toView(e);
    const bx = Math.floor((x - BOARD_X) / CELL_SIZE);
    const by = Math.floor((y - BOARD_Y) / CELL_SIZE);
    const onBoard = bx >= 0 && bx < WIDTH && by >= 0 && by < HEIGHT;
    const onPad = y >= PAD_Y;
    this.gesture = {
      x,
      y,
      moved: false,
      from: onBoard ? { x: bx, y: by } : null,
      pad: onPad ? new SwipeTracker(x, y, SWIPE_PIXELS) : null,
    };
  }

  private pointerMove(e: FederatedPointerEvent): void {
    const gesture = this.gesture;
    if (!gesture) return;
    const { x, y } = this.toView(e);
    if (gesture.from) {
      const direction = classifySwipe(x - gesture.x, y - gesture.y, SWIPE_PIXELS);
      if (!direction || gesture.moved) return;
      gesture.moved = true;
      this.input.onSwipeBoard(gesture.from, direction);
    } else if (gesture.pad) {
      const direction = gesture.pad.move(x, y);
      if (direction) {
        gesture.moved = true;
        this.input.onPadInput(direction);
      }
    }
  }

  private pointerUp(e: FederatedPointerEvent): void {
    const gesture = this.gesture;
    this.gesture = null;
    if (!gesture?.pad || gesture.moved) return;
    const { x, y } = this.toView(e);
    const b = SOUND_BUTTON;
    if (x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height) {
      this.input.onToggleSound();
      return;
    }
    const arm = dpadArm(x, y);
    if (arm) this.input.onPadInput(arm);
  }

  // ---- HUD ----

  showBoard(board: Board): void {
    this.boardLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.sprites.clear();
    this.cellAt.clear();
    this.clearHint();
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const cell = board[y][x];
        if (cell) this.createCellSprite(cell, x, y);
      }
    }
  }

  updateHud(game: Game, state: HudState): void {
    this.target = state.target;
    this.installed = state.installed;
    this.disabledIds = new Set(game.disabled.keys());
    this.worldText.setText(`WORLD ${state.world}`);
    this.livesText.setText('@'.repeat(Math.min(state.lives, 8)));
    this.setScore(game.score);
    const goal = `GOAL ${state.target}`;
    this.targetText.setText(goal);
    this.targetText.x = VIEW_WIDTH - 8 - textWidth(goal);
    this.setMoves(game.movesLeft);
    this.pipes.visible = game.wrap;
    this.drawSlots();
    const factor = game.scoreFactor();
    this.factorText.setText(Math.abs(factor - 1) > 0.005 ? `x${factor.toFixed(2)}` : '');
    this.factorText.setColor(factor < 1 ? RED : GOLD);
    this.chargeText.setText(`CHEAT ${'*'.repeat(state.cheatCharges)}`);
    this.chargeText.setColor(state.cheatCharges > 0 ? GOLD : DIM);
    this.tipText.setText(state.showCodeTip ? 'TRY A CODE YOU REMEMBER?' : '');
  }

  setSoundLabel(muted: boolean): void {
    this.soundText.setText(muted ? 'MUTE' : 'SND');
    this.soundText.setColor(muted ? GREY : WHITE);
  }

  setScore(score: number): void {
    const label = String(score).padStart(6, '0');
    this.scoreText.setText(label);
    this.scoreText.x = VIEW_WIDTH - 8 - textWidth(label);
    const ratio = Math.min(1, score / this.target);
    const width = VIEW_WIDTH - 16;
    this.progressBar
      .clear()
      .rect(0, 0, width, 5)
      .fill(PANEL)
      .rect(0, 0, Math.round(width * ratio), 5)
      .fill(ratio >= 1 ? GREEN : this.bossActive ? RED : GOLD);
  }

  setMoves(moves: number): void {
    const label = `MOVES ${moves}`;
    this.movesText.setText(label);
    this.movesText.x = VIEW_WIDTH - 8 - textWidth(label);
    this.movesText.setColor(moves <= 3 ? RED : WHITE);
  }

  private drawSlots(): void {
    this.slotLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    const slotWidth = (VIEW_WIDTH - 16 - 8) / MAX_SLOTS;
    for (let i = 0; i < MAX_SLOTS; i++) {
      const slot = new Container();
      slot.x = i * (slotWidth + 4);
      slot.addChild(new Graphics().rect(0, 0, slotWidth, 30).fill(PANEL).rect(0, 0, slotWidth, 30).stroke({ width: 1, color: FRAME }));
      const entry = this.installed[i];
      if (entry) {
        const off = this.disabledIds.has(entry.def.id);
        const icon = new Sprite(this.textures.cartridges[entry.def.id]);
        icon.position.set(4, 7);
        icon.alpha = off ? 0.3 : 1;
        const name = new PixelText(entry.def.label, off ? DIM : WHITE);
        name.position.set(24, 6);
        const level = new PixelText(off ? 'OFF' : `LV${entry.level}`, off ? RED : GOLD);
        level.position.set(24, 17);
        slot.addChild(icon, name, level);
      } else {
        const empty = new PixelText('EMPTY', DIM);
        empty.position.set(slotWidth / 2 - textWidth('EMPTY') / 2, 11);
        slot.addChild(empty);
      }
      this.slotLayer.addChild(slot);
    }
  }

  /** Shows recent pad inputs. Inputs that begin a code the player knows light up. */
  setInputs(inputs: readonly Direction[], litCount: number): void {
    const offset = Math.max(0, inputs.length - INPUT_SLOTS);
    this.inputSlots.forEach((slot, i) => {
      const direction = inputs[i + offset];
      slot.setText(direction ? ARROW[direction] : '-');
      slot.setColor(direction ? (inputs.length - i - offset <= litCount ? GOLD : WHITE) : DIM);
    });
  }

  setBoss(boss: BossInfo | undefined): void {
    this.bossActive = Boolean(boss);
    this.bossHolder.visible = this.bossActive;
    if (boss) this.bossSprite.texture = this.textures.bosses[boss.id];
  }

  announceStage(label: string, boss: BossInfo | undefined): void {
    if (boss) {
      this.chip.bossAppear();
      this.shakePower = 7;
      this.bossHolder.scale.set(0.2);
      void this.tweens.to(this.bossHolder.scale, { x: 1, y: 1 }, 420, easeOutBack);
      this.popBanner(boss.name, RED, 2);
    } else {
      this.popBanner(label, WHITE, 2);
    }
  }

  /** Nudges a playable pair after the player has been idle. */
  showHint(a: Pos, b: Pos): void {
    const token = ++this.hintToken;
    const top = BOARD_Y + Math.min(a.y, b.y) * CELL_SIZE;
    const draw = (alpha: number) => {
      if (token !== this.hintToken) return;
      const stroke = { width: 2, color: WHITE, alpha };
      const g = this.hintGraphic.clear();
      if (a.y !== b.y) {
        g.rect(BOARD_X + a.x * CELL_SIZE, top, CELL_SIZE, CELL_SIZE * 2).stroke(stroke);
      } else if (Math.abs(a.x - b.x) === 1) {
        g.rect(BOARD_X + Math.min(a.x, b.x) * CELL_SIZE, top, CELL_SIZE * 2, CELL_SIZE).stroke(stroke);
      } else {
        // A swap through the pipe: mark each side separately.
        g.rect(BOARD_X + a.x * CELL_SIZE, top, CELL_SIZE, CELL_SIZE).stroke(stroke);
        g.rect(BOARD_X + b.x * CELL_SIZE, top, CELL_SIZE, CELL_SIZE).stroke(stroke);
      }
    };
    void this.tweens.run(1800, (t) => draw(Math.abs(Math.sin(t * Math.PI * 3)))).then(() => {
      if (token === this.hintToken) this.hintGraphic.clear();
    });
  }

  clearHint(): void {
    this.hintToken++;
    this.hintGraphic.clear();
  }

  // ---- Event playback ----

  async play(events: GameEvent[]): Promise<void> {
    for (const event of events) await this.playEvent(event);
  }

  /** A swap that makes no match slides out and back, so the player can see that it was understood. */
  async playDenied(a: Pos, b: Pos): Promise<void> {
    const sprite = this.spriteAt(a);
    this.chip.denied();
    if (!sprite) return;
    const home = { x: sprite.x, y: sprite.y };
    const dx = Math.sign(b.x - a.x) * 6;
    const dy = Math.sign(b.y - a.y) * 6;
    await this.tweens.to(sprite.position, { x: home.x + dx, y: home.y + dy }, 60);
    this.shakePower = Math.max(this.shakePower, 1.5);
    await this.tweens.to(sprite.position, { x: home.x, y: home.y }, 90);
  }

  private spriteAt(pos: Pos): Container | null {
    const id = this.cellAt.get(key(pos));
    return id === undefined ? null : (this.sprites.get(id) ?? null);
  }

  private cellTexture(cell: Cell) {
    switch (cell.kind) {
      case 'bomb':
        return this.textures.bombs[cell.color];
      case 'brick':
        return this.textures.bricks[Math.min(cell.hp, 2) || 1];
      case 'virus':
        return this.textures.virus;
      case 'tank':
        return this.textures.tank;
      default:
        return this.textures.gems[cell.color];
    }
  }

  private createCellSprite(cell: Cell, x: number, y: number): Container {
    const container = new Container();
    const body = new Sprite(this.cellTexture(cell));
    body.anchor.set(0.5);
    body.label = 'body';
    container.addChild(body);
    if (cell.kind === 'bomb') {
      const fuse = new PixelText(String(cell.fuse), WHITE);
      fuse.position.set(-2, -2);
      fuse.label = 'fuse';
      container.addChild(fuse);
    }
    if (cell.coin) {
      const coin = new Sprite(this.textures.coin);
      coin.position.set(2, -11);
      container.addChild(coin);
    }
    container.position.set(cellX(x), cellY(y));
    this.boardLayer.addChild(container);
    this.sprites.set(cell.id, container);
    this.cellAt.set(key({ x, y }), cell.id);
    return container;
  }

  private async playEvent(event: GameEvent): Promise<void> {
    switch (event.type) {
      case 'swap':
        await this.playSwap(event.a, event.b, event.wrapped);
        break;
      case 'match': {
        this.chip.match(event.chain);
        const flashes: Promise<void>[] = [];
        for (const group of event.groups) {
          for (const c of group.cells) {
            const sprite = this.spriteAt(c);
            if (sprite) flashes.push(this.tweens.to(sprite.scale, { x: 1.25, y: 1.25 }, 80, easeOut));
          }
        }
        if (event.chain >= 2) this.popBanner(`${event.chain} CHAIN!`, event.chain >= 4 ? RED : GOLD, event.chain >= 4 ? 3 : 2);
        this.shakePower = Math.max(this.shakePower, Math.min(1 + event.chain, 7));
        this.hurtBoss();
        await Promise.all(flashes);
        break;
      }
      case 'destroy': {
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
        break;
      }
      case 'spawnBomb': {
        const sprite = this.createCellSprite(event.cell, event.pos.x, event.pos.y);
        sprite.scale.set(0.2);
        await this.tweens.to(sprite.scale, { x: 1, y: 1 }, 140, easeOutBack);
        break;
      }
      case 'explode':
        await this.playExplosion(event.cells);
        break;
      case 'ball':
        await this.playBall(event.path, event.hits);
        break;
      case 'beam':
        await this.playBeam(event.from, event.rays);
        break;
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
        if (body && container) {
          this.chip.crack();
          this.burst(container.x, container.y, GREY, 3);
          if (body.texture === this.textures.bricks[2]) body.texture = this.textures.bricks[1];
          body.tint = RED;
          void this.tweens.wait(90).then(() => {
            if (!body.destroyed) body.tint = WHITE;
          });
        }
        break;
      }
      case 'score':
        this.setScore(event.total);
        if (event.at) this.popScore(event.delta, event.at);
        break;
      case 'coin':
        this.chip.coin();
        this.popText(`+${event.value}`, GOLD, event.pos);
        break;
      case 'fuse': {
        this.chip.fuse();
        for (const bomb of event.bombs) {
          const container = this.sprites.get(bomb.id);
          const text = container?.getChildByLabel('fuse') as PixelText | null;
          text?.setText(String(Math.max(bomb.fuse, 0)));
          text?.setColor(bomb.fuse <= 1 ? RED : WHITE);
          if (container) {
            void this.tweens.to(container.scale, { x: 1.2, y: 1.2 }, 70).then(() => {
              if (!container.destroyed) return this.tweens.to(container.scale, { x: 1, y: 1 }, 90);
            });
          }
        }
        await this.tweens.wait(70);
        break;
      }
      case 'baseHit': {
        this.chip.alarm();
        this.setMoves(event.movesLeft);
        this.popBanner(`BASE HIT -${event.movesLost}`, RED, 2);
        this.shakePower = Math.max(this.shakePower, 8);
        this.flashRow(HEIGHT - 1, RED);
        this.attackFromBoss();
        await this.tweens.wait(220);
        break;
      }
      case 'disable': {
        this.chip.alarm();
        if (event.cartridgeId) this.disabledIds.add(event.cartridgeId);
        this.drawSlots();
        this.popBanner('CARTRIDGE ERROR', RED, 2);
        this.attackFromBoss();
        await this.glitchBars(240);
        break;
      }
      case 'shuffle':
        this.popBanner('SHUFFLE', WHITE, 2);
        await this.tweens.wait(300);
        this.showBoard(event.board);
        break;
      case 'cheat':
        await this.playCheat(event.id, event.movesLeft);
        break;
    }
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
      await this.swapThroughPipe(spriteA, spriteB, a, b);
      return;
    }
    await Promise.all([
      this.tweens.to(spriteA.position, { x: cellX(b.x), y: cellY(b.y) }, 110),
      this.tweens.to(spriteB.position, { x: cellX(a.x), y: cellY(a.y) }, 110),
    ]);
  }

  private async swapThroughPipe(a: Container, b: Container, posA: Pos, posB: Pos): Promise<void> {
    // Each gem leaves through its own edge and comes back in through the opposite one.
    const outA = cellX(posA.x) + Math.sign(posA.x - posB.x) * CELL_SIZE;
    const outB = cellX(posB.x) + Math.sign(posB.x - posA.x) * CELL_SIZE;
    await Promise.all([this.tweens.to(a.position, { x: outA }, 70, easeIn), this.tweens.to(b.position, { x: outB }, 70, easeIn)]);
    a.x = cellX(posB.x) + Math.sign(posB.x - posA.x) * CELL_SIZE;
    b.x = cellX(posA.x) + Math.sign(posA.x - posB.x) * CELL_SIZE;
    await Promise.all([this.tweens.to(a.position, { x: cellX(posB.x) }, 80), this.tweens.to(b.position, { x: cellX(posA.x) }, 80)]);
  }

  private async playExplosion(cells: Pos[]): Promise<void> {
    this.chip.explosion();
    this.shakePower = Math.max(this.shakePower, 9);
    this.hurtBoss();
    const g = new Graphics();
    cells.forEach((c, i) => {
      g.rect(BOARD_X + c.x * CELL_SIZE, BOARD_Y + c.y * CELL_SIZE, CELL_SIZE, CELL_SIZE).fill(i === 0 ? WHITE : GOLD);
    });
    this.fxLayer.addChild(g);
    await this.tweens.to(g, { alpha: 0 }, 190, easeIn);
    g.destroy();
  }

  private async playBall(path: Pos[], hits: Pos[]): Promise<void> {
    const ball = new Sprite(this.textures.ball);
    ball.anchor.set(0.5);
    ball.position.set(cellX(path[0].x), cellY(path[0].y));
    this.fxLayer.addChild(ball);
    let hitCount = 0;
    for (let i = 1; i < path.length; i++) {
      const prev = path[i - 1];
      const p = path[i];
      if (Math.abs(prev.x - p.x) > 1) ball.position.set(cellX(p.x), cellY(p.y));
      else await this.tweens.to(ball.position, { x: cellX(p.x), y: cellY(p.y) }, 34, linear);
      if (hits.some((h) => h.x === p.x && h.y === p.y)) {
        this.chip.bounce(hitCount++);
        const hit = this.spriteAt(p);
        if (hit) hit.alpha = 0.25;
        this.burst(ball.x, ball.y, WHITE, 3);
        this.shakePower = Math.max(this.shakePower, 2);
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
        // A ray that wraps through the pipe jumps instead of drawing a line across the board.
        if (Math.abs(x - lastX) <= CELL_SIZE) g.moveTo(lastX, lastY).lineTo(x, y).stroke({ width: 3, color: GOLD });
        lastX = x;
        lastY = y;
        const hit = this.spriteAt(p);
        if (hit) hit.alpha = 0.25;
      }
    }
    this.fxLayer.addChild(g);
    await this.tweens.to(g, { alpha: 0 }, 150, easeIn);
    g.destroy();
  }

  private async playChomp(y: number, fromLeft: boolean): Promise<void> {
    this.chip.chomp();
    const monster = new Sprite(this.textures.chomper[0]);
    monster.anchor.set(0.5);
    monster.scale.x = fromLeft ? 1 : -1;
    const startX = fromLeft ? BOARD_X - CELL_SIZE : BOARD_X + BOARD_PIXELS + CELL_SIZE;
    const endX = fromLeft ? BOARD_X + BOARD_PIXELS + CELL_SIZE : BOARD_X - CELL_SIZE;
    monster.position.set(startX, cellY(y));
    this.fxLayer.addChild(monster);
    await this.tweens.run(340, (t) => {
      monster.x = startX + (endX - startX) * t;
      monster.texture = this.textures.chomper[Math.floor(t * 12) % 2];
      const column = Math.floor((monster.x - BOARD_X) / CELL_SIZE);
      if (column >= 0 && column < WIDTH) {
        const sprite = this.spriteAt({ x: column, y });
        if (sprite) sprite.alpha = 0;
      }
    });
    monster.destroy();
    this.shakePower = Math.max(this.shakePower, 3);
  }

  /** Rebuilds the position map in one go, so gems swapping places cannot erase each other. */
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
      if (sprite) {
        const distance = move.to.y - move.from.y;
        anims.push(this.tweens.to(sprite.position, { y: cellY(move.to.y) }, 90 + distance * 34, easeOutBounce));
      }
    }
    for (const spawn of event.spawns) {
      const sprite = this.createCellSprite(spawn.cell, spawn.to.x, spawn.to.y);
      sprite.y = cellY(spawn.fromY);
      const distance = spawn.to.y - spawn.fromY;
      anims.push(this.tweens.to(sprite.position, { y: cellY(spawn.to.y) }, 90 + distance * 34, easeOutBounce));
    }
    await Promise.all(anims);
  }

  private async playShift(moves: { id: number; from: Pos; to: Pos }[]): Promise<void> {
    this.remap(moves);
    this.chip.fall();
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
    const sprite = this.createCellSprite(cell, pos.x, pos.y);
    sprite.scale.set(0.3);
    void this.tweens.to(sprite.scale, { x: 1, y: 1 }, 150, easeOutBack);
    if (cell.kind === 'virus') {
      this.chip.infect();
      this.attackFromBoss();
    }
    await this.tweens.wait(cell.kind === 'gem' ? 22 : 70);
  }

  private async playCheat(id: string, movesLeft: number): Promise<void> {
    this.chip.cheat();
    this.popBanner(CHEATS.find((c) => c.id === id)?.banner ?? 'CHEAT ON!', GOLD, 2);
    this.shakePower = 12;
    this.setMoves(movesLeft);
    await this.glitchBars(360);
  }

  /** The console "breaks": coloured bars tear across the screen. */
  private async glitchBars(duration: number): Promise<void> {
    const bars = new Graphics();
    this.screenFx.addChild(bars);
    await this.tweens.run(duration, (t) => {
      bars.clear();
      for (let i = 0; i < 9; i++) {
        const y = Math.floor(Math.random() * VIEW_HEIGHT);
        const color = GEM_PALETTES[Math.floor(Math.random() * GEM_PALETTES.length)].base;
        bars.rect(0, y, VIEW_WIDTH, 2 + Math.floor(Math.random() * 12)).fill({ color, alpha: 0.55 * (1 - t) });
      }
    });
    bars.destroy();
  }

  // ---- Small effects ----

  private hurtBoss(): void {
    if (!this.bossActive) return;
    this.bossSprite.tint = 0xfc7460;
    this.bossHolder.x = VIEW_WIDTH / 2 + (Math.random() < 0.5 ? -3 : 3);
    void this.tweens.wait(90).then(() => {
      this.bossSprite.tint = WHITE;
      this.bossHolder.x = VIEW_WIDTH / 2;
    });
  }

  private attackFromBoss(): void {
    if (!this.bossActive) return;
    void this.tweens.to(this.bossHolder.scale, { x: 1.35, y: 1.35 }, 90).then(() => this.tweens.to(this.bossHolder.scale, { x: 1, y: 1 }, 140));
  }

  private flashRow(y: number, color: number): void {
    const g = new Graphics().rect(BOARD_X, BOARD_Y + y * CELL_SIZE, BOARD_PIXELS, CELL_SIZE).fill(color);
    this.fxLayer.addChild(g);
    void this.tweens.to(g, { alpha: 0 }, 260, easeIn).then(() => g.destroy());
  }

  private burst(x: number, y: number, color: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const sprite = new Sprite(this.textures.pixel);
      const size = 1 + Math.floor(Math.random() * 3);
      sprite.width = size;
      sprite.height = size;
      sprite.tint = color;
      sprite.position.set(x, y);
      this.fxLayer.addChild(sprite);
      const angle = Math.random() * Math.PI * 2;
      const speed = 30 + Math.random() * 90;
      const life = 240 + Math.random() * 220;
      this.particles.push({ sprite, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40, life, maxLife: life });
    }
  }

  private popScore(delta: number, at: Pos): void {
    this.popText(`+${delta}`, WHITE, at);
  }

  private popText(label: string, color: number, at: Pos): void {
    const text = new PixelText(label, color);
    text.position.set(cellX(at.x) - textWidth(label) / 2, cellY(at.y) - 4);
    this.fxLayer.addChild(text);
    void this.tweens.to(text, { y: text.y - 18, alpha: 0 }, 620, easeIn).then(() => text.destroy({ children: true }));
  }

  popBanner(label: string, color: number, scale = 2): void {
    const holder = new Container();
    // A dark plate keeps the text readable over any gems behind it.
    const width = textWidth(label) + 6;
    holder.addChild(new Graphics().rect(-width / 2, -7, width, 14).fill({ color: INK, alpha: 0.8 }));
    const text = new PixelText(label, color);
    text.position.set(-textWidth(label) / 2, -3);
    holder.addChild(text);
    holder.position.set(VIEW_WIDTH / 2, BOARD_Y + BOARD_PIXELS / 2);
    holder.scale.set(0.5);
    // Long messages must still fit on the screen.
    const fitted = Math.min(scale, Math.floor((BOARD_PIXELS + 40) / width) || 1);
    this.fxLayer.addChild(holder);
    void this.tweens
      .to(holder.scale, { x: fitted, y: fitted }, 130, easeOutBack)
      .then(() => this.tweens.wait(350))
      .then(() => this.tweens.to(holder, { alpha: 0 }, 300, easeIn))
      .then(() => holder.destroy({ children: true }));
  }

  async celebrate(label: string, color: number): Promise<void> {
    this.popBanner(label, color, 3);
    this.shakePower = 6;
    await this.tweens.wait(800);
  }

  private tick(deltaMs: number): void {
    this.tweens.tick(deltaMs);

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

    if (this.bossActive) {
      this.bossTime += seconds;
      this.bossHolder.y = 23 + Math.round(Math.sin(this.bossTime * 3) * 1.4);
    }

    if (this.shakePower > 0.2) {
      // Whole-pixel offsets, so that the shake stays crisp.
      this.root.x = this.contentX + Math.round((Math.random() - 0.5) * this.shakePower);
      this.root.y = this.contentY + Math.round((Math.random() - 0.5) * this.shakePower);
      this.shakePower *= Math.pow(0.0015, seconds);
    } else {
      this.root.position.set(this.contentX, this.contentY);
    }
  }
}
