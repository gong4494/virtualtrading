/** Process clock. Tests (NODE_ENV=test only) may pin it to a fixed instant. */
let fixed: number | null = null;
export const clock = {
  now: (): number => fixed ?? Date.now(),
  set(t: number | null): void {
    if (process.env.NODE_ENV !== 'test') throw new Error('clock can only be changed in tests');
    fixed = t;
  },
};
