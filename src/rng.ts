export type Rng = () => number;

export interface RngState {
  seed: number;
  counter: number;
}

function fnv1a(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mix(n: number): number {
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b) >>> 0;
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b) >>> 0;
  return (n ^ (n >>> 16)) >>> 0;
}

export function seedRng(seed: string | number): RngState {
  return {
    seed: typeof seed === 'number' ? seed >>> 0 : fnv1a(String(seed)),
    counter: 0,
  };
}

/** Counter-based PRNG: state is just {seed, counter}, so it serialises cleanly. */
export function nextFloat(s: RngState): number {
  s.counter = (s.counter + 1) >>> 0;
  const x = (s.seed + Math.imul(s.counter, 0x9e3779b1)) >>> 0;
  return mix(x) / 4294967296;
}

export function rngFn(s: RngState): Rng {
  return () => nextFloat(s);
}

export function makeRng(seed: string | number): Rng {
  return rngFn(seedRng(seed));
}

export function shuffleInPlace<T>(xs: T[], rand: Rng): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = xs[i];
    xs[i] = xs[j];
    xs[j] = tmp;
  }
  return xs;
}

export function pick<T>(xs: readonly T[], rand: Rng): T {
  return xs[Math.floor(rand() * xs.length)];
}
