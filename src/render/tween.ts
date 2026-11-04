export type Easing = (t: number) => number;

export const linear: Easing = (t) => t;
export const easeOut: Easing = (t) => 1 - (1 - t) * (1 - t);
export const easeIn: Easing = (t) => t * t;
/** Lands and bounces slightly, so that falling gems feel like they have weight. */
export const easeOutBounce: Easing = (t) => {
  if (t < 0.7) return (t / 0.7) * (t / 0.7);
  const u = (t - 0.85) / 0.15;
  return 1 - 0.05 * (1 - u * u);
};
export const easeOutBack: Easing = (t) => {
  const c = 1.7;
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
};

interface Tween {
  elapsed: number;
  duration: number;
  update: (t: number) => void;
  done: () => void;
}

/** Runs from one per-frame tick; everything can be awaited, which keeps event playback linear. */
export class Tweens {
  private active: Tween[] = [];
  /** Set above 1 to play animations faster, for example during automated tests. */
  speed = 1;

  tick(deltaMs: number): void {
    const scaled = deltaMs * this.speed;
    const running = this.active;
    this.active = [];
    for (const tween of running) {
      tween.elapsed += scaled;
      const t = Math.min(1, tween.elapsed / tween.duration);
      tween.update(t);
      if (t >= 1) tween.done();
      else this.active.push(tween);
    }
  }

  run(duration: number, update: (t: number) => void, easing: Easing = linear): Promise<void> {
    return new Promise((resolve) => {
      update(easing(0));
      this.active.push({ elapsed: 0, duration: Math.max(1, duration), update: (t) => update(easing(t)), done: resolve });
    });
  }

  wait(duration: number): Promise<void> {
    return this.run(duration, () => {});
  }

  /** Moves a display object's numeric properties to the given values. */
  to(target: object, props: Record<string, number>, duration: number, easing: Easing = easeOut): Promise<void> {
    const keys = Object.keys(props);
    const record = target as Record<string, number>;
    const from = keys.map((k) => record[k]);
    return this.run(
      duration,
      (t) => {
        keys.forEach((k, i) => {
          record[k] = from[i] + (props[k] - from[i]) * t;
        });
      },
      easing,
    );
  }
}
