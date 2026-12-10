/**
 * The server's single source of "now". Tests shift it to fast-forward time;
 * production code must call clock.now() rather than new Date().
 */
let offsetMs = 0;

export const clock = {
  now(): Date {
    return new Date(Date.now() + offsetMs);
  },
  /** Test helper: move time forward. */
  advance(ms: number): void {
    offsetMs += ms;
  },
  reset(): void {
    offsetMs = 0;
  },
};
