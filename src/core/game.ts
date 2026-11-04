import { cloneBoard, findMatches } from './board';
import { Rng } from './rng';
import {
  COLORS,
  HEIGHT,
  WIDTH,
  type Board,
  type Cell,
  type CellKind,
  type CheatId,
  type DestroyCause,
  type GameEvent,
  type MatchGroup,
  type Pos,
} from './types';

/** Effects run from a queue so explosions and balls can chain in a predictable order. */
export interface ResolveContext {
  readonly game: Game;
  readonly chain: number;
  /** True for the first group cleared since the player's input. */
  readonly isFirstGroup: boolean;
  /** Where the player's swap landed; bombs prefer to appear here. */
  readonly pivots: readonly Pos[];
  emit(event: GameEvent): void;
  /** `pointsMultiplier` scales the score for these cells; 0 means they were already scored. */
  destroy(cells: Pos[], cause: DestroyCause, pointsMultiplier?: number): void;
  /** Chips one hit off each blocker at these cells. */
  damage(cells: Pos[]): void;
  /** Replaces a cell in place, keeping the renderer informed. */
  transform(pos: Pos, cell: Cell): void;
  enqueue(effect: () => void): void;
}

/** A hook bundle. Cartridges and stage rules (bosses, hazards) are both rules. */
export interface Rule {
  id: string;
  /** The board's left and right edges connect. */
  wrap?: boolean;
  scoreMultiplier?(group: MatchGroup, level: number): number;
  /** Multiplies every point scored, whatever its source. */
  scoreFactor?(game: Game, level: number): number;
  /** A second swap to attempt after the player's own. It only happens if it makes a match. */
  echoMove?(a: Pos, b: Pos, game: Game, level: number): Move | null;
  /** Chain the echo starts from, so an upgraded echo scores higher. */
  echoChain?(level: number): number;
  onLevelStart?(ctx: ResolveContext, level: number): void;
  onGroupCleared?(ctx: ResolveContext, group: MatchGroup, level: number): void;
  onCellDestroyed?(ctx: ResolveContext, cell: Cell, pos: Pos, level: number): void;
  onMoveEnd?(ctx: ResolveContext, level: number): void;
}

export interface Cartridge extends Rule {
  /** Short ASCII label for the in-game pixel font. */
  label: string;
  name: string;
  describe(level: number): string;
  /** Extra lives granted each time this is installed or upgraded. */
  livesOnPick?: number;
}

export interface InstalledCartridge {
  def: Cartridge;
  level: number;
}

export interface GameOptions {
  seed: number;
  moves: number;
  cartridges?: InstalledCartridge[];
  rules?: Rule[];
  /** Lives the player has; some rules score by it. */
  lives?: number;
  /** New gems are drawn from this list, so repeating a colour makes it more common. Default: all, evenly. */
  colorPool?: readonly number[];
  /** Gems fall towards the top of the board. */
  upward?: boolean;
}

export interface Move {
  a: Pos;
  b: Pos;
}

const POINTS_PER_CELL = 10;
const POINTS_PER_EXTRA_CELL = 20;
const CHEAT_CHAIN = 2;
const REWIND_MOVES = 5;
const TURBO_MOVES = 3;
const TURBO_FACTOR = 3;
/** Random refills end a cascade quickly; this only guards against a rules bug hanging the game. */
const MAX_CASCADES = 200;
const CALM_AFTER_CASCADES = 10;

export function isMovable(cell: Cell | null): boolean {
  return cell !== null && (cell.kind === 'gem' || cell.kind === 'bomb');
}

export function isBlocker(cell: Cell | null): boolean {
  return cell !== null && !isMovable(cell);
}

export class Game {
  board: Board = [];
  score = 0;
  movesLeft: number;
  /** Moves finished so far, used by rules that act every few moves. */
  movesPlayed = 0;
  /** Extra value per cell, raised by the coin cartridge. */
  cellBonus = 0;
  turboMoves = 0;
  /** Battle cards can connect the board's edges for a turn without any cartridge. */
  extraWrap = false;
  readonly lives: number;
  readonly colorPool: readonly number[] | null;
  readonly upward: boolean;
  /** Lets a mode alter each gem that drops in. */
  onSpawn: ((cell: Cell, game: Game) => void) | null = null;
  readonly cartridges: InstalledCartridge[];
  readonly stageRules: Rule[];
  /** Cartridge id to the number of moves it stays switched off. */
  readonly disabled = new Map<string, number>();
  private calmRefill = false;
  private rng: Rng;
  private nextId = 1;

