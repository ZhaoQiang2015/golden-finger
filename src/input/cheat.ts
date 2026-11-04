import { CHEATS, type CheatDef, type Direction } from '../core/cheats';

export type { Direction };

const MIN_SWIPE_DISTANCE = 10;
const BUFFER_SIZE = 8;

/** Returns null for movement too short to count as a swipe. */
export function classifySwipe(dx: number, dy: number, minDistance = MIN_SWIPE_DISTANCE): Direction | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < minDistance) return null;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}

/**
 * Turns one finger's movement into swipes. A long drag in one direction counts once; changing
 * direction starts another swipe, so a code can be drawn with or without lifting the finger.
 */
export class SwipeTracker {
  private anchorX: number;
  private anchorY: number;
  private last: Direction | null = null;

  constructor(x: number, y: number, private readonly minDistance = MIN_SWIPE_DISTANCE) {
    this.anchorX = x;
    this.anchorY = y;
  }

  move(x: number, y: number): Direction | null {
    const direction = classifySwipe(x - this.anchorX, y - this.anchorY, this.minDistance);
    if (!direction) return null;
    this.anchorX = x;
    this.anchorY = y;
    if (direction === this.last) return null;
    this.last = direction;
    return direction;
  }
}

/**
 * Keeps the most recent inputs and fires when they end in a known code. Nothing is ever "wrong",
 * because the player does not know the codes; every input just might be part of one.
 */
export class CheatRecognizer {
  private buffer: Direction[] = [];

  constructor(private readonly cheats: readonly CheatDef[] = CHEATS) {}

  get inputs(): readonly Direction[] {
    return this.buffer;
  }

  input(direction: Direction): CheatDef | null {
    this.buffer.push(direction);
    if (this.buffer.length > BUFFER_SIZE) this.buffer.shift();
    const found = this.cheats.find(({ code }) => {
      if (code.length > this.buffer.length) return false;
      const tail = this.buffer.slice(-code.length);
      return code.every((d, i) => d === tail[i]);
    });
    if (found) this.reset();
    return found ?? null;
  }

  reset(): void {
    this.buffer = [];
  }
}
