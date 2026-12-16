// Keep a small set of distinct sizes. Avoid reallocating an HDR target in
// response to a single slow shader compilation or an isolated missed frame.
export class PreviewBudget {
  private level = 1;
  private frames = 0;
  private elapsed = 0;
  private previous = 0;

  scale(now: number, pixels: number) {
    const dt = now - this.previous;
    this.previous = now;
    if (dt > 150 || dt <= 0) {
      this.frames = this.elapsed = 0;
    } else {
      this.elapsed += dt;
      if (++this.frames === 8) {
        if (this.elapsed > 8 * 32) this.level = Math.max(0, this.level - 1);
        if (this.elapsed < 8 * 19) this.level = Math.min(2, this.level + 1);
        this.frames = this.elapsed = 0;
      }
    }
    return Math.min(1, Math.sqrt(1_350_000 / pixels)) * [.58, .76, 1][this.level];
  }
}

// The GPU fence covers a batch, never multiple samples. Back off immediately
// when the last batch could not finish before the next animation frame.
export function traceBatch(current: number, missed: boolean, tiles: number) {
  return Math.min(tiles, 8, missed ? Math.max(1, current >> 1) : current + 1);
}