  constructor(options: GameOptions, bare = false) {
    this.rng = new Rng(options.seed);
    this.movesLeft = options.moves;
    this.cartridges = options.cartridges ?? [];
    this.stageRules = options.rules ?? [];
    this.lives = options.lives ?? 0;
    this.colorPool = options.colorPool ?? null;
    this.upward = options.upward ?? false;
    if (bare) return;
    this.board = this.createBoard();
    this.applyLevelStart();
  }

  get wrap(): boolean {
    return this.extraWrap || this.cartridges.some((c) => c.def.wrap && !this.disabled.has(c.def.id));
  }

  /** The copy gets its own random stream, so a bot cannot see the real refills. */
  clone(): Game {
    const copy = new Game(
      {
        seed: this.rng.int(2 ** 31),
        moves: this.movesLeft,
        cartridges: this.cartridges,
        rules: this.stageRules,
        lives: this.lives,
        colorPool: this.colorPool ?? undefined,
        upward: this.upward,
      },
      true,
    );
    copy.board = cloneBoard(this.board);
    copy.score = this.score;
    copy.nextId = this.nextId;
    copy.movesPlayed = this.movesPlayed;
    copy.cellBonus = this.cellBonus;
    copy.turboMoves = this.turboMoves;
    copy.extraWrap = this.extraWrap;
    copy.onSpawn = this.onSpawn;
    for (const [id, moves] of this.disabled) copy.disabled.set(id, moves);
    return copy;
  }

  newCell(color: number, kind: CellKind = 'gem', extra: Partial<Pick<Cell, 'fuse' | 'hp' | 'coin' | 'mark' | 'special' | 'fake'>> = {}): Cell {
    return { id: this.nextId++, color, kind, fuse: 0, hp: 0, coin: false, ...extra };
  }

  random(): Rng {
    return this.rng;
  }

  areAdjacent(a: Pos, b: Pos): boolean {
    if (a.y === b.y) {
      const dx = Math.abs(a.x - b.x);
      return dx === 1 || (this.wrap && dx === WIDTH - 1);
    }
    return a.x === b.x && Math.abs(a.y - b.y) === 1;
  }

