export const WIDTH = 8;
export const HEIGHT = 8;
export const COLORS = 5;

export interface Pos {
  x: number;
  y: number;
}

/** What a gem does when it is destroyed, on top of paying out. */
export type SpecialKind = 'row' | 'col' | 'bomb' | 'rainbow';

export type CellKind = 'gem' | 'bomb' | 'brick' | 'virus' | 'tank';

export interface Cell {
  id: number;
  /** Blockers (brick, virus, tank) use -1, so they can never be part of a match. */
  color: number;
  kind: CellKind;
  /** Moves left before a bomb goes off. Unused for everything else. */
  fuse: number;
  /** Hits a blocker can still take from a neighbouring match. */
  hp: number;
  /** Clearing a coin gem raises the value of every cell for the rest of the stage. */
  coin: boolean;
  /** Battle mode: an enemy's crosshair. It fires at the end of the turn unless the gem is cleared first. */
  mark?: boolean;
  special?: SpecialKind;
  /** Battle mode: the colour this gem pretends to be until a failed swap gives it away. */
  fake?: number;
}

/** Indexed as board[y][x]; y = 0 is the top row. */
export type Board = (Cell | null)[][];

export interface MatchGroup {
  color: number;
  cells: Pos[];
  /** True when the group crosses the left/right edge through the pipe. */
  wrapped: boolean;
}

export type DestroyCause = 'match' | 'explosion' | 'ball' | 'fuse' | 'cheat' | 'beam' | 'chomp' | 'rule' | 'special';

export type CheatId = 'clear' | 'rewind' | 'turbo' | 'recolor';

/** Everything the renderer needs in order to replay a move. Rules never touch the renderer. */
export type GameEvent =
  | { type: 'swap'; a: Pos; b: Pos; wrapped: boolean }
  | { type: 'match'; groups: MatchGroup[]; chain: number }
  | { type: 'destroy'; cells: { id: number; pos: Pos; color: number; kind: CellKind; mark?: boolean; special?: SpecialKind; fuse?: number; hp?: number }[]; cause: DestroyCause }
  | { type: 'spawnBomb'; cell: Cell; pos: Pos }
  | { type: 'explode'; center: Pos; cells: Pos[] }
  | { type: 'ball'; path: Pos[]; hits: Pos[] }
  | { type: 'beam'; from: Pos; rays: Pos[][] }
  | { type: 'chomp'; y: number; fromLeft: boolean }
  | {
      type: 'fall';
      moves: { id: number; from: Pos; to: Pos }[];
      spawns: { cell: Cell; to: Pos; fromY: number }[];
    }
  /** Cells trade places with no gravity involved, for example a tank pushing down. */
  | { type: 'shift'; moves: { id: number; from: Pos; to: Pos }[] }
  /** The cell at `pos` becomes a different cell: a coin, a virus, a recoloured gem. */
  | { type: 'transform'; previousId: number; cell: Cell; pos: Pos }
  | { type: 'damage'; id: number; hp: number }
  | { type: 'score'; delta: number; total: number; chain: number; at?: Pos }
  | { type: 'fuse'; bombs: { id: number; fuse: number }[] }
  | { type: 'coin'; pos: Pos; value: number }
  | { type: 'baseHit'; movesLost: number; movesLeft: number }
  | { type: 'disable'; cartridgeId: string | null }
  | { type: 'shuffle'; board: Board }
  | { type: 'cheat'; id: CheatId; movesLeft: number }
  /** A line gem firing along its row or column. */
  | { type: 'lineBlast'; from: Pos; cells: Pos[] }
  /** Crosshairs appear on these cells (or come off them, when `on` is false). */
  | { type: 'mark'; ids: number[]; on: boolean };
