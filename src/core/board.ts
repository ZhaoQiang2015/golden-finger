import { HEIGHT, WIDTH, type Board, type MatchGroup, type Pos } from './types';

interface Run {
  cells: Pos[];
  color: number;
  wrapped: boolean;
}

function colorAt(board: Board, x: number, y: number): number {
  return board[y][x]?.color ?? -1;
}

function verticalRuns(board: Board): Run[] {
  const runs: Run[] = [];
  for (let x = 0; x < WIDTH; x++) {
    let y = 0;
    while (y < HEIGHT) {
      const color = colorAt(board, x, y);
      let end = y + 1;
      while (end < HEIGHT && colorAt(board, x, end) === color) end++;
      if (color >= 0 && end - y >= 3) {
        const cells: Pos[] = [];
        for (let i = y; i < end; i++) cells.push({ x, y: i });
        runs.push({ cells, color, wrapped: false });
      }
      y = end;
    }
  }
  return runs;
}

function horizontalRuns(board: Board, wrap: boolean): Run[] {
  const runs: Run[] = [];
  for (let y = 0; y < HEIGHT; y++) {
    // When wrapping, start scanning at a colour boundary so that a run crossing the edge stays whole.
    let start = 0;
    if (wrap) {
      while (start < WIDTH && colorAt(board, start, y) === colorAt(board, (start + WIDTH - 1) % WIDTH, y)) {
        start++;
      }
      if (start === WIDTH) start = 0; // The whole row is one colour.
    }
    let i = 0;
    while (i < WIDTH) {
      const x0 = wrap ? (start + i) % WIDTH : i;
      const color = colorAt(board, x0, y);
      let len = 1;
      while (i + len < WIDTH) {
        const xn = wrap ? (start + i + len) % WIDTH : i + len;
        if (colorAt(board, xn, y) !== color) break;
        len++;
      }
      if (color >= 0 && len >= 3) {
        const cells: Pos[] = [];
        for (let k = 0; k < len; k++) {
          cells.push({ x: wrap ? (start + i + k) % WIDTH : i + k, y });
        }
        const xs = cells.map((c) => c.x);
        const crossesEdge = len < WIDTH && xs.includes(0) && xs.includes(WIDTH - 1);
        runs.push({ cells, color, wrapped: crossesEdge });
      }
      i += len;
    }
  }
  return runs;
}

/** Finds every match, merging runs that share a cell so L and T shapes count as one group. */
export function findMatches(board: Board, wrap = false): MatchGroup[] {
  const runs = [...horizontalRuns(board, wrap), ...verticalRuns(board)];
  const parent = runs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));

  const owner = new Map<number, number>();
  runs.forEach((run, i) => {
    for (const c of run.cells) {
      const key = c.y * WIDTH + c.x;
      const other = owner.get(key);
      if (other === undefined) owner.set(key, i);
      else parent[find(i)] = find(other);
    }
  });

  const merged = new Map<number, MatchGroup>();
  runs.forEach((run, i) => {
    const root = find(i);
    let group = merged.get(root);
    if (!group) {
      group = { color: run.color, cells: [], wrapped: false };
      merged.set(root, group);
    }
    group.wrapped ||= run.wrapped;
    for (const c of run.cells) {
      if (!group.cells.some((p) => p.x === c.x && p.y === c.y)) group.cells.push(c);
    }
  });
  return [...merged.values()];
}

export function cloneBoard(board: Board): Board {
  return board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
}