  validMoves(): Move[] {
    const moves: Move[] = [];
    const wrap = this.wrap;
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const a = { x, y };
        if (x + 1 < WIDTH && this.swapMakesMatch(a, { x: x + 1, y })) moves.push({ a, b: { x: x + 1, y } });
        if (y + 1 < HEIGHT && this.swapMakesMatch(a, { x, y: y + 1 })) moves.push({ a, b: { x, y: y + 1 } });
        if (wrap && x === 0 && this.swapMakesMatch(a, { x: WIDTH - 1, y })) {
          moves.push({ a, b: { x: WIDTH - 1, y } });
        }
      }
    }
    return moves;
  }

  /** Plays a swap. Returns null and changes nothing when the swap is not allowed. */
  trySwap(a: Pos, b: Pos): GameEvent[] | null {
    if (this.movesLeft <= 0 || !this.areAdjacent(a, b) || !this.swapMakesMatch(a, b)) return null;
    this.movesLeft--;
    this.swapCells(a, b);
    const events: GameEvent[] = [{ type: 'swap', a, b, wrapped: Math.abs(a.x - b.x) > 1 }];
    const ctx = new InternalContext(this, events, [b, a], 0);
    this.resolveCascades(events, [b, a], 0, ctx);
    this.playEchoes(events, a, b, ctx);
    ctx.setChain(Math.max(ctx.chain, 1));
    this.movesPlayed++;
    this.tickDisabled();
    for (const { rule, level } of this.activeRules()) rule.onMoveEnd?.(ctx, level);
    ctx.drain();
    this.collapse(events);
    // Runs even with nothing falling: a rule may have recoloured cells or switched the pipe back on.
    this.resolveCascades(events, [], ctx.chain, ctx);
    if (this.turboMoves > 0) this.turboMoves--;
    this.ensurePlayable(events);
    return events;
  }

  /** Spends a discovered cheat code. The caller decides whether the player has a charge. */
  useCheat(id: CheatId): GameEvent[] {
    const events: GameEvent[] = [];
    const ctx = new InternalContext(this, events, [], CHEAT_CHAIN);
    if (id === 'rewind') {
      this.movesLeft += REWIND_MOVES;
      events.push({ type: 'cheat', id, movesLeft: this.movesLeft });
      return events;
    }
    if (id === 'turbo') {
      this.turboMoves = TURBO_MOVES;
      events.push({ type: 'cheat', id, movesLeft: this.movesLeft });
      return events;
    }
    events.push({ type: 'cheat', id, movesLeft: this.movesLeft });
    const counts = this.colorCounts();
    const most = counts.indexOf(Math.max(...counts));
    if (id === 'clear') {
      const cells: Pos[] = [];
      this.forEachCell((cell, pos) => {
        if (cell.color === most) cells.push(pos);
      });
      ctx.destroy(cells, 'cheat');
    } else {
      const present = counts.map((n, color) => ({ n, color })).filter((c) => c.n > 0 && c.color !== most);
      const least = present.reduce((a, b) => (b.n < a.n ? b : a)).color;
      this.forEachCell((cell, pos) => {
        if (cell.color === least && cell.kind === 'gem') {
          ctx.transform(pos, this.newCell(most, 'gem', { coin: cell.coin }));
        }
      });
    }
    ctx.drain();
    this.collapse(events);
    this.resolveCascades(events, [], CHEAT_CHAIN, ctx);
    this.ensurePlayable(events);
    return events;
  }

  /** Runs an outside effect (a card, an enemy) on the board, then settles falls and cascades. */
  act(effect: (ctx: ResolveContext) => void): GameEvent[] {
    const events: GameEvent[] = [];
    const ctx = new InternalContext(this, events, [], 1);
    effect(ctx);
    ctx.drain();
    this.collapse(events);
    this.resolveCascades(events, [], 1, ctx);
    this.ensurePlayable(events);
    return events;
  }

  /** The score factor applied to every point, exposed so the HUD can show it. */
  scoreFactor(): number {
    let factor = this.turboMoves > 0 ? TURBO_FACTOR : 1;
    for (const { rule, level } of this.activeRules()) factor *= rule.scoreFactor?.(this, level) ?? 1;
    return factor;
  }

  forEachCell(visit: (cell: Cell, pos: Pos) => void): void {
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const cell = this.board[y][x];
        if (cell) visit(cell, { x, y });
      }
    }
  }

  /** Positions of plain gems, which rules may safely turn into something else. */
  plainGems(): Pos[] {
    const gems: Pos[] = [];
    this.forEachCell((cell, pos) => {
      if (cell.kind === 'gem' && !cell.coin) gems.push(pos);
    });
    return gems;
  }

  /** Blockers, bombs and everything else that sits on a stage's board. */
  count(kind: CellKind): number {
    let n = 0;
    this.forEachCell((cell) => {
      if (cell.kind === kind) n++;
    });
    return n;
  }

  private activeRules(): { rule: Rule; level: number }[] {
    const active: { rule: Rule; level: number }[] = [];
    for (const { def, level } of this.cartridges) {
      if (!this.disabled.has(def.id)) active.push({ rule: def, level });
    }
    for (const rule of this.stageRules) active.push({ rule, level: 1 });
    return active;
  }

  private applyLevelStart(): void {
    const events: GameEvent[] = [];
    const ctx = new InternalContext(this, events, [], 1);
    for (const { rule, level } of this.activeRules()) rule.onLevelStart?.(ctx, level);
    ctx.drain();
    // Stage hazards can eat the only legal move, and the player must never start stuck.
    if (this.validMoves().length === 0) this.reshuffle();
  }

  private playEchoes(events: GameEvent[], a: Pos, b: Pos, ctx: InternalContext): void {
    for (const { rule, level } of this.activeRules()) {
      const echo = rule.echoMove?.(a, b, this, level);
      if (!echo || !this.areAdjacent(echo.a, echo.b) || !this.swapMakesMatch(echo.a, echo.b)) continue;
      this.swapCells(echo.a, echo.b);
      events.push({ type: 'swap', a: echo.a, b: echo.b, wrapped: Math.abs(echo.a.x - echo.b.x) > 1 });
      this.resolveCascades(events, [echo.b, echo.a], rule.echoChain?.(level) ?? 0, ctx);
    }
  }

  private tickDisabled(): void {
    for (const [id, moves] of this.disabled) {
      if (moves <= 1) this.disabled.delete(id);
      else this.disabled.set(id, moves - 1);
    }
  }

  private resolveCascades(events: GameEvent[], pivots: Pos[], startChain: number, ctx: InternalContext): void {
    let chain = startChain;
    for (let i = 0; i < MAX_CASCADES; i++) {
      const groups = findMatches(this.board, this.wrap);
      if (groups.length === 0) {
        this.calmRefill = false;
        return;
      }
      // A board with few colours could otherwise cascade for a very long time.
      if (i >= CALM_AFTER_CASCADES) this.calmRefill = true;
      chain++;
      ctx.setChain(chain);
      events.push({ type: 'match', groups, chain });

      let delta = 0;
      for (const group of groups) delta += this.groupScore(group, chain);
      ctx.addScore(delta, groups[0].cells[0]);

      const neighbours = this.blockersBeside(groups);
      for (const group of groups) ctx.destroy(group.cells, 'match', 0);
      ctx.damage(neighbours);
      const rules = this.activeRules();
      for (const group of groups) {
        ctx.setPivots(pivots);
        for (const { rule, level } of rules) rule.onGroupCleared?.(ctx, group, level);
        ctx.markGroupDone();
      }
      ctx.drain();
      this.collapse(events);
    }
    throw new Error('Cascade did not settle');
  }

  private blockersBeside(groups: MatchGroup[]): Pos[] {
    const found = new Map<number, Pos>();
    for (const group of groups) {
      for (const c of group.cells) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x = c.x + dx;
          const y = c.y + dy;
          if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) continue;
          if (isBlocker(this.board[y][x])) found.set(y * WIDTH + x, { x, y });
        }
      }
    }
    return [...found.values()];
  }

  private groupScore(group: MatchGroup, chain: number): number {
    const size = group.cells.length;
    let multiplier = 1;
    for (const { rule, level } of this.activeRules()) multiplier *= rule.scoreMultiplier?.(group, level) ?? 1;
    const base = size * (POINTS_PER_CELL + this.cellBonus) + Math.max(0, size - 3) * POINTS_PER_EXTRA_CELL;
    return base * chain * multiplier;
  }

  cellValue(): number {
    return POINTS_PER_CELL + this.cellBonus;
  }

  private collapse(events: GameEvent[]): boolean {
    const moves: { id: number; from: Pos; to: Pos }[] = [];
    const spawns: { cell: Cell; to: Pos; fromY: number }[] = [];
    const drop = (x: number, y: number, fromY: number) => {
      const cell = this.newCell(this.calmRefill ? this.calmColor(x, y) : this.randomColor());
      this.onSpawn?.(cell, this);
      this.board[y][x] = cell;
      spawns.push({ cell: { ...cell }, to: { x, y }, fromY });
    };
    for (let x = 0; x < WIDTH; x++) {
      if (this.upward) {
        let writeY = 0;
        for (let y = 0; y < HEIGHT; y++) {
          const cell = this.board[y][x];
          if (!cell) continue;
          if (y !== writeY) {
            this.board[writeY][x] = cell;
            this.board[y][x] = null;
            moves.push({ id: cell.id, from: { x, y }, to: { x, y: writeY } });
          }
          writeY++;
        }
        const missing = HEIGHT - writeY;
        for (let y = writeY; y < HEIGHT; y++) drop(x, y, y + missing);
        continue;
      }
      let writeY = HEIGHT - 1;
      for (let y = HEIGHT - 1; y >= 0; y--) {
        const cell = this.board[y][x];
        if (!cell) continue;
        if (y !== writeY) {
          this.board[writeY][x] = cell;
          this.board[y][x] = null;
          moves.push({ id: cell.id, from: { x, y }, to: { x, y: writeY } });
        }
        writeY--;
      }
      const missing = writeY + 1;
      for (let y = writeY; y >= 0; y--) drop(x, y, y - missing);
    }
    if (moves.length === 0 && spawns.length === 0) return false;
    events.push({ type: 'fall', moves, spawns });
    return true;
  }

  /** The same test as validMoves, stopping at the first hit because this runs after every action. */
  private hasMove(): boolean {
    const wrap = this.wrap;
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const a = { x, y };
        if (x + 1 < WIDTH && this.swapMakesMatch(a, { x: x + 1, y })) return true;
        if (y + 1 < HEIGHT && this.swapMakesMatch(a, { x, y: y + 1 })) return true;
        if (wrap && x === 0 && this.swapMakesMatch(a, { x: WIDTH - 1, y })) return true;
      }
    }
    return false;
  }

  /** A colour that does not finish a run of three here, or a random one if every colour would. */
  private calmColor(x: number, y: number): number {
    const same = (color: number, dx: number, dy: number): number => {
      let n = 0;
      for (let i = 1; i <= 2; i++) {
        const nx = x + dx * i;
        const ny = y + dy * i;
        if (nx < 0 || nx >= WIDTH || ny < 0 || ny >= HEIGHT || this.board[ny][nx]?.color !== color) break;
        n++;
      }
      return n;
    };
    const fine = (color: number) => same(color, 1, 0) + same(color, -1, 0) < 2 && same(color, 0, 1) + same(color, 0, -1) < 2;
    for (let tries = 0; tries < 12; tries++) {
      const color = this.randomColor();
      if (fine(color)) return color;
    }
    for (let color = 0; color < COLORS; color++) if (fine(color)) return color;
    return this.randomColor();
  }

  private randomColor(): number {
    return this.colorPool ? this.rng.pick(this.colorPool) : this.rng.int(COLORS);
  }

  private ensurePlayable(events: GameEvent[]): void {
    if (this.hasMove()) return;
    this.reshuffle();
    events.push({ type: 'shuffle', board: cloneBoard(this.board) });
  }

  private reshuffle(): void {
    const cells: Cell[] = [];
    this.forEachCell((cell) => cells.push(cell));
    for (let attempt = 0; attempt < 200; attempt++) {
      this.rng.shuffle(cells);
      this.board = this.layOut(cells);
      if (findMatches(this.board, this.wrap).length === 0 && this.validMoves().length > 0) return;
    }
    // Reached when blockers crowd out every move. A stuck player would be worse than losing them.
    this.board = this.createBoard();
  }

  private layOut(cells: Cell[]): Board {
    const board: Board = [];
    for (let y = 0; y < HEIGHT; y++) board.push(cells.slice(y * WIDTH, (y + 1) * WIDTH));
    return board;
  }

  private createBoard(): Board {
    for (let attempt = 0; ; attempt++) {
      const board: Board = [];
      // A very lopsided colour pool may rarely give a playable board, so fall back to an even one.
      const color = (): number => (attempt < 30 ? this.randomColor() : this.rng.int(COLORS));
      for (let y = 0; y < HEIGHT; y++) {
        const row: (Cell | null)[] = [];
        board.push(row);
        for (let x = 0; x < WIDTH; x++) {
          do {
            row[x] = this.newCell(color());
          } while (this.endsRun(board, x, y));
        }
      }
      this.board = board;
      if (findMatches(board, this.wrap).length === 0 && this.validMoves().length > 0) return board;
    }
  }

  private endsRun(board: Board, x: number, y: number): boolean {
    const color = board[y][x]?.color;
    const horizontal = x >= 2 && board[y][x - 1]?.color === color && board[y][x - 2]?.color === color;
    const vertical = y >= 2 && board[y - 1][x]?.color === color && board[y - 2][x]?.color === color;
    return horizontal || vertical;
  }

  private swapMakesMatch(a: Pos, b: Pos): boolean {
    const cellA = this.board[a.y][a.x];
    const cellB = this.board[b.y][b.x];
    if (!isMovable(cellA) || !isMovable(cellB) || cellA!.color === cellB!.color) return false;
    this.swapCells(a, b);
    const found = findMatches(this.board, this.wrap).length > 0;
    this.swapCells(a, b);
    return found;
  }

  private swapCells(a: Pos, b: Pos): void {
    const temp = this.board[a.y][a.x];
    this.board[a.y][a.x] = this.board[b.y][b.x];
    this.board[b.y][b.x] = temp;
  }

  private colorCounts(): number[] {
    const counts = new Array<number>(COLORS).fill(0);
    this.forEachCell((cell) => {
      if (cell.color >= 0) counts[cell.color]++;
    });
    return counts;
  }

  /** Used by the context when effects run. */
  rulesInPlay(): { rule: Rule; level: number }[] {
    return this.activeRules();
  }
}

