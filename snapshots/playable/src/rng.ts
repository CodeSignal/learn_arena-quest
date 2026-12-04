/** Returns the next number in the sequence, from 0 up to (not including) 1. */
export type Rng = () => number;

/**
 * A small seeded random number generator (mulberry32). Unlike `Math.random`,
 * the same seed always gives the same sequence, so a round can be repeated.
 */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
