// app/util/pitchFilter.ts
//
// Cleans up raw microphone pitch readings before any feature sees them. The
// native detectors report every reading as-is, including one-off octave errors
// and background noise. Pure logic (no React Native) so it is unit tested.

/** Readings in the median. At Android's ~46ms per reading this spans ~230ms. */
const WINDOW_SIZE = 5;
/** Silence longer than this starts over, so old notes never blend into new ones. */
const RESET_GAP_MS = 400;
/** A reading further than this from the current pitch needs confirming. */
const JUMP_CENTS = 250;
/** Unconfirmed readings must agree with each other this closely. */
const AGREE_CENTS = 100;
/** Agreeing readings needed to start from silence / to move to a new note. */
const CONFIRM_START = 2;
const CONFIRM_JUMP = 3;

const centsBetween = (a: number, b: number): number =>
  Math.abs(1200 * Math.log2(a / b));

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export type PitchFilter = {
  /** Returns the smoothed frequency, or null when the reading isn't trusted (yet). */
  push: (frequency: number, timestamp: number) => number | null;
};

/** Use one filter per listening session. */
export const createPitchFilter = (): PitchFilter => {
  let accepted: number[] = [];
  let pending: number[] = [];
  let lastTimestamp: number | null = null;

  return {
    push(frequency, timestamp) {
      if (!Number.isFinite(frequency) || frequency <= 0) return null;

      if (lastTimestamp !== null && timestamp - lastTimestamp > RESET_GAP_MS) {
        accepted = [];
        pending = [];
      }
      lastTimestamp = timestamp;

      if (accepted.length > 0 && centsBetween(frequency, median(accepted)) <= JUMP_CENTS) {
        pending = [];
        accepted = [...accepted, frequency].slice(-WINDOW_SIZE);
        return median(accepted);
      }

      // Silence or a big jump: wait until a few readings in a row agree.
      const previous = pending[pending.length - 1];
      pending =
        previous !== undefined && centsBetween(frequency, previous) <= AGREE_CENTS
          ? [...pending, frequency]
          : [frequency];

      if (pending.length < (accepted.length > 0 ? CONFIRM_JUMP : CONFIRM_START)) {
        return null;
      }

      accepted = pending;
      pending = [];
      return median(accepted);
    },
  };
};