class InternalContext implements ResolveContext {
  private readonly queue: (() => void)[] = [];
  private groupsDone = 0;
  private currentPivots: readonly Pos[];
  private currentChain: number;

  constructor(
    readonly game: Game,
    private readonly events: GameEvent[],
    pivots: readonly Pos[],
    chain: number,
  ) {
    this.currentPivots = pivots;
    this.currentChain = chain;
  }

  get chain(): number {
    return this.currentChain;
  }

  get isFirstGroup(): boolean {
    return this.groupsDone === 0;
  }

  get pivots(): readonly Pos[] {
    return this.currentPivots;
  }

  setChain(chain: number): void {
    this.currentChain = chain;
  }

  setPivots(pivots: readonly Pos[]): void {
    this.currentPivots = pivots;
  }

  markGroupDone(): void {
    this.groupsDone++;
  }

  emit(event: GameEvent): void {
    this.events.push(event);
  }

  enqueue(effect: () => void): void {
    this.queue.push(effect);
  }

  drain(): void {
    while (this.queue.length > 0) this.queue.shift()!();
  }

  transform(pos: Pos, cell: Cell): void {
    const previous = this.game.board[pos.y][pos.x];
    this.game.board[pos.y][pos.x] = cell;
    if (previous) this.events.push({ type: 'transform', previousId: previous.id, cell: { ...cell }, pos });
  }

