const UINT32_RANGE = 0x100000000;

export function isValidSeed(seed: number): boolean {
  return Number.isInteger(seed) && seed >= 0 && seed < UINT32_RANGE;
}

/**
 * Deterministic mulberry32 generator. Pure and DOM-free: the same seed always yields the
 * same float sequence in [0, 1), so simulated reward variance is reproducible.
 */
export class SeededRng {
  private state: number;

  constructor(seed: number) {
    if (!isValidSeed(seed)) throw new Error(`seed must be an integer in [0, ${UINT32_RANGE - 1}]: ${String(seed)}`);
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE;
  }
}
