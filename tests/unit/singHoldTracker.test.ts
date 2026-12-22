jest.mock("expo-audio", () => ({
  requestRecordingPermissionsAsync: jest.fn(),
}));
jest.mock("@sentry/react-native", () => ({
  captureException: jest.fn(),
  flush: jest.fn().mockResolvedValue(true),
}));
jest.mock("../../app/util/pitchDebug", () => ({
  addPitchDebugEvent: jest.fn(),
}));

import {
  createSingHoldTracker,
  SING_HOLD_DURATION_MS,
} from "../../app/screens/SongDetailsScreen/singThisUtils";

const STEP = 50;

/** Feeds readings every 50ms from `start`; returns the last held time. */
const feed = (
  tracker: ReturnType<typeof createSingHoldTracker>,
  shift: number | null,
  start: number,
  durationMs: number
) => {
  let held = 0;
  for (let t = start; t <= start + durationMs; t += STEP) held = tracker.update(shift, t);
  return held;
};

describe("createSingHoldTracker", () => {
  it("completes after a steady hold", () => {
    expect(feed(createSingHoldTracker(), 0, 0, 2000)).toBe(SING_HOLD_DURATION_MS);
  });

  it("pauses on a short wobble instead of starting over", () => {
    const tracker = createSingHoldTracker();
    feed(tracker, 0, 0, 1000);
    expect(tracker.update(null, 1050)).toBe(1000);
    expect(tracker.update(null, 1100)).toBe(1000);
    expect(feed(tracker, 0, 1150, 1000)).toBe(2000);
  });

  it("starts over after being off pitch too long", () => {
    const tracker = createSingHoldTracker();
    feed(tracker, 0, 0, 1000);
    expect(feed(tracker, null, 1050, 600)).toBe(0);
  });

  it("does not count silence between two short notes as a hold", () => {
    const tracker = createSingHoldTracker();
    feed(tracker, 0, 0, 100);
    expect(tracker.update(0, 2200)).toBe(0);
  });

  it("clears the hold during silence via tick", () => {
    const tracker = createSingHoldTracker();
    feed(tracker, 0, 0, 1000);
    expect(tracker.tick(1400)).toBe(1000);
    expect(tracker.tick(1600)).toBe(0);
  });

  it("starts over when the singer changes octave", () => {
    const tracker = createSingHoldTracker();
    feed(tracker, 0, 0, 1000);
    expect(tracker.update(1, 1050)).toBe(0);
    expect(tracker.update(1, 1100)).toBe(50);
  });
});