  addScore(delta: number, at?: Pos): void {
    if (delta <= 0) return;
    const scaled = Math.round(delta * this.game.scoreFactor());
    if (scaled <= 0) return;
    this.game.score += scaled;
    this.events.push({ type: 'score', delta: scaled, total: this.game.score, chain: this.currentChain, at });
  }

  /** A match next to a blocker chips away at it. */
  damage(cells: Pos[]): void {
    for (const pos of cells) {
      const cell = this.game.board[pos.y][pos.x];
      if (!cell || !isBlocker(cell)) continue;
      cell.hp--;
      if (cell.hp <= 0) this.destroy([pos], 'rule', 3);
      else this.events.push({ type: 'damage', id: cell.id, hp: cell.hp });
    }
  }

  destroy(cells: Pos[], cause: DestroyCause, pointsMultiplier = 1): void {
    const removed: { cell: Cell; pos: Pos }[] = [];
    for (const pos of cells) {
      const cell = this.game.board[pos.y][pos.x];
      if (!cell) continue;
      this.game.board[pos.y][pos.x] = null;
      removed.push({ cell, pos });
    }
    if (removed.length === 0) return;
    this.events.push({
      type: 'destroy',
      cause,
      cells: removed.map(({ cell, pos }) => ({ id: cell.id, pos, color: cell.color, kind: cell.kind, mark: cell.mark, special: cell.special, fuse: cell.fuse, hp: cell.hp })),
    });
    this.addScore(
      removed.length * this.game.cellValue() * Math.max(this.currentChain, 1) * pointsMultiplier,
      removed[0].pos,
    );
    const rules = this.game.rulesInPlay();
    for (const { cell, pos } of removed) {
      for (const { rule, level } of rules) rule.onCellDestroyed?.(this, cell, pos, level);
    }
  }
}
